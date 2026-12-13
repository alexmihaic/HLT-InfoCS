"""Collect and verify AUTO-01 and AUTO-02 GitHub Actions artifacts in the local archive."""

import argparse
from bisect import bisect_right
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path, PurePosixPath
import re
from shutil import copyfile, copyfileobj
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import BadZipFile, ZipFile
from zlib import error as ZlibError

import multisource_inventory as multi
from archive_statistics_run import ARCHIVE, archive_run, verify_originals, verify_run
from infocs.observatorio.contrato import SEPE_FILE, hash_file, read_json
from infocs.observatorio.corte import INE_INPUTS, MAX_BYTES, RECEIPTS


REPOSITORY = "alexmihaic/HLT-InfoCS"
WORKFLOW = "statistics-candidate.yml"
ACTIONS = f"repos/{REPOSITORY}/actions"
REPORT = "auto-01-ejecucion"
ORIGINALS = "auto-01-originales"
CANDIDATE = "auto-01-edicion-candidata"
FILES = {REPORT: "ejecucion.json", CANDIDATE: "observatorio.json"}
ARTIFACTS = (REPORT, ORIGINALS, CANDIDATE)
EXPIRY_WARNING = timedelta(days=3)
COLLECTION_ERRORS = (OSError, ValueError, KeyError, TypeError, BadZipFile, ZlibError)


def instant(value):
    result = datetime.fromisoformat(value)
    if result.tzinfo is None:
        raise ValueError("Fecha de GitHub sin zona horaria")
    return result


def gh_api(endpoint, *, paginate=False, output=None):
    command = ["gh", "api", "--hostname", "github.com", endpoint]
    if paginate:
        command += ["--paginate", "--slurp"]
    try:
        result = subprocess.run(
            command, stdout=output if output is not None else subprocess.PIPE,
            stderr=subprocess.PIPE, timeout=180 if output is not None else 60, check=True,
            env={**os.environ, "GH_PROMPT_DISABLED": "1", "GH_NO_UPDATE_NOTIFIER": "1"},
        )
    except subprocess.CalledProcessError as error:
        # CLI errors after a redirect can contain a signed URL.
        status = re.search(rb"\(HTTP (\d{3})\)", error.stderr)
        detail = f"HTTP {status[1].decode()}" if status else f"código {error.returncode}"
        raise ValueError(f"GitHub CLI ({detail}): {endpoint}") from None
    except subprocess.TimeoutExpired:
        raise ValueError(f"Tiempo de espera agotado al consultar GitHub: {endpoint}") from None
    if output is None:
        return json.loads(result.stdout)


def listed(api, endpoint, key):
    pages = api(f"{endpoint}?per_page=100", paginate=True)
    return {entry["id"]: entry for page in pages for entry in page[key]}.values()


def validate_id(value):
    if type(value) is not int or value < 1:
        raise ValueError(f"Identificador numérico inválido: {value!r}")
    return value


def run_attempts(api, run, inventory=ARTIFACTS):
    run_id = validate_id(run["id"])
    artifacts = listed(api, f"{ACTIONS}/runs/{run_id}/artifacts", "artifacts")
    if artifacts:
        run = api(f"{ACTIONS}/runs/{run_id}")
    last = validate_id(run["run_attempt"])
    attempts = [api(f"{ACTIONS}/runs/{run_id}/attempts/{number}") for number in range(1, last)] + [run]
    if any((attempt["id"], attempt["run_attempt"]) != (run_id, number)
           for number, attempt in enumerate(attempts, start=1)):
        raise ValueError("GitHub devolvió intentos que no corresponden a la ejecución")
    groups = [{} for _ in attempts]
    started = attempts
    if not run["run_started_at"] and run["status"] != "completed":
        started = attempts[:-1]
    starts = [instant(attempt["run_started_at"]) for attempt in started]
    if starts != sorted(set(starts)):
        raise ValueError("Las fechas de inicio de los intentos no permiten atribuir los artefactos")
    for artifact in artifacts:
        name = artifact["name"]
        if name not in inventory:
            continue
        if artifact["workflow_run"]["id"] != run_id:
            raise ValueError(f"{name}: GitHub lo atribuye a otra ejecución")
        number = bisect_right(starts, instant(artifact["created_at"]))
        if not number or name in groups[number - 1]:
            raise ValueError(f"{name}: atribución ambigua al intento de la ejecución")
        groups[number - 1][name] = artifact
    return zip(attempts, groups, strict=True)


def zip_members(archive, artifact):
    members = {}
    for member in archive.infolist():
        path = PurePosixPath(member.filename)
        name = path.name
        prefix_ok = len(path.parts) == 1 or (
            artifact != ORIGINALS and len(path.parts) == 2
            and re.fullmatch(r"sepe-[A-Za-z0-9_-]+", path.parts[0])
        )
        if member.filename != path.as_posix() or not prefix_ok or not name or name in members:
            raise ValueError(f"{artifact}: ruta o fichero duplicado en el ZIP: {member.filename!r}")
        allowed = (name in (RECEIPTS, "FUENTES.md") or name in INE_INPUTS
                   or re.fullmatch(SEPE_FILE, name)) if artifact == ORIGINALS else name == FILES[artifact]
        if not allowed:
            raise ValueError(f"{artifact}: fichero inesperado en el ZIP: {name!r}")
        if not 0 < member.file_size <= MAX_BYTES or member.flag_bits & 1:
            raise ValueError(f"{artifact}: fichero cifrado o tamaño inválido: {name!r}")
        members[name] = member
    required = {RECEIPTS, "FUENTES.md"} if artifact == ORIGINALS else {FILES[artifact]}
    if not required <= members.keys():
        raise ValueError(f"{artifact}: faltan ficheros en el ZIP")
    return members


def matches_zip(path, metadata):
    return (path.stat().st_size == metadata["size_in_bytes"]
            and f"sha256:{hash_file(path)}" == metadata["digest"])


def extract_zip(path, name, destination):
    with ZipFile(path) as archive:
        members = zip_members(archive, name)
        for filename, member in members.items():
            with archive.open(member) as source, (destination / filename).open("xb") as target:
                copyfileobj(source, target)
    if name == ORIGINALS:
        receipts = read_json(destination / RECEIPTS)
        if not isinstance(receipts, dict) or receipts.keys() != members.keys() - {RECEIPTS, "FUENTES.md"}:
            raise ValueError("Los CSV del ZIP difieren del inventario del manifiesto")


def keep_file(staged, destination):
    """Make a fully written file visible without replacing an existing entry."""
    try:
        os.link(staged, destination)
    except FileExistsError:
        if hash_file(staged) != hash_file(destination):
            raise


def collect_artifact(api, run_id, attempt, name, remote, zips, extracted, now):
    receipt = zips / f"{name}.json"
    path = zips / f"{name}.zip"
    remote_metadata = None
    if remote is not None:
        remote_metadata = {field: remote[field] for field in
                           ("id", "name", "digest", "size_in_bytes", "created_at", "expires_at")}
        remote_metadata.update(repository=REPOSITORY, run_id=run_id, run_attempt=attempt)
    metadata = read_json(receipt) if receipt.exists() else remote_metadata
    if metadata is None:
        if path.exists():
            raise ValueError(f"{path.name}: falta el metadato de GitHub para validar la copia")
        return None
    if (metadata["name"], metadata["repository"], metadata["run_id"], metadata["run_attempt"]) != (
        name, REPOSITORY, run_id, attempt
    ):
        raise ValueError(f"{receipt.name}: no identifica el artefacto de esta ejecución")
    validate_id(metadata["id"])
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", metadata["digest"] or ""):
        raise ValueError("Falta un SHA-256 válido de GitHub")
    if remote_metadata and any(metadata[key] != remote_metadata[key] for key in
                               ("id", "digest", "size_in_bytes", "created_at")):
        raise ValueError(f"{name}: GitHub y el recibo local identifican ZIP distintos")

    repaired = zips / f"{name}-{metadata['id']}.zip"
    primary_exists = path.exists()
    recovery = primary_exists and not matches_zip(path, metadata)
    if recovery or (not primary_exists and repaired.exists()):
        path = repaired
    zips.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix=".recogida-", dir=zips) as work:
        staged = Path(work)
        downloaded = not path.exists()
        source = path
        if downloaded:
            if remote is None or remote["expired"] or instant(remote["expires_at"]) <= now:
                raise ValueError(f"{name}: ZIP no disponible en GitHub y sin copia local válida")
            source = staged / path.name
            with source.open("xb") as output:
                api(f"{ACTIONS}/artifacts/{metadata['id']}/zip", output=output)
        if (downloaded or not primary_exists or path == repaired) and not matches_zip(source, metadata):
            raise ValueError(f"{path.name}: tamaño o SHA-256 distinto del anunciado por GitHub")
        if name == multi.PACKAGE:
            multi.extract_package(source, extracted)
        else:
            extract_zip(source, name, extracted)
        if downloaded:
            keep_file(source, path)
        if not receipt.exists():
            temp_receipt = staged / receipt.name
            temp_receipt.write_text(json.dumps(metadata, indent=2, sort_keys=True) + "\n", encoding="utf-8")
            keep_file(temp_receipt, receipt)
    if recovery and downloaded:
        return "recuperado"
    return "descargado" if downloaded else "reutilizado"


def verify_archive(extracted, destination, files):
    archived = {entry.name for entry in destination.iterdir()}
    missing = set(files) - archived
    if (archived - set(files) or (missing and missing != {"observatorio.json"})
            or any(hash_file(extracted / name) != hash_file(destination / name) for name in archived)):
        raise ValueError(f"{destination}: la copia archivada difiere de los ZIP verificados")
    if missing:
        # The previous manual flow could archive the originals before downloading the candidate.
        with TemporaryDirectory(prefix=".archivo-", dir=destination.parent) as work:
            staged = Path(work) / "observatorio.json"
            copyfile(extracted / staged.name, staged)
            keep_file(staged, destination / staged.name)
        if hash_file(extracted / staged.name) != hash_file(destination / staged.name):
            raise ValueError(f"{destination}: la proyección candidata archivada difiere del ZIP")


def initial_state(run):
    if run["status"] != "completed":
        return "pendiente"
    return "incompleta" if run["conclusion"] == "success" else "fallida"


def collect_attempt(api, run, artifacts, archive, now):
    run_id = validate_id(run["id"])
    attempt = validate_id(run["run_attempt"])
    key = str(run_id) if attempt == 1 else f"{run_id}-{attempt}"
    pending = run["status"] != "completed"
    successful = run["conclusion"] == "success"
    result = {"ejecucion": run_id, "intento": attempt, "estado": initial_state(run),
              "conclusion_github": run["conclusion"], "zip": {}}
    warnings = []
    artifact_errors = False
    with TemporaryDirectory(prefix="infocs-auto-01-") as work:
        extracted = Path(work)
        for name in ARTIFACTS:
            remote = artifacts.get(name)
            try:
                status = collect_artifact(api, run_id, attempt, name, remote, archive / f"{key}-zips",
                                          extracted, now)
                if status:
                    result["zip"][name] = status
                if status == "recuperado":
                    warnings.append(f"{name}: ZIP local dañado; copia válida guardada junto al original")
            except COLLECTION_ERRORS as error:
                artifact_errors = True
                warnings.append(f"{name}: {error}")
                if remote and instant(remote["expires_at"]) <= now + EXPIRY_WARNING:
                    warnings.append(f"{name}: sin ZIP verificado, caducidad {remote['expires_at']}")
        verified = result["zip"].keys()
        if not pending and not successful and REPORT not in verified:
            warnings.append(f"GitHub terminó con {run['conclusion']} y falta un diagnóstico verificado")
        try:
            if ORIGINALS in verified and REPORT not in verified:
                verify_originals(extracted)
            if successful and not pending:
                if not {REPORT, ORIGINALS} <= verified:
                    raise ValueError("Faltan el diagnóstico o los originales verificados")
                files = verify_run(extracted)
                if "observatorio.json" in files and CANDIDATE not in verified:
                    raise ValueError("Falta el ZIP verificado de la proyección candidata")
                if not artifact_errors:
                    destination = archive / key
                    if not destination.exists():
                        try:
                            archive_run(extracted, archive, key, require_candidate=True)
                        except OSError:
                            if not destination.is_dir():
                                raise
                    verify_archive(extracted, destination, files)
                    result["estado"] = "correcta"
                    result["archivo"] = str(destination)
            elif {REPORT, ORIGINALS} <= verified:
                report = read_json(extracted / FILES[REPORT])
                if isinstance(report, dict) and report.get("estado") == "fallo":
                    verify_originals(extracted)
                else:
                    verify_run(extracted, require_candidate=False)
        except COLLECTION_ERRORS as error:
            warnings.append(str(error))
            for name in verified:
                remote = artifacts.get(name)
                if remote and instant(remote["expires_at"]) <= now + EXPIRY_WARNING:
                    warnings.append(f"{name}: archivo de ejecución sin verificar, caducidad {remote['expires_at']}")
    return result, warnings


def collect_multi(api, run, artifacts, archive, now):
    run_id = validate_id(run["id"])
    attempt = validate_id(run["run_attempt"])
    key = str(run_id) if attempt == 1 else f"{run_id}-{attempt}"
    result = {"ejecucion": run_id, "intento": attempt, "estado": initial_state(run),
              "conclusion_github": run["conclusion"], "zip": {}}
    if run["status"] != "completed":
        return result, []
    archive.mkdir(parents=True, exist_ok=True)
    name = multi.PACKAGE
    with TemporaryDirectory(prefix=".auto-02-", dir=archive) as work:
        staged = Path(work) / key
        staged.mkdir()
        status = collect_artifact(api, run_id, attempt, name, artifacts.get(name),
                                  archive / f"{key}-zips", staged, now)
        if not status:
            raise ValueError("Falta el paquete AUTO-02")
        result["zip"][name] = status
        state = multi.verify_package(staged, run)
        destination = archive / key
        if not destination.exists():
            staged.rename(destination)
        else:
            def inventory(root):
                return {p.relative_to(root): hash_file(p) for p in root.rglob("*") if p.is_file()}
            if inventory(staged) != inventory(destination):
                raise ValueError("La copia local difiere del inventario AUTO-02")
        report = read_json(destination / "ejecucion.json")
        data = Path(__file__).resolve().parents[1] / "site/src/data"
        result["base_coincide_con_checkout"] = multi.compare_candidate_bases(report, data)
        warnings = [f"{name}: edición base distinta del checkout local"
                    for name, matches in result["base_coincide_con_checkout"].items() if not matches]
        if status == "recuperado":
            warnings.append("ZIP dañado conservado junto a la recuperación")
        result.update(estado=state, archivo=str(destination))
        return result, warnings


def primary_archive():
    checkout = Path(__file__).resolve().parents[1]
    command = ["git", "-C", str(checkout), "rev-parse", "--path-format=absolute", "--git-common-dir"]
    try:
        common_dir = Path(subprocess.check_output(command, encoding="utf-8", timeout=10).strip())
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
        raise ValueError("No se pudo localizar el clon principal; especifica --archive") from None
    if common_dir.name != ".git":
        raise ValueError("No se pudo localizar el clon principal; especifica --archive")
    return common_dir.parent / ARCHIVE.relative_to(checkout)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--auto-02", action="store_true", help="seleccionar el workflow multifuente")
    parser.add_argument("--archive", type=Path, help="archivo del workflow (por defecto, el del clon principal)")
    parser.add_argument("--run-id", type=int, help="limita la revisión a una ejecución del workflow")
    args = parser.parse_args()
    now = datetime.now(timezone.utc)
    issues = False
    try:
        archive = args.archive if args.archive is not None else primary_archive()
        workflow, inventory, collect = WORKFLOW, ARTIFACTS, collect_attempt
        if args.auto_02:
            workflow, inventory, collect = multi.WORKFLOW, (multi.PACKAGE,), collect_multi
            if args.archive is None:
                archive = archive.with_name("auto-02")
        runs = listed(gh_api, f"{ACTIONS}/workflows/{workflow}/runs", "workflow_runs")
        if args.run_id is not None:
            runs = [run for run in runs if run["id"] == args.run_id]
            if not runs:
                raise ValueError(f"{args.run_id}: no pertenece a {workflow}")
        for run in runs:
            try:
                for attempt, artifacts in run_attempts(gh_api, run, inventory):
                    result, warnings = collect(gh_api, attempt, artifacts, archive, now)
                    print(json.dumps(result, ensure_ascii=False), flush=True)
                    for warning in warnings:
                        print(f"Aviso {result['ejecucion']}/{result['intento']}: {warning}", file=sys.stderr)
                    issues |= bool(warnings)
            except COLLECTION_ERRORS as error:
                issues = True
                print(json.dumps({"ejecucion": run["id"], "intento": run["run_attempt"],
                                  "estado": initial_state(run), "conclusion_github": run["conclusion"],
                                  "zip": {}}), flush=True)
                print(f"Aviso {run['id']}: {error}", file=sys.stderr)
    except COLLECTION_ERRORS as error:
        print(f"Error de recogida: {error}", file=sys.stderr)
        return 2
    return int(issues)


if __name__ == "__main__":
    sys.exit(main())

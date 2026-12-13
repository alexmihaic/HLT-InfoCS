"""Planificación y estado acumulativo de AUTO-02 en GitHub Actions."""
import argparse
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path
import re
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from collect_statistics_artifacts import ACTIONS, collect_multi, gh_api, instant, matches_zip, run_attempts, validate_id
from infocs.observatorio.contrato import read_json
from infocs.observatorio.publicacion import write_json
from multisource_inventory import PACKAGE, WORKFLOW
from prepare_multisource_candidate import execute
from statistics_sources import SOURCES

ARTIFACT = "auto-02-estado"
FILE = "estado.json"
SIZE = 32_768
MAX_RETRIES = 2


def next_check(name, record):
    interval = timedelta(days=SOURCES[name].days)
    valid = record.get("valida")
    error = record.get("fallo")
    due = instant(valid["fecha"]) + interval if valid else datetime.min.replace(tzinfo=timezone.utc)
    if error:
        delay = timedelta(hours=12) if error["transitorio"] and error["racha"] <= MAX_RETRIES else interval
        due = max(due, instant(error["fecha"]) + delay)
    return due


def due_sources(state, now):
    return [name for name in SOURCES if now >= next_check(name, state.get(name, {}))]


def accumulate(state, report):
    result = state.copy()
    for name, entry in report["fuentes"].items():
        record = state.get(name, {}).copy()
        origin = report["github"]
        if entry["estado"] in {"candidato", "sin_cambios"}:
            base = "sha256_base_m17" if name in {"poblacion", "adrh"} else "sha256_base"
            record = {"valida": {"fecha": entry["consulta_valida"], "base": report[base], **origin}}
        elif entry["estado"] == "fallo":
            previous = record.get("fallo", {})
            # Tras agotar la tanda se espera el intervalo ordinario y empieza otra.
            streak = previous.get("racha", 0) if previous.get("transitorio") else 0
            streak = streak if streak <= MAX_RETRIES else 0
            record["fallo"] = {"fecha": report["inicio"], "transitorio": entry.get("transitorio", False),
                               "racha": streak + 1, **origin}
        result[name] = record
    return result


def verify_state(payload, run, now):
    origin = {"run": run["id"], "intento": 1, "commit": run["head_sha"]}
    if payload["version"] != 1 or payload["github"] != origin:
        raise ValueError("Estado ajeno al intento o commit")
    state = payload["fuentes"]
    if not state or not state.keys() <= SOURCES.keys():
        raise ValueError("Fuentes de estado inválidas")
    for record in state.values():
        if not record or not record.keys() <= {"valida", "fallo"}:
            raise ValueError("Registro de estado inválido")
        for entry in record.values():
            if (instant(entry["fecha"]) > now or not re.fullmatch("[a-f0-9]{40}", entry["commit"])
                    or type(entry["run"]) is not int or entry["run"] < 1
                    or type(entry["intento"]) is not int or entry["intento"] < 1):
                raise ValueError("Procedencia del estado inválida")
        if "valida" in record and not re.fullmatch("[a-f0-9]{64}", record["valida"]["base"]):
            raise ValueError("Edición de partida inválida")
        if "fallo" in record:
            error = record["fallo"]
            if type(error["transitorio"]) is not bool or not 1 <= validate_id(error["racha"]) <= MAX_RETRIES + 1:
                raise ValueError("Racha de fallos inválida")
    return state


def restore(now, api=gh_api):
    # El nombre exacto acota la consulta sin descargar los inventarios de originales.
    pages = api(f"{ACTIONS}/artifacts?name={ARTIFACT}&per_page=100", paginate=True)
    artifacts = sorted((item for page in pages for item in page["artifacts"]),
                       key=lambda item: instant(item["created_at"]), reverse=True)
    for artifact in artifacts:
        workflow_run = artifact.get("workflow_run")
        if (artifact["name"] != ARTIFACT or artifact["expired"] or instant(artifact["expires_at"]) <= now
                or not workflow_run or workflow_run["head_branch"] != "main"):
            continue
        run_id = validate_id(workflow_run["id"])
        run = api(f"{ACTIONS}/runs/{run_id}")
        if (run["id"] != run_id or run["path"] != f".github/workflows/{WORKFLOW}" or run["head_branch"] != "main"
                or run["head_sha"] != workflow_run["head_sha"] or run["status"] != "completed"
                or run["event"] not in {"workflow_dispatch", "schedule"}):
            continue
        if not 0 < artifact["size_in_bytes"] <= SIZE:
            raise ValueError("Tamaño del estado fuera de límite")
        with TemporaryDirectory() as work:
            folder = Path(work)
            path = folder / "estado.zip"
            with path.open("xb") as output:
                api(f"{ACTIONS}/artifacts/{validate_id(artifact['id'])}/zip", output=output)
            if not matches_zip(path, artifact):
                raise ValueError("SHA-256 o tamaño incorrecto del ZIP de estado")
            with ZipFile(path) as archive:
                members = archive.infolist()
                if len(members) != 1 or members[0].filename != FILE or not 0 < members[0].file_size <= SIZE:
                    raise ValueError("Inventario de estado inválido")
                (folder / FILE).write_bytes(archive.read(members[0]))
            print(f"Estado recuperado de {run_id}")
            return verify_state(read_json(folder / FILE), run, now)
    print("Sin estado remoto vigente. Cada fuente seleccionada requiere una consulta válida.")
    return {}


def bootstrap(ids, now, api=gh_api):
    """Importación explícita de inventarios verificados, sin adquirir datos."""
    if not re.fullmatch(r"[1-9][0-9]{0,18}(?:,[1-9][0-9]{0,18}){0,5}", ids):
        raise ValueError("Se requieren entre uno y seis identificadores de ejecución")
    reports = []
    with TemporaryDirectory() as work:
        for run_id in dict.fromkeys(map(int, ids.split(","))):
            run = api(f"{ACTIONS}/runs/{run_id}")
            if (run["id"] != run_id or run["head_branch"] != "main" or run["status"] != "completed"
                    or run["path"] != f".github/workflows/{WORKFLOW}" or run["run_attempt"] != 1
                    or run["event"] not in {"workflow_dispatch", "schedule"}):
                raise ValueError(f"Inventario de origen incompatible: {run_id}")
            (attempt, artifacts), = run_attempts(api, run, (PACKAGE,))
            result, warnings = collect_multi(api, attempt, artifacts, Path(work), now)
            if warnings:
                raise ValueError(warnings)
            reports.append(read_json(Path(result["archivo"]) / "ejecucion.json"))
            print(f"Inventario verificado: {run_id}")
    state = {}
    for report in sorted(reports, key=lambda item: instant(item["inicio"])):
        state = accumulate(state, report)
    return state


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--state-output", type=Path, required=True)
    parser.add_argument("--source", choices=(*SOURCES, "todas", "verificar"))
    parser.add_argument("--import-runs")
    args = parser.parse_args()
    state = restore(datetime.now(timezone.utc))
    if args.import_runs:
        if state or args.source != "verificar":
            parser.error("La importación requiere verificar y un estado remoto vacío")
        state = bootstrap(args.import_runs, datetime.now(timezone.utc))
    if args.source in {None, "verificar"}:
        selected = due_sources(state, datetime.now(timezone.utc))
        if args.source == "verificar" and selected:
            parser.error(f"Consultas pendientes: {selected}")
    else:
        selected = list(SOURCES) if args.source == "todas" else [args.source]
    if selected:
        code = execute(args.output, selected)
        report_path, = args.output.glob("*/ejecucion.json")
        report = read_json(report_path)
    else:
        now = datetime.now(timezone.utc)
        print("Ninguna fuente vencida.")
        origin = {"run": int(os.environ["GITHUB_RUN_ID"]), "intento": int(os.environ["GITHUB_RUN_ATTEMPT"]),
                  "commit": os.environ["GITHUB_SHA"]}
        report = {"inicio": now.isoformat(), "estado": "aplazada", "github": origin, "fuentes": {},
                  "proximas_consultas": {name: next_check(name, record).isoformat()
                                          for name, record in state.items()}}
        folder = args.output / "aplazada"
        folder.mkdir(parents=True)
        write_json(folder / "ejecucion.json", report)
        code = 0
    write_json(args.state_output, {"version": 1, "github": report["github"], "fuentes": accumulate(state, report)})
    return code


if __name__ == "__main__":
    raise SystemExit(main())

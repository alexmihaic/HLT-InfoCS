"""Inventario estricto del paquete de AUTO-02, también para consultas parciales."""
from pathlib import PurePosixPath
import re
from shutil import copyfileobj
from zipfile import ZipFile

from infocs.observatorio.contrato import hash_file, read_json
from infocs.observatorio.corte import INE_INPUTS, MAX_BYTES, RECEIPTS, verify_body
from statistics_sources import SOURCES, SEPE, limit

PACKAGE = "auto-02-inventario"
WORKFLOW = "statistics-multisource.yml"
INE = {"poblacion", "adrh"}
PROJECTIONS = {
    "candidato": ("actividad-empleo-municipal.json", "sha256_base", SOURCES.keys() - INE),
    "candidato_m17": ("observatorio.json", "sha256_base_m17", INE),
}
MONTH = r"20\d\d-(?:0[1-9]|1[0-2])"
PATTERNS = {
    "tgss": rf"catalogo\.html|tgss-{MONTH}\.xlsx",
    "sepe": rf"catalogo(?:-{MONTH})?\.html|sepe-{MONTH}\.xls",
    "ive": r"ive-hist\.csv", "dirce": r"dirce\.csv",
}


def allowed(source, name):
    if source in INE:
        return name in SOURCES[source].files
    return bool(re.fullmatch(PATTERNS[source], name))


def extract_package(path, destination):
    seen = set()
    total = 0
    with ZipFile(path) as archive:
        for member in archive.infolist():
            parts = PurePosixPath(member.filename).parts
            size_limit = MAX_BYTES
            if len(parts) == 3 and parts[0] in SOURCES and parts[1] == "descargas":
                source, _, name = parts
                valid = name == RECEIPTS or allowed(source, name)
                if name == "dirce.csv":
                    size_limit = limit(SOURCES[source].url)
            else:
                valid = member.filename in {"ejecucion.json", "FUENTES.md", *(v[0] for v in PROJECTIONS.values())}
            total += member.file_size
            if (not valid or member.filename != "/".join(parts) or parts in seen
                    or not 0 < member.file_size <= size_limit or member.flag_bits & 1
                    or total > 400_000_000 or len(seen) >= 500):
                raise ValueError(f"Entrada AUTO-02 inválida: {member.filename!r}")
            seen.add(parts)
            target = destination.joinpath(*parts)
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.open(member) as stream, target.open("xb") as output:
                copyfileobj(stream, output)


def verify_source(folder, source, entry):
    receipts = read_json(folder / RECEIPTS)
    expected = {RECEIPTS}
    captures = {}
    failed = entry["estado"] == "fallo"
    for name, receipt in receipts.items():
        url = receipt["url"]
        if source in INE:
            official = url == INE_INPUTS[name].url
        elif source in {"ive", "dirce"}:
            official = url == SOURCES[source].url
        elif name == "catalogo.html":
            official = url == SOURCES[source].url
        elif source == "tgss":
            official = re.fullmatch(r"https://www\.seg-social\.es/descarga/es/Muni\w+", url, re.I)
        elif name.endswith(".html"):
            official = re.fullmatch(re.escape(SEPE) + r"/20\d\d/[a-z]+\.html", url)
        else:
            official = re.fullmatch(r"https://www\.sepe\.es/HomeSepe/dam/jcr:[a-f0-9-]+/MUNI_CASTELLON_\d{4}\.xls", url, re.I)
        if (not allowed(source, name) or not official or receipt["file"] != name
                or receipt["transport"] != "HTTPS" or ("error" in receipt and not failed)):
            raise ValueError(f"Recibo incompatible en {source}/{name}")
        if "error" in receipt and "sha256" not in receipt:
            continue
        final = receipt["final_url"]
        if receipt["http_status"] != 200 or (final != url and not (
                source == "tgss" and name.endswith(".xlsx") and re.fullmatch(
                    r"https://www\.seg-social\.es/wps/wcm/connect/wss/[a-f0-9-]+/[\w.-]+\.xlsx\?MOD=AJPERES", final, re.I))):
            raise ValueError(f"Destino inesperado en {name}")
        verify_body(folder / name, receipt, max_bytes=limit(url))
        expected.add(name)
        if not name.endswith(".html"):
            key = name if source in INE else name[5:12] if source in {"tgss", "sepe"} else "base"
            captures[key] = (url, receipt["sha256"])
    if expected != {p.name for p in folder.iterdir()}:
        raise ValueError(f"Inventario distinto del manifiesto de {source}")
    if not failed:
        originals = {k: (v["url"], v["sha256"]) for k, v in entry["originales"].items()}
        if source in INE:
            required = set(SOURCES[source].files)
        elif source in {"tgss", "sepe"}:
            required = set(entry["cambios"]["periodos_validados"])
            catalogs = {"catalogo.html"}
            if source == "sepe":
                catalogs.update(f"catalogo-{month}.html" for month in required)
            if catalogs != {n for n in receipts if n.endswith(".html")}:
                raise ValueError("Índices mensuales incompletos")
        else:
            required = {"base"}
        if not required or captures.keys() != required or originals != captures:
            raise ValueError(f"Originales incompatibles con el informe de {source}")


def verify_package(folder, run):
    report = read_json(folder / "ejecucion.json")
    if report["github"] != {"commit": run["head_sha"], "run": run["id"], "intento": run["run_attempt"]}:
        raise ValueError("Informe ajeno al intento o commit")
    entries = report["fuentes"]
    if not entries and report["estado"] == "aplazada":
        if (not report["proximas_consultas"].keys() == SOURCES.keys()
                or {p.name for p in folder.iterdir()} != {"ejecucion.json", "FUENTES.md"}):
            raise ValueError("Inventario de ejecución aplazada inválido")
        return "aplazada"
    if not entries or not entries.keys() <= SOURCES.keys():
        raise ValueError("Selección de fuentes inválida")
    expected = {"ejecucion.json", "FUENTES.md"}
    dirty = set()
    failures = set()
    for source, entry in entries.items():
        if entry["estado"] == "fallo":
            failures.add(source)
            if not (folder / source).exists():
                continue
        else:
            changes = entry["cambios"]
            changed = any(changes.get(key) for key in ("periodos_nuevos", "revisiones", "periodos_historicos_incorporados"))
            if entry["estado"] != ("candidato" if changed else "sin_cambios"):
                raise ValueError("Estado incoherente con los cambios")
            if changed:
                dirty.add(source)
        expected.add(source)
        verify_source(folder / source / "descargas", source, entry)
    for key, (name, base, sources) in PROJECTIONS.items():
        if dirty & sources:
            expected.add(name)
            if (not re.fullmatch("[0-9a-f]{64}", report[base])
                    or report[key] != {"file": name, "sha256": hash_file(folder / name), "base": report[base]}):
                raise ValueError(f"Candidato o edición base incorrectos en {name}")
        elif key in report:
            raise ValueError("Candidato sin cambios")
    state = "candidato" if dirty else "sin_cambios"
    if failures:
        state = "fallo" if failures == entries.keys() else "parcial"
    if state != report["estado"] or expected != {p.name for p in folder.iterdir()}:
        raise ValueError("Estado o inventario global incoherente")
    return state


def compare_candidate_bases(report, data):
    return {item["file"]: hash_file(data / item["file"]) == item["base"]
            for key, item in report.items() if key in PROJECTIONS}

"""AUTO-02. Candidatos locales de actividad y empleo y del observatorio M17."""
import argparse
from collections import defaultdict
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import re
from tempfile import mkdtemp

from infocs.observatorio.contrato import digest, hash_file, municipality_catalog, read_json
from infocs.observatorio.publicacion import write_json
from statistics_sources import Acquisition, SOURCES, TransientDownloadError
from statistics_ine import IneSource, PreservedIne, project_ine

ROOT = Path(__file__).resolve().parents[1]
SNAPSHOT = ROOT / "site/src/data/actividad-empleo-municipal.json"
M17 = SNAPSHOT.with_name("observatorio.json")


def ordinal(period, frequency):
    pattern = {1: r"(20\d\d)", 4: r"(20\d\d)-T([1-4])", 12: r"(20\d\d)-(0[1-9]|1[0-2])"}
    match = re.fullmatch(pattern[frequency], period)
    if not match:
        raise ValueError(f"Periodo incompatible: {period}")
    return int(match[1]) * frequency + (int(match[2]) if frequency > 1 else 1)


def merge(base, name, rows, captures, codes, today):
    spec = SOURCES[name]
    if set(rows) != set(spec.indicators):
        raise ValueError("Indicadores incompletos o desconocidos")
    old = base["series"][spec.indicators[0]]["periodos"]
    periods = sorted({p for values in rows.values() for series in values.values() for p in series})
    combined = sorted(set(old) | set(periods))
    positions = [ordinal(p, spec.frequency) for p in combined]
    ceiling = today.year * spec.frequency + (today.month - 1) * spec.frequency // 12 + 1
    if (not periods or old[-1] not in periods or positions[-1] > ceiling
            or any(b != a + 1 for a, b in zip(positions, positions[1:]))):
        raise ValueError("Actualización incompleta, futura o con retroceso")
    if spec.frequency == 12 and set(periods) != set(captures):
        raise ValueError("Los meses no coinciden con sus recibos")
    if spec.window:
        if len(periods) != spec.window or periods != combined[-spec.window:]:
            raise ValueError("Ventana oficial incompleta")
    elif spec.frequency != 12 and not set(old) <= set(periods):
        raise ValueError("La tabla ha perdido periodos históricos")

    sources = base["fuentes"][name].copy()
    updates = {}
    revisions = []
    for indicator, municipalities in rows.items():
        before = base["series"][indicator]
        if (before["periodos"] != old or before["municipios"].keys() != codes
                or municipalities.keys() != codes):
            raise ValueError(f"Cobertura municipal incompatible en {indicator}")
        projected = {}
        for period in periods:
            cells = [values.get(period) for values in municipalities.values()]
            if not any(cell is not None for cell in cells):
                raise ValueError(f"Serie vacía en {indicator}/{period}")
        for code, values in municipalities.items():
            history = dict(zip(old, before["municipios"][code], strict=True))
            for period in periods:
                if period not in values:
                    # IVE omite combinaciones sectoriales. Nunca retirar una observación por omisión.
                    if (not spec.sparse_details or indicator == spec.indicators[0]
                            or history.get(period) is not None):
                        raise ValueError(f"Falta {indicator}/{code}/{period}")
                    history[period] = None
                    continue
                value = values[period]
                if period in history and history[period] != value:
                    previous = (sources.get(period) or sources["base"])["sha256"]
                    current = (captures.get(period) or captures["base"])["sha256"]
                    if previous == current:
                        raise ValueError(f"Cambio sin nuevo original en {indicator}/{code}/{period}")
                    revisions.append({"serie": indicator, "ine": code, "periodo": period,
                                      "sha256_anterior": previous, "sha256_nuevo": current,
                                      "retirada": isinstance(history[period], int) and not isinstance(value, int)})
                history[period] = value
            projected[code] = [history[p] for p in combined]
        updates[indicator] = {"periodos": combined, "municipios": projected}

    if "base" in captures:
        # El portal consulta primero el periodo explícito y después la captura base.
        for period in old:
            if period not in periods:
                sources.setdefault(period, sources["base"])
        for period in periods:
            sources.pop(period, None)
    sources.update(captures)
    changes = {"periodo_anterior": old[-1], "periodo_candidato": combined[-1],
               "periodos_nuevos": sorted(set(periods) - set(old)), "revisiones": revisions,
               "municipios": len(codes), "indicadores": len(updates), "periodos_validados": periods,
               "content_hash": digest(updates)}
    return updates, sources, changes


def execute(output, selected, previous=None, ine_archive=None):
    codes = set(municipality_catalog()[0])
    now = datetime.now(timezone.utc)
    output.mkdir(parents=True, exist_ok=True)
    run = Path(mkdtemp(prefix=now.strftime("%Y%m%dT%H%M%SZ-"), dir=output))
    print(run, flush=True)
    candidate = None
    observatory = None
    report = {"inicio": now.isoformat(), "fuentes": {}, "alertas": []}
    if os.getenv("GITHUB_ACTIONS") == "true" and os.getenv("GITHUB_RUN_ID"):
        report["github"] = {"commit": os.environ["GITHUB_SHA"], "run": int(os.environ["GITHUB_RUN_ID"]),
                            "intento": int(os.environ["GITHUB_RUN_ATTEMPT"])}
    changed = False
    for name in selected:
        spec = SOURCES[name]
        entry = report["fuentes"][name] = {"intervalo_dias": spec.days}
        try:
            due = (previous or {}).get("fuentes", {}).get(name, {}).get("proxima_consulta")
            if due and now < datetime.fromisoformat(due):
                entry.update(estado="aplazada", proxima_consulta=due)
                continue
            checked = now
            if ine_archive:
                acquisition = PreservedIne(ine_archive / name / "descargas")
                entry["archivo_origen"] = ine_archive.name
                checked = min(datetime.fromisoformat(acquisition.receipts[file]["checked_at"])
                              for file in spec.files)
            else:
                folder = run / name
                folder.mkdir()
                acquisition = Acquisition(folder / "descargas")
            if isinstance(spec, IneSource):
                report["sha256_base_m17"] = hash_file(M17)
                entry["originales"] = {}
                primary = spec.acquire(acquisition, codes, entry["originales"])
                updated, changes = project_ine(observatory or read_json(M17), primary, now.date())
                dirty = updated is not None
                if dirty:
                    observatory = updated
            else:
                if candidate is None:
                    base = read_json(SNAPSHOT)
                    if base["version"] != 1:
                        raise ValueError("Versión de actividad y empleo incompatible")
                    report["sha256_base"] = hash_file(SNAPSHOT)
                    candidate = deepcopy(base)
                last = base["series"][spec.indicators[0]]["periodos"][-1]
                rows = defaultdict(lambda: defaultdict(dict))
                captures = spec.acquire(acquisition, last, codes, rows)
                updates, sources, changes = merge(base, name, rows, captures, codes, now.date())
                entry["originales"] = captures
                dirty = bool(changes["periodos_nuevos"] or changes["revisiones"])
                if dirty:
                    candidate["series"].update(updates)
                    candidate["fuentes"][name] = sources
                    changed = True
            entry.update(estado="candidato" if dirty else "sin_cambios", cambios=changes,
                         consulta_valida=checked.isoformat(), proxima_consulta=(checked + timedelta(days=spec.days)).isoformat())
            if changes["revisiones"]:
                report["alertas"].append(f"{name}: revisar cambios históricos")
        except Exception as error:
            entry.update(estado="fallo", transitorio=isinstance(error, TransientDownloadError),
                         error=f"{type(error).__name__}: {error}")
            report["alertas"].append(f"{name}: {entry['error']}")
        finally:
            print(name, entry["estado"], entry.get("error", ""), flush=True)
            write_json(run / "ejecucion.json", report)

    if changed:
        candidate["consultado"] = now.date().isoformat()
        path = run / SNAPSHOT.name
        write_json(path, candidate)
        report["candidato"] = {"file": path.name, "sha256": hash_file(path), "base": report["sha256_base"]}
    if observatory is not None:
        path = run / M17.name
        write_json(path, observatory)
        report["candidato_m17"] = {"file": path.name, "sha256": hash_file(path), "base": report["sha256_base_m17"]}
    states = {item["estado"] for item in report["fuentes"].values()}
    failed = "fallo" in states
    if failed:
        report["estado"] = "parcial" if states & {"candidato", "sin_cambios"} else "fallo"
    elif states == {"aplazada"}:
        report["estado"] = "aplazada"
    else:
        report["estado"] = "candidato" if "candidato" in states else "sin_cambios"
    write_json(run / "ejecucion.json", report)
    return int(failed)


def last_valid(reports):
    """Combina consultas independientes sin que un fallo avance el plazo."""
    sources = {}
    for report in reports:
        for name, entry in report["fuentes"].items():
            if entry["estado"] not in {"candidato", "sin_cambios", "aplazada"}:
                continue
            due = datetime.fromisoformat(entry["proxima_consulta"])
            if name not in sources or due > datetime.fromisoformat(sources[name]["proxima_consulta"]):
                sources[name] = entry
    return {"fuentes": sources}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "archive/incoming/auto-02")
    parser.add_argument("--source", action="append", choices=SOURCES)
    parser.add_argument("--previous", action="append", type=Path, help="ejecucion.json anterior para respetar los intervalos")
    parser.add_argument("--ine-archive", type=Path, help="Reprocesar una ejecución INE conservada sin red")
    args = parser.parse_args()
    ine = [name for name, spec in SOURCES.items() if isinstance(spec, IneSource)]
    selected = args.source or (ine if args.ine_archive else SOURCES)
    if args.ine_archive and (args.previous or set(selected) - set(ine)):
        parser.error("--ine-archive solo admite fuentes INE y no usa --previous")
    return execute(args.output, dict.fromkeys(selected),
                   last_valid(map(read_json, args.previous)) if args.previous else None, args.ine_archive)


if __name__ == "__main__":
    raise SystemExit(main())

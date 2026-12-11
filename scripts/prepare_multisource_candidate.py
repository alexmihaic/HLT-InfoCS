"""AUTO-02. Candidato local de actividad y empleo, sin publicación."""
import argparse
from collections import defaultdict
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from pathlib import Path
import re
from tempfile import mkdtemp

from infocs.observatorio.contrato import digest, hash_file, municipality_catalog, read_json
from infocs.observatorio.publicacion import write_json
from statistics_sources import Acquisition, SOURCES

ROOT = Path(__file__).resolve().parents[1]
SNAPSHOT = ROOT / "site/src/data/actividad-empleo-municipal.json"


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


def execute(output, selected, previous=None):
    base = read_json(SNAPSHOT)
    if base["version"] != 1:
        raise ValueError("Versión de actividad y empleo incompatible")
    codes = set(municipality_catalog()[0])
    now = datetime.now(timezone.utc)
    output.mkdir(parents=True, exist_ok=True)
    run = Path(mkdtemp(prefix=now.strftime("%Y%m%dT%H%M%SZ-"), dir=output))
    print(run, flush=True)
    candidate = deepcopy(base)
    report = {"inicio": now.isoformat(), "sha256_base": hash_file(SNAPSHOT), "fuentes": {}, "alertas": []}
    changed = False
    for name in selected:
        spec = SOURCES[name]
        entry = report["fuentes"][name] = {"intervalo_dias": spec.days}
        try:
            due = (previous or {}).get("fuentes", {}).get(name, {}).get("proxima_consulta")
            if due and now < datetime.fromisoformat(due):
                entry.update(estado="aplazada", proxima_consulta=due)
                continue
            folder = run / name
            folder.mkdir()
            acquisition = Acquisition(folder / "descargas")
            last = base["series"][spec.indicators[0]]["periodos"][-1]
            rows = defaultdict(lambda: defaultdict(dict))
            captures = spec.acquire(acquisition, last, codes, rows)
            updates, sources, changes = merge(base, name, rows, captures, codes, now.date())
            dirty = bool(changes["periodos_nuevos"] or changes["revisiones"])
            entry.update(estado="candidato" if dirty else "sin_cambios", cambios=changes,
                         originales=captures, proxima_consulta=(now + timedelta(days=spec.days)).isoformat())
            if dirty:
                candidate["series"].update(updates)
                candidate["fuentes"][name] = sources
                changed = True
                if changes["revisiones"]:
                    report["alertas"].append(f"{name}: revisar cambios históricos")
        except Exception as error:
            entry.update(estado="fallo", error=f"{type(error).__name__}: {error}")
            report["alertas"].append(f"{name}: {entry['error']}")
        finally:
            print(name, entry["estado"], entry.get("error", ""), flush=True)
            write_json(run / "ejecucion.json", report)

    if changed:
        candidate["consultado"] = now.date().isoformat()
        path = run / SNAPSHOT.name
        write_json(path, candidate)
        report["candidato"] = {"file": path.name, "sha256": hash_file(path)}
    states = {item["estado"] for item in report["fuentes"].values()}
    failed = "fallo" in states
    if failed:
        report["estado"] = "parcial" if states & {"candidato", "sin_cambios"} else "fallo"
    elif states == {"aplazada"}:
        report["estado"] = "aplazada"
    else:
        report["estado"] = "candidato" if changed else "sin_cambios"
    write_json(run / "ejecucion.json", report)
    return int(failed)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "archive/incoming/auto-02")
    parser.add_argument("--source", action="append", choices=SOURCES)
    parser.add_argument("--previous", type=Path, help="ejecucion.json anterior para respetar los intervalos")
    args = parser.parse_args()
    return execute(args.output, dict.fromkeys(args.source or SOURCES),
                   read_json(args.previous) if args.previous else None)


if __name__ == "__main__":
    raise SystemExit(main())

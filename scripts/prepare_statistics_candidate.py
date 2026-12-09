"""Build and log an isolated candidate from the official SEPE municipal CSV."""

import argparse
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
import re
from shutil import copyfile
from tempfile import mkdtemp
from urllib.request import Request, build_opener

from infocs.observatorio.contrato import (
    MONTH, NO_PERIOD, SEPE, SEPE_CATALOG, SEPE_FILE, YEAR, digest, hash_file, municipality_catalog, read_json,
)
from infocs.observatorio.corte import (
    INE_INPUTS, RECEIPTS, ExactDistribution, check_sepe_continuity, fetch_distributions, verify_body,
)
from infocs.observatorio.publicacion import publish, read_release, write_json

from prepare_municipal_observatory import project

ROOT = Path(__file__).resolve().parents[1]
SNAPSHOT = ROOT / "site/src/data/observatorio.json"
INDICATOR = "paro-registrado"
MAX_CATALOG_BYTES = 4_000_000


class SepeCatalog(HTMLParser):
    def __init__(self):
        super().__init__()
        self.files = {}

    def handle_starttag(self, tag, attrs):
        href = dict(attrs).get("href") or ""
        if tag == "a" and href.startswith(SEPE):
            filename = href.removeprefix(SEPE)
            if match := re.fullmatch(SEPE_FILE, filename):
                self.files[match[1]] = filename


def discover(run, today, required_years):
    request = Request(SEPE_CATALOG, headers={"User-Agent": "InfoCS-Observatorio/1.0"})
    with build_opener(ExactDistribution()).open(request, timeout=20) as response:
        body = response.read(MAX_CATALOG_BYTES + 1)
    if not 0 < len(body) <= MAX_CATALOG_BYTES:
        raise ValueError("Tamaño inválido del catálogo SEPE")
    (run / "catalogo-sepe.html").write_bytes(body)
    catalog = SepeCatalog()
    catalog.feed(body.decode("utf-8"))
    missing = required_years - catalog.files.keys()
    if missing:
        raise ValueError(f"El catálogo oficial no lista los CSV SEPE esperados: {sorted(missing)}")
    years = required_years | ({str(today.year)} & catalog.files.keys())
    return catalog.files, tuple(catalog.files[year] for year in sorted(years))


def restore_ine(archive, baseline, directory, receipts):
    _, manifest = read_release(archive, baseline["generation"])
    published = {entry["file"]: entry["capture_id"] for entry in baseline["sources"]}
    for name in INE_INPUTS:
        capture = manifest["captures"][published[name]]
        path = archive / "originales" / "sha256" / capture["sha256"]
        verify_body(path, capture)
        copyfile(path, directory / name)
        receipts[name] = capture


def index(snapshot, indicator):
    return {(code, row[0]): row for code, series in snapshot["municipalities"].items()
            for row in series[indicator]}


def source_hash(snapshot, row):
    return snapshot["sources"][row[4]]["sha256"] if row[4] is not None else None


def compare(baseline, candidate, indicator):
    if (baseline["contract_version"] != candidate["contract_version"]
            or baseline["territory"] != candidate["territory"]
            or baseline["series"] != candidate["series"]
            or baseline["municipalities"].keys() != candidate["municipalities"].keys()):
        raise ValueError("La edición cambia el contrato o universo publicado")
    for other in baseline["series"].keys() - {indicator}:
        before, after = index(baseline, other), index(candidate, other)
        if baseline["cut_periods"][other] != candidate["cut_periods"][other] or before.keys() != after.keys():
            raise ValueError(f"Cambio de periodos fuera del alcance: {other}")
        for key, old in before.items():
            new = after[key]
            if old[1:4] != new[1:4] or old[6:8] != new[6:8]:
                raise ValueError(f"Cambio de datos fuera del alcance: {other}/{key}")

    before, after = index(baseline, indicator), index(candidate, indicator)
    if before.keys() - after.keys():
        raise ValueError("La edición pierde observaciones publicadas")
    old_period = baseline["cut_periods"][indicator][-1]
    new_period = candidate["cut_periods"][indicator][-1]
    if new_period < old_period:
        raise ValueError("La edición retrocede el último periodo publicado")
    check_sepe_continuity(old_period, new_period, {period for _, period in after})

    incorporated = {
        key for key, row in after.items()
        if row[2] != NO_PERIOD and (key not in before or before[key][2] == NO_PERIOD)
    }
    added = sorted({period for _, period in incorporated})
    result = {"periodo_anterior": old_period, "periodo_candidato": new_period,
              "periodos_nuevos": [period for period in added if period > old_period],
              "periodos_historicos_incorporados": [period for period in added if period <= old_period],
              "observaciones_incorporadas": len(incorporated),
              "revisiones": [], "retiradas_para_revision": []}
    unit = baseline["series"][indicator]["unit"]
    for key in sorted(before.keys() - incorporated):
        old, new = before[key], after[key]
        if old[1:3] == new[1:3]:
            continue
        old_hash, new_hash = source_hash(baseline, old), source_hash(candidate, new)
        if old_hash == new_hash or not new_hash:
            raise ValueError(f"Revisión sin evidencia de una nueva captura: {key}")
        code, period = key
        change = {"ine": code, "periodo": period}
        for label, row, sha in (("antes", old, old_hash), ("despues", new, new_hash)):
            semantic = {"geo_code": code, "series_id": indicator, "period": period, "unit": unit,
                        "value": row[1], "availability": row[2]}
            proof = {"estado": row[2], "sha256_original": sha, "linea": row[5],
                     "sha256_semantico": digest(semantic)}
            # A newly suppressed count must not be surfaced in the review artifact.
            if new[1] is not None:
                proof["valor"] = row[1]
            change[label] = proof
        bucket = "retiradas_para_revision" if old[1] is not None and new[1] is None else "revisiones"
        result[bucket].append(change)
    return result


def build_candidate(run, args, report):
    baseline = read_json(SNAPSHOT)
    report["generacion_base"] = baseline["generation"]
    report["sha256_base"] = hash_file(SNAPSHOT)
    published = {entry["file"]: entry["sha256"] for entry in baseline["sources"]}
    years = {match[1] for name in published if (match := re.fullmatch(SEPE_FILE, name))}
    years.update(args.sepe_year)
    today = datetime.now(timezone.utc)
    catalog, names = discover(run, today, years)
    report["catalogo"] = {"url": SEPE_CATALOG, "anios": sorted(catalog),
                          "sha256": hash_file(run / "catalogo-sepe.html")}

    directory = run / "descargas"
    receipts = fetch_distributions(directory, names if args.base_archive else (*INE_INPUTS, *names))
    if args.base_archive:
        restore_ine(args.base_archive, baseline, directory, receipts)
        write_json(directory / RECEIPTS, receipts)
    report["originales"] = {
        name: {**receipt, "estado": ("fallo" if "error" in receipt else
                                     "mismo_hash" if receipt["sha256"] == published.get(name) else
                                     "hash_nuevo" if name in published else "distribucion_nueva")}
        for name, receipt in receipts.items()
    }
    mismatches = [name for name in INE_INPUTS if receipts[name].get("sha256") != published.get(name)]
    if mismatches:
        raise ValueError("Los originales INE de la edición vigente no están disponibles con su SHA-256: "
                         + ", ".join(mismatches) + ". Utilice --base-archive con la edición exacta.")

    archive = run / "archivo-validacion"
    codes, territory = municipality_catalog()
    expected = max(baseline["cut_periods"][INDICATOR][-1], args.expect_period or "")
    placeholders = {row[0] for row in index(baseline, INDICATOR).values() if row[2] == NO_PERIOD}
    generation, manifest = publish(directory, archive, codes, territory, {INDICATOR: expected},
                                   preserved_sepe_periods=placeholders)
    candidate = project(archive, generation)
    changes = compare(baseline, candidate, INDICATOR)
    report["cobertura"] = {"municipios": len(codes), "observaciones_corte": manifest["cut_rows"],
                           "observaciones_historicas": manifest["history_rows"]}
    report["cambios"] = changes
    if not any(changes[field] for field in ("observaciones_incorporadas", "revisiones", "retiradas_para_revision")):
        report["estado"] = "sin_cambios"
        return
    write_json(run / "observatorio.json", candidate)
    report.update(estado="candidato", generacion_candidata=generation,
                  sha256_candidato=hash_file(run / "observatorio.json"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True, help="Carpeta para ejecuciones aisladas")
    parser.add_argument("--base-archive", type=Path, help="Archivo M17 con originales INE de la edición base")
    parser.add_argument("--sepe-year", action="append", default=[], help="Año histórico adicional del catálogo")
    parser.add_argument("--expect-period", help="Periodo mínimo de paro registrado, AAAA-MM")
    args = parser.parse_args()
    if any(not re.fullmatch(YEAR, year) for year in args.sepe_year):
        parser.error("--sepe-year exige un año de cuatro cifras")
    if args.expect_period and not re.fullmatch(MONTH, args.expect_period):
        parser.error("--expect-period exige un periodo AAAA-MM")
    args.output.mkdir(parents=True, exist_ok=True)
    run = Path(mkdtemp(prefix="sepe-", dir=args.output))
    report = {"version": 1, "fuente": INDICATOR, "inicio": datetime.now(timezone.utc).isoformat()}
    try:
        build_candidate(run, args, report)
    except (OSError, ValueError, KeyError, TypeError) as error:
        report.update(estado="fallo", error=f"{type(error).__name__}: {error}")
        print(f"{type(error).__name__}: {error}", flush=True)
    finally:
        report["fin"] = datetime.now(timezone.utc).isoformat()
        write_json(run / "ejecucion.json", report)
        print(run / "ejecucion.json", flush=True)
    return 2 if report["estado"] == "fallo" else 0


if __name__ == "__main__":
    raise SystemExit(main())

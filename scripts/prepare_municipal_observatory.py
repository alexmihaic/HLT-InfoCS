"""Fija para Astro una proyección pública del corte verificado, sin originales."""
import argparse
from pathlib import Path

from infocs.observatorio.contrato import canonical, municipality_catalog, read_json
from infocs.observatorio.publicacion import read_release


def project(output, generation):
    directory, manifest = read_release(output, generation)
    municipalities, _ = municipality_catalog()
    if municipalities != manifest["municipalities"]:
        raise ValueError("El corte M17 no corresponde al catálogo INE del portal")

    history = read_json(directory / "historico.json")["observations"]
    if len(history) != manifest["history_rows"]:
        raise ValueError("El histórico difiere del inventario de M17")
    rows = {code: {series: [] for series in manifest["series"]} for code in sorted(municipalities)}
    captures = manifest["captures"]
    used = sorted({capture for row in history for capture in
                   (row["primary"]["capture_id"], row["adrh_population_capture_id"]) if capture})
    sources = [{"capture_id": capture, **{field: captures[capture][field] for field in
                ("file", "url", "operation", "documentation", "sha256", "checked_at", "published_at",
                 "file_mtime_utc")}} for capture in used]
    indexes = {capture: index for index, capture in enumerate(used)}
    periods = manifest["cut_periods"]
    seen = set()
    for row in history:
        code, series, period = (row[field] for field in ("geo_code", "series_id", "period"))
        identity = code, series, period
        if identity in seen or row["unit"] != manifest["series"][series]["unit"]:
            raise ValueError(f"Observación duplicada o unidad incompatible: {identity}")
        seen.add(identity)
        proof = row["primary"]
        rows[code][series].append([period, row["value"], row["availability"], proof["raw_token"],
                                   indexes.get(proof["capture_id"]), proof["line"], row["adrh_method"],
                                   row["adrh_population"], indexes.get(row["adrh_population_capture_id"]),
                                   row["adrh_population_line"]])
    selected = {(code, series, period) for code in municipalities
                for series, values in periods.items() for period in values}
    current = read_json(directory / "corte.json")
    if len(selected) != manifest["cut_rows"] or not selected <= seen or current["observations"] != [
        row for row in history if row["period"] in periods[row["series_id"]]
    ]:
        raise ValueError("La selección del corte no corresponde a su histórico M17")
    return {"generation": generation, "contract_version": manifest["contract_version"],
            "cut_id": manifest["cut_id"], "cut_periods": periods, "territory": manifest["territory"],
            "series": manifest["series"], "adrh_methodology_url": manifest["adrh_methodology_url"],
            "sources": sources, "municipalities": rows}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("generation")
    args = parser.parse_args()
    target = Path(__file__).resolve().parents[1] / "site" / "src" / "data" / "observatorio.json"
    target.write_bytes(canonical(project(args.archive, args.generation)) + b"\n")


if __name__ == "__main__":
    main()

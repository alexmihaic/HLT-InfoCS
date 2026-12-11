"""Build the municipal employment cut from preserved official files.

The offline importer uses openpyxl 3.1.5 and xlrd 2.0.2. The portal uses JSON.
Pass a directory with sources.json (original filenames to URLs) and its downloads.
"""
import argparse
import csv
import hashlib
import json
import re
from collections import defaultdict
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DIRCE = "https://www.ine.es/jaxiT3/files/t/csv_bdsc/4721.csv"
MONTHS = "ENERO FEBRERO MARZO ABRIL MAYO JUNIO JULIO AGOSTO SEPTIEMBRE OCTUBRE NOVIEMBRE DICIEMBRE".split()
DIRCE_FIELDS = {
    "Total": "empresas", "Industria": "empresa-industria", "F Construcción": "empresa-construccion",
    "Comercio, transporte y hostelería": "empresa-comercio", "Total servicios": "empresa-servicios",
}
SECTORS = ("agricultura", "industria", "construccion", "servicios")
AGES = ("menores25", "25a44", "45omas")


def observation(value):
    """Keep the original undisclosed cells and bounds apart from exact counts."""
    if value is None:
        return None
    if isinstance(value, (int, float)):
        if value < 0 or int(value) != value:
            raise ValueError(f"Expected a non-negative integer: {value!r}")
        return int(value)
    value = value.strip()
    if not value:
        return None
    if re.fullmatch(r"(?:\d{1,3}(?:\.\d{3})+|\d+)", value):
        return int(value.replace(".", ""))
    if value in (".", "..", "...", "-", ":") or re.fullmatch(r"(?:<|>=|≥)\s*\d+(?:\.\d{3})*", value):
        return value
    raise ValueError(f"Unexpected marker: {value!r}")


def put(result, indicator, code, period, value):
    values = result[indicator][code]
    if period in values:
        raise ValueError(f"Duplicate observation: {indicator}/{code}/{period}")
    values[period] = observation(value)


def read_dirce(path, codes, result):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.reader(stream, delimiter=";")
        if next(reader) != ["Totales Territoriales", "Provincias", "Municipios", "Grupos CNAE", "Periodo", "Total"]:
            raise ValueError("Unexpected DIRCE columns")
        for _, province, municipality, group, period, value in reader:
            code = municipality.partition(" ")[0]
            if code in codes and province.startswith("12 ") and group in DIRCE_FIELDS:
                put(result, DIRCE_FIELDS[group], code, period, value)


def period_label(period):
    year, month = period.split("-")
    return f"{MONTHS[int(month) - 1]} {year}"


def read_tgss(path, period, codes, result):
    import openpyxl

    workbook = openpyxl.load_workbook(path, read_only=True, data_only=True)
    records = workbook.worksheets[0].values
    expected = period_label(period).replace(" ", " DE ", 1)
    if expected not in next(records)[0]:
        raise ValueError(f"Wrong period inside {path.name}")
    columns = next(records)
    if columns[:3] != ("PROVINCIA", "MUNICIPIO", "TRAB"):
        raise ValueError(f"Unexpected TGSS columns in {path.name}")
    total = columns.index("TOTAL")
    reta = next(i for i, name in enumerate(columns) if name and "Autónomos" in name)
    for row in records:
        province, municipality = row[:2]
        code = str(municipality).partition(" ")[0]
        if code in codes:
            if not str(province).startswith("12 "):
                raise ValueError(f"Wrong province for {code}")
            put(result, "afiliacion-tgss", code, period, row[total])
            put(result, "autonomos", code, period, row[reta])
    workbook.close()


def read_sepe(path, period, codes, result):
    import xlrd

    raw = path.read_bytes()
    # SEPE's legacy files have a malformed byte-order marker. Normalise only
    # the in-memory copy of that CFB v3 header, preserving the original bytes.
    if raw[:8] == bytes.fromhex("d0cf11e0a1b11ae1") and raw[26:34] == bytes.fromhex("0300ffff09000600"):
        raw = raw[:28] + b"\xfe\xff" + raw[30:]
    book = xlrd.open_workbook(file_contents=raw)
    for sheet_name in ("CONTRATOS", "PARO"):
        sheet = book.sheet_by_name(sheet_name)
        if period_label(period) not in [str(cell).strip() for cell in sheet.row_values(3)] or "CASTELL" not in sheet.cell_value(3, 1):
            raise ValueError(f"Wrong geography or period inside {path.name}")
        if sheet.cell_value(4, 2).strip() != "TOTAL" or sheet.cell_value(4, 9).strip() != "SECTORES":
            raise ValueError(f"Unexpected headers in {path.name}/{sheet_name}")
        known = set()
        for row in (sheet.row_values(i) for i in range(7, sheet.nrows)):
            if not isinstance(row[0], float):
                continue
            code = str(int(row[0]))
            if code not in codes or code in known:
                raise ValueError(f"Unexpected code in {path.name}: {code}")
            known.add(code)
            if sheet_name == "CONTRATOS":
                put(result, "contratos", code, period, row[2])
                for i, sector in enumerate(SECTORS, start=9):
                    put(result, "contratos-" + sector, code, period, row[i])
            else:
                put(result, "paro-total-fuente", code, period, row[2])
                for i, sex in enumerate(("hombres", "mujeres")):
                    for j, age in enumerate(AGES):
                        put(result, f"paro-{sex}-{age}", code, period, row[3 + i * 3 + j])
        if known != codes:
            raise ValueError(f"{path.name}/{sheet_name} does not cover the expected municipal inventory")


def read_ive(path, codes, result):
    fields = {
        "Total": "afiliados-residencia", "Agricultura": "residentes-agricultura",
        "Industria": "residentes-industria", "Construcción": "residentes-construccion",
        "Servicios": "residentes-servicios", "Más de una sc": "residentes-varias-secciones",
    }
    with path.open(encoding="cp1252", newline="") as stream:
        reader = csv.DictReader(stream)
        if reader.fieldnames != ["Trimestre", "Municipios", "Sexo", "Sector de actividad", "Valor"]:
            raise ValueError(f"Unexpected IVE columns in {path.name}")
        for row in reader:
            code = row["Municipios"].partition(" - ")[0]
            if code not in codes or row["Sexo"] != "Ambos sexos":
                continue
            match = re.fullmatch(r"(\d{4}) - ([1-4])(?:er|[\xba\xb0]) trimestre", row["Trimestre"])
            if not match:
                raise ValueError(f"Unknown IVE period: {row['Trimestre']!r}")
            period = f"{match[1]}-T{match[2]}"
            put(result, fields[row["Sector de actividad"]], code, period, row["Valor"])


def fingerprint(path, url):
    with path.open("rb") as stream:
        return {"url": url, "sha256": hashlib.file_digest(stream, "sha256").hexdigest()}


def build(directory, consulted):
    catalog = json.loads((ROOT / "config/entities/castellon.json").read_text(encoding="utf-8"))
    codes = {entry["code"] for entry in catalog["municipalities"]}
    sources = json.loads((directory / "sources.json").read_text(encoding="utf-8"))
    result = defaultdict(lambda: defaultdict(dict))
    provenance = {"dirce": {"base": fingerprint(directory / "dirce.csv", DIRCE)}, "tgss": {}, "sepe": {}, "ive": {}}
    read_dirce(directory / "dirce.csv", codes, result)
    ive = [(name, url) for name, url in sources.items() if name in ("ive-hist.csv", "ive-latest.csv")]
    if len(ive) != 1:
        raise ValueError("Provide one official IVE residence export")
    name, url = ive[0]
    read_ive(directory / name, codes, result)
    provenance["ive"]["base"] = fingerprint(directory / name, url)
    by_source = {"tgss": read_tgss, "sepe": read_sepe}
    for name, url in sorted(sources.items()):
        match = re.fullmatch(r"(tgss|sepe)-(\d{4}-\d{2})\.xlsx?", name)
        if not match:
            continue
        source, period = match.groups()
        by_source[source](directory / name, period, codes, result)
        provenance[source][period] = fingerprint(directory / name, url)
    output = {"version": 1, "consultado": consulted.isoformat(), "fuentes": provenance, "series": {}}
    for indicator, municipalities in result.items():
        periods = sorted({period for observations in municipalities.values() for period in observations})
        series = {code: [rows.get(period) for period in periods] for code, rows in sorted(municipalities.items())}
        output["series"][indicator] = {"periodos": periods, "municipios": series}
    return output


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--checked", required=True, type=date.fromisoformat)
    args = parser.parse_args()
    output = build(args.directory, args.checked)
    for key, series in output["series"].items():
        print(key, series["periodos"][0], series["periodos"][-1],
              sum(isinstance(row[-1], int) for row in series["municipios"].values()))
    (ROOT / "site/src/data/actividad-empleo-municipal.json").write_text(
        json.dumps(output, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()

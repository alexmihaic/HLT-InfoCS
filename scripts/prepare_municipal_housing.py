"""Generate the local municipal cut from official downloads.

The offline importer uses openpyxl 3.1.5 and xlrd 2.0.2. The portal uses only JSON.
Input names: alquiler.xlsx, ventas.xls, precio.csv, turismo.csv, parque.csv.
"""
import argparse
import csv
import hashlib
import json
import re
import unicodedata
from collections import defaultdict
from datetime import date
from pathlib import Path

import openpyxl
import xlrd

ROOT = Path(__file__).resolve().parents[1]
FILES = {
    "serpavi": ("alquiler.xlsx", "https://cdn.mivau.gob.es/portal-web-mivau/vivienda/serpavi/2026-03_09_bd_SERPAVI_2011-2024%20-%20DEFINITIVO%20WEB_v2.xlsx"),
    "transacciones": ("ventas.xls", "https://cdn.transportes.gob.es/estadistica/BoletinOnline2/34010210.xls"),
    "precios": ("precio.csv", "https://www.ine.es/jaxiT3/files/t/csv_bdsc/69330.csv"),
    "turismo": ("turismo.csv", "https://www.ine.es/jaxiT3/files/t/csv_bdsc/39363.csv"),
    "censo": ("parque.csv", "https://www.ine.es/jaxi/files/tpx/csv_bdsc/59525.csv"),
}
# Variant spellings and the truncated label in table 34010210, inside the Castellón block.
SALES_ALIASES = {
    "Almazora/Almassora": "12009", "Benasal": "12026", "Benicasim/Benicàssim": "12028",
    "Benlloch": "12029", "Castellón de la Plana/Castelló de la Pla": "12040",
    "Chert/Xert": "12052", "Chodos/Xodos": "12055", "Herbés": "12068",
    "Oropesa del Mar/Orpesa": "12085", "Sarratella": "12103", "Sueras/Suera": "12108",
    "Useras/Useres (les)": "12122", "Villafranca del Cid/Vilafranca": "12129",
    "Vistabella del Maestrazgo": "12139",
}


def name_key(text):
    return "".join(char for char in unicodedata.normalize("NFKD", text.casefold())
                   if char.isascii() and char.isalnum())


def number(value):
    """Keep original publication markers distinct from numeric zero."""
    if value is None or value == "":
        return None
    if isinstance(value, (int, float)):
        if not (0 <= value < 1e12):
            raise ValueError(f"Unexpected numeric observation: {value!r}")
        return value
    value = value.strip()
    if not value:
        return None
    if re.fullmatch(r"(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d+)?", value):
        normalized = value.replace(".", "").replace(",", ".")
        return float(normalized) if "." in normalized else int(normalized)
    if value in ("..", "...", ".", "-", ":", "NA", "N.D.", "n.d.", "S", "c") or re.fullmatch(r"<\s*\d+", value):
        return value
    raise ValueError(f"Unexpected source marker: {value!r}")


def put(data, code, period, value):
    by_period = data.setdefault(code, {})
    if period in by_period:
        raise ValueError(f"Duplicate observation: {code}/{period}")
    by_period[period] = number(value)


def rows(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.reader(stream, delimiter=";")
        next(reader)
        yield from reader


def read_rent(path, codes):
    workbook = openpyxl.load_workbook(path, read_only=True, data_only=True)
    records = workbook["Municipios"].values
    header = next(records)
    fields = {
        "alquiler-mensual": "ALQTBID12_M_VC_",
        "alquiler-m2": "ALQM2_LV_M_VC_",
    }
    series = {key: {} for key in fields}
    columns = {key: {f"20{col[-2:]}": index for index, col in enumerate(header)
                     if isinstance(col, str) and col.startswith(prefix)}
               for key, prefix in fields.items()}
    if not all(set(cols) == {str(y) for y in range(2011, 2025)} for cols in columns.values()):
        raise ValueError("Unexpected SERPAVI edition or field names")
    for row in records:
        if str(row[0]).zfill(2) != "12":
            continue
        code = str(row[2])
        if code not in codes:
            continue
        for key, cols in columns.items():
            for period, index in cols.items():
                put(series[key], code, period, row[index])
    workbook.close()
    if any(set(data) != codes for data in series.values()):
        raise ValueError("SERPAVI municipality inventory differs from the INE catalog")
    return series


def read_sales(path, aliases, codes):
    sheet = xlrd.open_workbook(path, on_demand=True).sheet_by_name("Total ")
    start = [i for i in range(sheet.nrows) if sheet.cell_value(i, 1) == "Castellón/Castelló"]
    if len(start) != 1:
        raise ValueError("Unclear province boundary in 34010210")
    data, columns, provisional = {}, {}, []
    year = ""
    for i, heading in enumerate(sheet.row_values(10)):
        if heading:
            year = re.fullmatch(r"Año (\d{4})", heading.strip())[1]
        quarter = sheet.cell_value(12, i)
        if quarter:
            match = re.fullmatch(r"([1-4])º\s*(\(\*\))?", quarter.strip())
            period = f"{year}-T{match[1]}"
            columns[i] = period
            if match[2]:
                provisional.append(period)
    for i in range(start[0] + 1, sheet.nrows):
        row = sheet.row_values(i)
        if row[1] == "Valencia/València":
            break
        code = SALES_ALIASES.get(row[1]) or aliases.get(name_key(row[1]))
        if code not in codes or code in data:
            raise ValueError(f"Unmatched or duplicate sale row: {i}: {row[1]!r}")
        for col, period in columns.items():
            put(data, code, period, row[col])
    if set(data) != codes:
        raise ValueError("34010210 does not match all 135 official municipalities")
    return data, provisional


def read_ine(path, kind, codes, aliases):
    data = {}
    for row in rows(path):
        if kind == "turismo" and row[4] == "Viviendas turísticas":
            code, period = row[3].partition(" ")[0], row[5].replace("M", "-")
        elif kind == "censo" and row[2] == "Total":
            code, period = row[1].partition(" ")[0], "2021"
        elif kind == "precios" and row[2] == "Precio medio de la vivienda (Euros)":
            code, period = aliases.get(name_key(row[1])), row[3]
        else:
            continue
        if code in codes:
            put(data, code, period, row[-1])
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--checked", required=True, type=date.fromisoformat)
    args = parser.parse_args()
    catalog = json.loads((ROOT / "config/entities/castellon.json").read_text(encoding="utf-8"))["municipalities"]
    codes = {entry["code"] for entry in catalog}
    variants = defaultdict(set)
    for entry in catalog:
        for name in [entry["official_name"], *entry["official_variants"]]:
            variants[name_key(name)].add(entry["code"])
    aliases = {name: next(iter(matches)) for name, matches in variants.items() if len(matches) == 1}
    def file(source):
        return args.directory / FILES[source][0]
    sales, provisional = read_sales(file("transacciones"), aliases, codes)
    series = {
        **read_rent(file("serpavi"), codes),
        "compraventas": sales,
        "precio-compraventa": read_ine(file("precios"), "precios", codes, aliases),
        "viviendas-turisticas": read_ine(file("turismo"), "turismo", codes, aliases),
        "parque-residencial": read_ine(file("censo"), "censo", codes, aliases),
    }
    if set(series["parque-residencial"]) != codes:
        raise ValueError("Census municipality coverage differs from the catalog")
    sources = {}
    for key, (_, url) in FILES.items():
        with file(key).open("rb") as stream:
            sources[key] = {"url": url, "sha256": hashlib.file_digest(stream, "sha256").hexdigest()}
    cut = {"version": 1, "consultado": args.checked.isoformat(), "fuentes": sources,
           "compraventas_provisionales": provisional, "series": {}}
    for key, records in series.items():
        # Keep only editions in which the source published at least one municipal number.
        periods = sorted({p for data in records.values() for p, value in data.items() if isinstance(value, (int, float))})
        cut["series"][key] = {
            "periodos": periods,
            "municipios": {code: [data[p] if p in data else "sin_fila" for p in periods]
                           for code, data in sorted(records.items())},
        }
        print(key, periods[0], periods[-1], sum(isinstance(row[-1], (int, float))
                                                 for row in cut["series"][key]["municipios"].values()))
    output = ROOT / "site/src/data/vivienda-municipal.json"
    output.write_text(json.dumps(cut, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()

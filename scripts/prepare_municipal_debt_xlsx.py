"""Añade el XLSX municipal de deuda viva de 2025 al corte local de InfoCs."""

import argparse
from datetime import date
from decimal import Decimal
import hashlib
import json
from pathlib import Path
import re
from xml.etree import ElementTree
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
YEAR = "2025"
FILE = "deuda-viva-ayuntamientos-202512.xlsx"
URL = (
    "https://www.hacienda.gob.es/cdi/sist%20financiacion%20y%20deuda/"
    "informacioneells/2025/" + FILE
)
CENT = Decimal("0.01")


def worksheet(archive, sheet, strings):
    member = archive.getinfo(f"xl/worksheets/sheet{sheet}.xml")
    if member.file_size > 16 * 1024 * 1024:
        raise ValueError(f"Tamaño inesperado en {member.filename}")
    root = ElementTree.fromstring(archive.read(member))
    for row in root.findall(".//{*}row"):
        values = {}
        for cell in row.findall("{*}c"):
            raw = cell.findtext("{*}v")
            if raw is not None:
                column = re.match(r"[A-Z]+", cell.attrib["r"])[0]
                values[column] = (strings[int(raw)] if cell.get("t") == "s" else raw).strip()
        yield int(row.attrib["r"]), values


def extract(path, expected_codes):
    with ZipFile(path) as archive:
        strings_file = archive.getinfo("xl/sharedStrings.xml")
        if strings_file.file_size > 16 * 1024 * 1024:
            raise ValueError("Tamaño inesperado en la tabla de cadenas")
        strings = [
            "".join(t.text or "" for t in s.findall(".//{*}t"))
            for s in ElementTree.fromstring(archive.read(strings_file))
        ]
        workbook = ElementTree.fromstring(archive.read("xl/workbook.xml"))
        if [s.get("name") for s in workbook.findall(".//{*}sheet")] != [
            "Datos", "Datos_Format", "Resumen_CCAA_Prov",
        ]:
            raise ValueError("Hojas no reconocidas")

        rows = {}
        original_total = Decimal(0)
        header_seen = False
        for line, cells in worksheet(archive, 1, strings):
            if line == 12:
                header_seen = (
                    cells.get("A") == "Ejercicio" and cells.get("D") == "Código Provincia"
                    and cells.get("F") == "Código Municipio" and cells.get("G") == "Municipio"
                    and "31/12/2025" in cells.get("H", "") and "miles de euros" in cells.get("H", "")
                )
            if cells.get("D") != "12":
                continue
            code = "12" + cells.get("F", "")
            if (not header_seen or cells.get("A") != YEAR or cells.get("B") != "17"
                    or code not in expected_codes or code in rows or not cells.get("G")):
                raise ValueError(f"Identidad o ejercicio incompatibles en la fila {line}")
            amount = Decimal(cells["H"])
            if not amount.is_finite() or amount < 0:
                raise ValueError(f"Importe inválido en la fila {line}")
            original_total += amount
            euros = (amount * 1000).quantize(CENT)
            rows[code] = [float(euros / 1000), cells["G"], line]

        province_total, = [
            Decimal(cells["E"]) for _, cells in worksheet(archive, 3, strings)
            if cells.get("C") == "12" and cells.get("D") == "CASTELLON"
        ]
        if rows.keys() != expected_codes or abs(original_total - province_total) > Decimal("0.00001"):
            raise ValueError("Cobertura o suma provincial incompatibles")
    return dict(sorted(rows.items()))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("xlsx", type=Path)
    parser.add_argument("--checked", required=True, help="Fecha de consulta, AAAA-MM-DD")
    args = parser.parse_args()
    checked = date.fromisoformat(args.checked).isoformat()
    catalogue = json.loads((ROOT / "config/entities/castellon.json").read_text(encoding="utf-8"))
    target = ROOT / "site/src/data/hacienda-deuda.json"
    current = json.loads(target.read_text(encoding="utf-8"))
    codes = {town["code"] for town in catalogue["municipalities"]}
    if catalogue["province"]["code"] != "12" or len(codes) != catalogue["source"]["expected_municipality_count"]:
        raise ValueError("Catálogo de Castellón incompatible")
    rows = extract(args.xlsx, codes)
    current["ejercicios"][YEAR] = {
        "archivo": URL,
        "consultado": checked,
        "hoja": "Datos",
        "sha256": hashlib.sha256(args.xlsx.read_bytes()).hexdigest(),
        "municipios": rows,
    }
    text = json.dumps(current, ensure_ascii=False, indent=2)
    text = re.sub(r'\[\n\s+([\d.]+),\n\s+("[^"\n]*"),\n\s+(\d+)\n\s+\]', r'[\1, \2, \3]', text)
    target.write_text(text + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()

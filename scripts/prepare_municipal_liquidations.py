"""Build the canonical CONPREL cut offline from the official ZIPs and Jackcess."""
import argparse
import hashlib
import json
from datetime import date
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
YEARS = ("2022", "2023", "2024")


def read_exercise(year, downloads, java, tools, codes, scratch):
    stem = f"Liquidaciones{year}"
    archive = downloads / f"{stem}.zip"
    with archive.open("rb") as source:
        digest = hashlib.file_digest(source, "sha256").hexdigest()
    database = scratch / f"{stem}.accdb"
    with ZipFile(archive) as source:
        if source.namelist() != [database.name]:
            raise ValueError(f"Unexpected archive members in {archive.name}")
        with source.open(database.name) as compressed, database.open("wb") as target:
            shutil.copyfileobj(compressed, target)

    result = subprocess.run(
        [java, "-Xmx768m", "-cp", str(tools / "*"),
         str(ROOT / "scripts/ReadMunicipalLiquidations.java"), str(database)],
        capture_output=True, check=True, text=True, encoding="utf-8",
    )
    municipalities = {}
    for line in result.stdout.splitlines():
        code, income, expense = line.split("\t")
        if code not in codes or code in municipalities:
            raise ValueError(f"Unexpected municipality {code} in {archive.name}")
        municipalities[code] = [int(value) if value else None for value in (income, expense)]
    if not municipalities:
        raise ValueError(f"No municipalities found in {archive.name}")
    return {"archivo": archive.name, "sha256": digest, "municipios": municipalities}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("downloads", type=Path)
    parser.add_argument("tools", type=Path, help="Directory holding the Jackcess and Apache Commons JARs")
    parser.add_argument("--java", default="java")
    parser.add_argument("--checked", required=True, type=date.fromisoformat)
    args = parser.parse_args()
    catalog = json.loads((ROOT / "config/entities/castellon.json").read_text(encoding="utf-8"))
    codes = {entry["code"] for entry in catalog["municipalities"]}
    with TemporaryDirectory(prefix="infocs-conprel-", dir=args.tools) as directory:
        years = {
            year: read_exercise(year, args.downloads, args.java, args.tools.resolve(), codes, Path(directory))
            for year in YEARS
        }
    cut = {"version": 1, "consultado": args.checked.isoformat(), "ejercicios": years}
    output = ROOT / "site/src/data/liquidaciones-municipales.json"
    output.write_text(json.dumps(cut, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()

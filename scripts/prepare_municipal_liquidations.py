"""Build the canonical CONPREL cut offline from the official ZIPs and Jackcess."""
import argparse
import hashlib
import json
import re
from datetime import date
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
YEARS = ("2022", "2023", "2024")


def read_exercise(year, downloads, java, tools, codes, scratch, functional):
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
        [java, "-Dstdout.encoding=UTF-8", "-Dstderr.encoding=UTF-8", "-Xmx768m", "-cp", str(tools / "*"),
         str(ROOT / "scripts/ReadMunicipalLiquidations.java"), str(database),
         *(["--functional"] if functional else [])],
        capture_output=True, check=True, text=True, encoding="utf-8",
    )
    if functional:
        return read_functional(result.stdout, codes, archive.name, digest)
    municipalities = {}
    for line in result.stdout.splitlines():
        code, income, expense = line.split("\t")
        if code not in codes or code in municipalities:
            raise ValueError(f"Unexpected municipality {code} in {archive.name}")
        municipalities[code] = [int(value) if value else None for value in (income, expense)]
    if not municipalities:
        raise ValueError(f"No municipalities found in {archive.name}")
    return {"archivo": archive.name, "sha256": digest, "municipios": municipalities}


def read_functional(tsv, codes, archive, digest):
    labels = {}
    municipalities = {}
    for line in tsv.splitlines():
        kind, *fields = line.split("\t")
        if kind == "C":
            program, label = fields
            if program in labels or not label:
                raise ValueError(f"Unexpected program {program} in {archive}")
            labels[program] = label
        elif kind == "M":
            ine, program, cents = fields
            if ine not in codes or program not in labels:
                raise ValueError(f"Unknown entity or program in {archive}: {ine}/{program}")
            breakdown = municipalities.setdefault(ine, {})
            if program in breakdown:
                raise ValueError(f"Duplicate value in {archive}: {ine}/{program}")
            breakdown[program] = int(cents)
        else:
            raise ValueError(f"Unexpected record in {archive}: {kind}")
    if not municipalities:
        raise ValueError(f"No functional breakdowns in {archive}")
    return {"archivo": archive, "sha256": digest, "categorias": labels, "municipios": municipalities}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("downloads", type=Path)
    parser.add_argument("tools", type=Path, help="Directory holding the Jackcess and Apache Commons JARs")
    parser.add_argument("--java", default="java")
    parser.add_argument("--checked", required=True, type=date.fromisoformat)
    parser.add_argument("--functional", action="store_true", help="Extract official program classifications from the same ZIPs")
    args = parser.parse_args()
    catalog = json.loads((ROOT / "config/entities/castellon.json").read_text(encoding="utf-8"))
    codes = {entry["code"] for entry in catalog["municipalities"]}
    with TemporaryDirectory(prefix="infocs-conprel-", dir=args.tools) as directory:
        years = {
            year: read_exercise(year, args.downloads, args.java, args.tools.resolve(), codes, Path(directory), args.functional)
            for year in YEARS
        }
    cut = {"version": 1, "consultado": args.checked.isoformat(), "ejercicios": years}
    output = ROOT / "site/src/data/liquidaciones-municipales.json"
    if args.functional:
        previous = json.loads(output.read_text(encoding="utf-8"))
        for year in YEARS:
            if years[year]["sha256"] != previous["ejercicios"][year]["sha256"]:
                raise ValueError(f"Source digest differs from the published expenditure total for {year}")
        output = output.with_name("gasto-funcional-municipal.json")
        # Keep each municipality on one line to make this larger cut practical to review.
        formatted = json.dumps(cut, indent=2, ensure_ascii=False)
        formatted = re.sub(r'(        "\d{5}": )\{([^{}]*)\}', lambda match:
            match[1] + json.dumps(json.loads("{" + match[2] + "}"), separators=(",", ":")), formatted)
    else:
        formatted = json.dumps(cut, indent=2, ensure_ascii=False)
    output.write_text(formatted + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()

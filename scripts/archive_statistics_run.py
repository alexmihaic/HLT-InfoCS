"""Verify and archive the original CSVs from a successful AUTO-01 run."""

import argparse
from pathlib import Path
import re
from shutil import copyfile
from tempfile import TemporaryDirectory

from infocs.observatorio.contrato import SEPE_FILE, hash_file, read_json
from infocs.observatorio.corte import INE_INPUTS, RECEIPTS, distribution, validate_receipt, verify_body

ARCHIVE = Path(__file__).resolve().parents[1] / "archive/incoming/auto-01"


def archive_run(downloads, archive, run_id):
    report = read_json(downloads / "ejecucion.json")
    receipts = read_json(downloads / RECEIPTS)
    sepe = {name for name in receipts if re.fullmatch(SEPE_FILE, name)}
    sepe_only = report.get("alcance_originales") == "sepe"
    expected = sepe if sepe_only else INE_INPUTS.keys() | sepe
    if (report["estado"] not in {"sin_cambios", "candidato"} or not sepe
            or receipts.keys() != expected or receipts.keys() != report["originales"].keys()):
        raise ValueError("Inventario de originales del runner incompleto o ejecución fallida")

    destination = archive / run_id
    archive.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix=".archivo-", dir=archive) as temp:
        staging = Path(temp) / "verificado"
        staging.mkdir()
        for name, receipt in receipts.items():
            validate_receipt(name, receipt, distribution(name))
            if receipt != {k: v for k, v in report["originales"][name].items() if k != "estado"}:
                raise ValueError(f"{name}: el recibo difiere del informe del runner")
            verify_body(downloads / name, receipt)
            copyfile(downloads / name, staging / name)
            verify_body(staging / name, receipt)
        for name in (RECEIPTS, "ejecucion.json", "FUENTES.md"):
            copyfile(downloads / name, staging / name)
        candidate = downloads / "observatorio.json"
        if candidate.exists():
            target = staging / candidate.name
            copyfile(candidate, target)
            if hash_file(target) != report.get("sha256_candidato"):
                raise ValueError("La proyección candidata difiere del informe del runner")
        staging.rename(destination)
    return destination


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("downloads", type=Path)
    parser.add_argument("run_id")
    parser.add_argument("--archive", type=Path, default=ARCHIVE)
    args = parser.parse_args()
    if not re.fullmatch(r"[1-9][0-9]*(?:-[1-9][0-9]*)?", args.run_id):
        parser.error("Indica el ID de la ejecución, con un sufijo -intento si procede")
    try:
        destination = archive_run(args.downloads, args.archive, args.run_id)
    except (OSError, ValueError, KeyError, TypeError) as error:
        parser.exit(2, f"{error}\n")
    print(destination)


if __name__ == "__main__":
    main()

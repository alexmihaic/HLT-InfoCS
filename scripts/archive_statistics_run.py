"""Verify and archive the original CSVs from a successful AUTO-01 run."""

import argparse
from pathlib import Path
import re
from shutil import copyfile
from tempfile import TemporaryDirectory

from infocs.observatorio.contrato import SEPE_FILE, hash_file, read_json
from infocs.observatorio.corte import INE_INPUTS, RECEIPTS, distribution, validate_receipt, verify_body

ARCHIVE = Path(__file__).resolve().parents[1] / "archive/incoming/auto-01"


def verify_originals(downloads, report=None):
    receipts = read_json(downloads / RECEIPTS)
    if not isinstance(receipts, dict):
        raise ValueError("El manifiesto de originales debe ser un objeto")
    sepe = {name for name in receipts if re.fullmatch(SEPE_FILE, name)}
    all_inputs = INE_INPUTS.keys() | sepe
    valid = (sepe, all_inputs)
    if report is not None:
        expected = sepe if report.get("alcance_originales") == "sepe" else all_inputs
        valid = (expected,)
    if not sepe or receipts.keys() not in valid:
        raise ValueError("Inventario de originales incompleto")
    if report is not None:
        original_entries = report["originales"]
        if not isinstance(original_entries, dict) or receipts.keys() != original_entries.keys():
            raise ValueError("El inventario difiere del informe del runner")

    for name, receipt in receipts.items():
        validate_receipt(name, receipt, distribution(name))
        if report is not None:
            entry = original_entries[name]
            if not isinstance(entry, dict):
                raise ValueError(f"{name}: el recibo del runner debe ser un objeto")
            reported = {k: v for k, v in entry.items() if k != "estado"}
            if receipt != reported:
                raise ValueError(f"{name}: el recibo difiere del informe del runner")
        verify_body(downloads / name, receipt)
    if not (downloads / "FUENTES.md").is_file():
        raise ValueError("Falta la atribución de los originales")
    return [*receipts, RECEIPTS, "FUENTES.md"]


def verify_run(downloads, *, require_candidate=True):
    report = read_json(downloads / "ejecucion.json")
    if not isinstance(report, dict) or report.get("estado") not in {"sin_cambios", "candidato"}:
        raise ValueError("El diagnóstico registra una ejecución fallida")
    files = [*verify_originals(downloads, report), "ejecucion.json"]
    candidate = downloads / "observatorio.json"
    if candidate.exists():
        if report["estado"] != "candidato" or hash_file(candidate) != report.get("sha256_candidato"):
            raise ValueError("La proyección candidata difiere del informe del runner")
        files.append(candidate.name)
    elif require_candidate and report["estado"] == "candidato":
        raise ValueError("Falta la proyección candidata del informe del runner")
    return files


def archive_run(downloads, archive, run_id, *, require_candidate=False):
    files = verify_run(downloads, require_candidate=require_candidate)
    destination = archive / run_id
    archive.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix=".archivo-", dir=archive) as temp:
        staging = Path(temp) / "verificado"
        staging.mkdir()
        for name in files:
            copyfile(downloads / name, staging / name)
        verify_run(staging, require_candidate=require_candidate)
        if destination.exists():
            raise FileExistsError(f"Ya existe el archivo {destination}")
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

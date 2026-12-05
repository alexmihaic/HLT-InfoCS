"""Genera un corte territorial desde originales conservados o prepara su descarga manual."""

import argparse
import json
from pathlib import Path
import re
from tempfile import NamedTemporaryFile

from .contrato import SERIES, YEAR, canonical, municipality_catalog
from .corte import fetch_originals
from .publicacion import PointerDurabilityError, publish


def expected_periods(parser, expressions):
    result = {}
    for expression in expressions:
        series, separator, period = expression.partition("=")
        if not separator or series not in SERIES or not re.fullmatch(SERIES[series].pattern, period) or series in result:
            parser.error(f"Expectativa de periodo inválida o repetida: {expression}")
        result[series] = period
    return result


def save_diagnostic(output, explicit, error):
    status = {"estado": "fallo", "error": str(error)}
    pending = isinstance(error, PointerDurabilityError)
    if pending:
        status.update(estado="durabilidad_pendiente", generacion=error.generation)
    raw = canonical(status) + b"\n"
    try:
        if explicit:
            with explicit.open("xb") as stream:
                stream.write(raw)
            status["diagnostico"] = str(explicit)
        else:
            directory = output / "fallos"
            directory.mkdir(parents=True, exist_ok=True)
            with NamedTemporaryFile(prefix="fallo-", suffix=".json", dir=directory, delete=False) as stream:
                stream.write(raw)
                status["diagnostico"] = stream.name
    except OSError as write_error:
        status["error_diagnostico"] = str(write_error)
    print(json.dumps(status, ensure_ascii=False))
    return 3 if pending else 2


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    build = commands.add_parser("generar", help="Validar originales y actualizar el corte local")
    build.add_argument("--originales", type=Path, required=True)
    build.add_argument("--salida", type=Path, required=True)
    build.add_argument("--catalogo-ine", type=Path)
    build.add_argument("--diagnostico", type=Path, help="Fichero local de diagnóstico para esta ejecución")
    build.add_argument("--esperar", action="append", default=[], metavar="SERIE=PERIODO",
                       help="Periodo mínimo acreditado en el origen. Repetir para cada serie conocida.")
    fetch = commands.add_parser("descargar", help="Obtener originales oficiales una vez, sin programar recogidas")
    fetch.add_argument("--originales", type=Path, required=True, help="Carpeta nueva de originales")
    fetch.add_argument("--sepe-anio", action="append", required=True)
    args = parser.parse_args()
    if args.command == "descargar":
        if any(not re.fullmatch(YEAR, year) for year in args.sepe_anio):
            parser.error("Indicar un año de distribución SEPE válido")
        try:
            receipts = fetch_originals(args.originales, args.sepe_anio)
            failures = {name: receipt["error"] for name, receipt in receipts.items() if "error" in receipt}
        except OSError as error:
            failures = {"originales": str(error)}
        print(json.dumps({"errores": failures}, ensure_ascii=False))
        return 2 if failures else 0

    expected = expected_periods(parser, args.esperar)
    if args.diagnostico and args.diagnostico.exists():
        parser.error("El fichero de diagnóstico debe ser nuevo")
    try:
        codes, catalog = municipality_catalog(args.catalogo_ine) if args.catalogo_ine else municipality_catalog()
        generation, manifest = publish(args.originales, args.salida, codes, catalog, expected)
    except (OSError, ValueError, KeyError, TypeError) as error:
        return save_diagnostic(args.salida, args.diagnostico, error)
    print(json.dumps({"estado": "válido", "generacion": generation, "corte": manifest["cut_rows"],
                      "historico": manifest["history_rows"], "periodos": manifest["cut_periods"]}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

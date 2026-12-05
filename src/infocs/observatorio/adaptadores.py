"""Lectores de R&D 02 para las distribuciones oficiales y el contraste opcional."""

from collections import Counter
import csv
import re

from .contrato import ABSENT, MONTH, RENTA, SERIES, SUPPRESSED, YEAR


def require_header(reader, fields, path, *, exact=True):
    names = [name.strip() for name in next(reader, [])]
    if len(names) != len(set(names)) or (names != fields if exact else not set(fields) <= set(names)):
        raise ValueError(f"{path.name}: cabecera inesperada {names}")
    return names


def shaped(reader, width):
    for row in reader:
        if len(row) != width:
            raise ValueError(f"Ancho de fila inesperado en línea {reader.line_num}: {len(row)}")
        yield row


def normalized(raw, style):
    token = raw.strip()
    if token == "<5" and style == "sepe":
        return None, SUPPRESSED, raw
    if token in {"", ".", "..", "..."}:
        return None, ABSENT, raw
    pattern = r"(?:[0-9]+|[0-9]{1,3}(?:\.[0-9]{3})+)" if style == "ine" else r"[0-9]+"
    if not re.fullmatch(pattern, token):
        raise ValueError(f"Valor incompatible con la unidad y formato: {token!r} ({style})")
    return int(token.replace(".", "")), "valor", raw


def add(rows, code, period, raw, style, pattern, line):
    if not re.fullmatch(pattern, period):
        raise ValueError(f"Periodo inválido {period!r} en línea {line}")
    key = code, period
    if key in rows:
        raise ValueError(f"Clave duplicada {key} en línea {line}")
    rows[key] = (*normalized(raw, style), line)


def ine_municipality(label):
    match = re.match(r"^(12[0-9]{3})\s+\S", label)
    return match[1] if match else None


def parse_population(path, codes):
    result, historical, excluded_periods = {}, Counter(), set()
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.reader(stream, delimiter=";", strict=True)
        fields = require_header(reader, ["Municipios", "Sexo", "Periodo", "Total"], path)
        for label, sex, period, raw in shaped(reader, len(fields)):
            if not (code := ine_municipality(label)):
                continue
            if code not in codes:
                # The vintage registry has no authority over historical municipalities.
                # This known legacy code is kept as an exclusion with nonempty-year evidence.
                if code != "12066":
                    raise ValueError(f"Código INE histórico o desconocido sin revisar: {code}")
                historical[(label, "filas_con_dato" if raw.strip() else "filas_vacias")] += 1
                if raw.strip():
                    excluded_periods.add(period)
                continue
            if sex not in {"Total", "Hombres", "Mujeres"}:
                raise ValueError(f"Dimensión Sexo no documentada: {sex!r}")
            if sex == "Total":
                add(result, code, period, raw, "ine", YEAR, reader.line_num)
    return result, {"header": fields, "selector": {"Sexo": "Total"},
                    "excluded_periods_with_data": sorted(excluded_periods),
                    "excluded": [[label, kind, n] for (label, kind), n in sorted(historical.items())]}


def parse_atlas(path, codes, demographic=False):
    dimension = "Indicadores demográficos" if demographic else "Indicadores de renta media y mediana"
    selector = {"Población": "universo-adrh"} if demographic else RENTA
    result = {indicator: {} for indicator in selector.values()}
    skipped = 0
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.reader(stream, delimiter=";", strict=True)
        fields = require_header(reader, ["Municipios", "Distritos", "Secciones", dimension, "Periodo", "Total"], path)
        for label, district, section, metric, period, raw in shaped(reader, len(fields)):
            if district or section:
                skipped += 1
                continue
            code = ine_municipality(label)
            if code not in codes:
                raise ValueError(f"Código Atlas no reconocido: {label!r}")
            if metric in selector:
                add(result[selector[metric]], code, period, raw, "ine", YEAR, reader.line_num)
    return result, {"header": fields, "selector": list(selector), "infra_municipal_rows_excluded": skipped}


def parse_sepe(path, codes, year):
    result = {}
    with path.open(encoding="cp1252", newline="") as stream:
        reader = csv.reader(stream, delimiter=";", strict=True)
        if not any("PARO REGISTRADO POR MUNICIPIOS" in cell for cell in next(reader, [])):
            raise ValueError("Título inesperado para la distribución SEPE")
        required = ["Código mes", "Codigo Provincia", "Codigo Municipio", "total Paro Registrado"]
        fields = require_header(reader, required, path, exact=False)
        month, province, location, count = [fields.index(name) for name in required]
        for row in shaped(reader, len(fields)):
            cod = row[location].strip()
            prov = row[province].strip()
            if prov != "12" and not cod.startswith("12"):
                continue
            if prov != "12" or cod not in codes:
                raise ValueError(f"Identidad territorial SEPE no reconocida: {prov}/{cod}, línea {reader.line_num}")
            period = row[month].strip()
            if not re.fullmatch(rf"{year}(?:0[1-9]|1[0-2])", period):
                raise ValueError(f"Periodo fuera de la distribución {year}: {period}")
            add(result, cod, period[:4] + "-" + period[4:], row[count], "sepe", MONTH, reader.line_num)
    return result, {"header": fields, "selector": "total Paro Registrado", "encoding": "cp1252"}


def parse_reference(path, codes, series):
    result = {}
    definition = SERIES[series]
    unit, pattern, title = definition.unit, definition.pattern, definition.reference_title
    published_unit = "personas" if unit == "personas" else "€"
    with path.open(encoding="utf-8-sig", newline="") as stream:
        preamble = stream.readline().strip()
        match = re.fullmatch(r"# (.+?)\. Unidad: (.+?)\. Fuente: (.+)", preamble)
        if not match or (match[1], match[2]) != (title, published_unit):
            raise ValueError(f"Dimensión o unidad no compatible en {path.name}")
        if series == "poblacion" and "tabla 29005" not in match[3]:
            raise ValueError("El contraste municipal no declara el padrón 29005")
        reader = csv.reader(stream, strict=True)
        fields = require_header(reader, ["codigo", "territorio", "periodo", "valor"], path)
        for code, _, period, raw in shaped(reader, len(fields)):
            if not code.startswith("12"):
                continue
            if code not in codes:
                raise ValueError(f"Código del referente no reconocido: {code}")
            add(result, code, period, raw, "reference", pattern, reader.line_num + 1)
    return result, {"header": fields, "preamble": preamble, "unit": published_unit}

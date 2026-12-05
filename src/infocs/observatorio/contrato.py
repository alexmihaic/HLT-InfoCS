"""Identidad, estados y procedencia del contrato estadístico de M17."""

from dataclasses import dataclass
from datetime import date
from hashlib import file_digest, sha256
import json
from pathlib import Path
import re

from infocs.reference.dipcas_catalog import DEFAULT_REGISTRY_PATH, load_registry_municipalities

VERSION = "1.0.0"
YEAR = r"[12][0-9]{3}"
MONTH = YEAR + r"-(?:0[1-9]|1[0-2])"
INE = "https://www.ine.es/jaxiT3/files/t/csv_bdsc/"
JAXI = "https://www.ine.es/jaxiT3/Tabla.htm?t="
CVE = "https://comovaespana.es/datos/"
SEPE = ("https://sede.sepe.gob.es/es/portaltrabaja/resources/sede/datos_abiertos/datos/")
SEPE_CATALOG = "https://datos.gob.es/es/catalogo/ea0041513-paro-registrado-por-municipio"
SEPE_FILE = rf"Paro_por_municipios_({YEAR})_csv\.csv"
ADRH_METHOD = "https://www.ine.es/metodologia/metodologia_adrh.pdf"
ADRH_VERIFIED_THROUGH = "2024"

DIRECT = "directo"
ASSIGNED = "asignado"
ABSENT = "ausente_celda"
NO_ROW = "sin_fila"
PENDING = "pendiente_fuente"
NO_PERIOD = "periodo_no_publicado_en_archivo"
SUPPRESSED = "suprimido"
UNKNOWN_METHOD = "naturaleza_pendiente"
REFERENCE = "publicado_referente"
UNOBSERVED = {PENDING, NO_PERIOD}
HAS_VALUE = {DIRECT, ASSIGNED, UNKNOWN_METHOD, REFERENCE}

RENTA = {"Renta neta media por persona": "renta-media", "Renta neta media por hogar": "renta-hogar"}


@dataclass(frozen=True)
class Series:
    unit: str
    pattern: str
    publisher: str
    operation: str
    selector: str
    reference_title: str
    cut_period_count: int = 1


SERIES = {
    "poblacion": Series("personas", YEAR, "INE", "29005", "Sexo: Total",
                        "Población residente", cut_period_count=2),
    "renta-media": Series("EUR/persona/año", YEAR, "INE", "30962", "Renta neta media por persona",
                          "Renta media por persona"),
    "renta-hogar": Series("EUR/hogar/año", YEAR, "INE", "30962", "Renta neta media por hogar",
                          "Renta media por hogar"),
    "paro-registrado": Series("personas", MONTH, "SEPE", "Paro_por_municipios",
                              "total Paro Registrado", "Paro registrado"),
}


def canonical(data):
    return json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("utf-8")


def digest(data):
    return sha256(canonical(data)).hexdigest()


def hash_file(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def read_json(path):
    def unique(items):
        result = dict(items)
        if len(result) != len(items):
            raise ValueError(f"{path.name}: clave JSON duplicada")
        return result

    return json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=unique)


def municipality_catalog(path: Path = DEFAULT_REGISTRY_PATH):
    codes = load_registry_municipalities(path)
    data = read_json(path)
    source = data["source"]
    if (data["schema_version"] != "1.0.0" or data["province"]["code"] != "12"
            or len(codes) != source["expected_municipality_count"]
            or len(codes) != 135 or any(not re.fullmatch(r"12[0-9]{3}", code) for code in codes)):
        raise ValueError("El catálogo oficial de Castellón debe contener 135 códigos INE únicos")
    return codes, {
        "province": "12", "reference_date": source["reference_date"],
        "url": source["canonical_source"]["url"], "sha256": hash_file(path), "count": len(codes),
    }


def key(row):
    return row["series_id"], row["geo_code"], row["period"]


def period_bounds(series, period):
    if not re.fullmatch(SERIES[series].pattern, period):
        raise ValueError(f"Periodo incompatible con {series}: {period}")
    year = int(period[:4])
    if series == "poblacion":
        return {"frequency": "annual", "reference_date": date(year, 1, 1).isoformat()}
    if series in RENTA.values():
        return {"frequency": "annual", "price_basis": "nominal"}
    return {"frequency": "monthly"}


def income_method(period):
    if period > ADRH_VERIFIED_THROUGH:
        return None
    if period < "2020":
        return "umbral_publicacion"
    return "promedio_provincial" if period < "2022" else "promedio_comarca_agraria"


def evidence(row, periods, period, capture_id, receipt, *, series=None, auxiliary=None):
    if capture_id is None:
        state = PENDING
    elif period not in periods:
        state = NO_PERIOD
    elif row is None:
        state = NO_ROW
    else:
        _, state, _, _ = row
        if state == "valor":
            if series is None:
                state = REFERENCE
            elif series not in RENTA.values():
                state = DIRECT
            elif not income_method(period) or auxiliary is None or auxiliary[0] is None:
                state = UNKNOWN_METHOD
            elif auxiliary[0] < 100:
                # The pre-2020 methodology has a publication threshold and no assignment.
                state = UNKNOWN_METHOD if period < "2020" else ASSIGNED
            else:
                state = DIRECT

    value, _, token, line = row or (None, None, None, None)
    if (state in HAS_VALUE) != (type(value) is int and value >= 0):
        raise ValueError(f"Valor incompatible con disponibilidad {state}")
    return {
        "value": value, "availability": state,
        "verification": "pendiente" if state == PENDING else "fichero_verificado",
        "raw_token": token, "line": line, "capture_id": capture_id,
        "payload_sha256": receipt["sha256"] if receipt else None,
    }


def comparison(left, right):
    states = {left["availability"], right["availability"]}
    if PENDING in states:
        return "pendiente"
    if NO_PERIOD in states:
        return "sin_periodo_comun"
    if left["value"] is not None and right["value"] is not None:
        return "igual" if left["value"] == right["value"] else "discrepancia"
    if left["availability"] == SUPPRESSED:
        return "supresion_oficial_respetada" if right["value"] is None else "supresion_no_respetada"
    if left["value"] is None and right["value"] is None:
        return "sin_valor_en_ambos"
    return "solo_primaria" if left["value"] is not None else "solo_referente"


def observation(series, code, period, primary, reference, auxiliary):
    semantic = {
        "series_id": series, "geo_code": code, "period": period, "unit": SERIES[series].unit,
        "value": primary["value"], "availability": primary["availability"],
    }
    contrast = comparison(primary, reference)
    if contrast == "supresion_no_respetada":
        reference = {**reference, "value": None, "raw_token": None, "availability": "contraste_restringido"}
    population, demographic_id = auxiliary
    return {
        **semantic, "content_sha256": digest(semantic), "period_definition": period_bounds(series, period),
        "primary": primary, "reference": reference, "comparison": contrast,
        "adrh_population": population[0] if population and primary["availability"] != NO_ROW else None,
        "adrh_population_line": population[3] if population else None,
        "adrh_population_capture_id": demographic_id,
        "adrh_method": income_method(period) if series in RENTA.values() else None,
    }


def revision_evidence(item, captures):
    primary = item["primary"]
    auxiliary_id = item["adrh_population_capture_id"]
    auxiliary = captures.get(auxiliary_id, {})
    return {
        "capture_id": primary["capture_id"], "payload_sha256": primary["payload_sha256"], "line": primary["line"],
        "adrh_population_capture_id": auxiliary_id, "adrh_population_sha256": auxiliary.get("sha256"),
        "adrh_population_line": item["adrh_population_line"],
    }


def revisions(rows, previous, captures):
    changed, withdrawals = [], []
    for row in rows:
        identity = key(row)
        old = previous.get(identity)
        if (old is None or {old["availability"], row["availability"]} & UNOBSERVED
                or old["content_sha256"] == row["content_sha256"]):
            continue
        before, after = revision_evidence(old, captures), revision_evidence(row, captures)
        hashes = ("payload_sha256", "adrh_population_sha256")
        if all(before[field] == after[field] for field in hashes):
            raise ValueError(f"Cambio semántico sin evidencia de una nueva captura: {identity}")

        change = {
            "key": list(identity), "before": old["content_sha256"], "after": row["content_sha256"],
            "before_state": old["availability"], "after_state": row["availability"],
            "before_evidence": before, "after_evidence": after,
        }
        if old["value"] is not None and row["value"] is None:
            withdrawals.append(change)
        else:
            change.update(before_value=old["value"], after_value=row["value"])
            changed.append(change)
    return {
        "comparison": "comparacion_de_cortes_primarios" if previous else "sin_corte_anterior",
        "changed": changed, "withdrawals_to_review": withdrawals,
        "captures": {capture_id: captures[capture_id]
                     for change in changed + withdrawals
                     for proof in (change["before_evidence"], change["after_evidence"])
                     for capture_id in (proof["capture_id"], proof["adrh_population_capture_id"]) if capture_id},
    }

"""Actualizaciones anuales de la proyección M17 desde las tablas completas del INE."""
from collections import Counter
from copy import deepcopy
from dataclasses import dataclass

from infocs.observatorio.contrato import (
    RENTA, SERIES, VERSION, digest, income_method, municipality_catalog, read_json,
)
from infocs.observatorio.corte import (
    INE_INPUTS, RECEIPTS, Source, parse_original, validate_atlas, validate_population,
    validate_receipt, verify_body,
)

# Huellas de la proyección inicial de R&D 02 (20da542). Independientes de la edición vigente.
RND02 = {
    "29005.csv": "82ec11d6a428cd6605e57f4e3580e5b2940edce6a2317d11fd1f78538382dd3a",
    "30962.csv": "0e53b7166e243011639330af437f9e94abaa79dbea70fe0d5481ab9467c881bc",
    "30970.csv": "aaf192a796825df7f49de5dd0cc2f5c3485130c9ca3f8394dd2da25477679f8c",
}


class PreservedIne:
    """Relee recibos y cuerpos de AUTO-02 sin iniciar una consulta de red."""

    def __init__(self, directory):
        self.directory = directory
        self.receipts = read_json(directory / RECEIPTS)

    def fetch(self, name, url, timeout):
        return self.directory / name


@dataclass(frozen=True)
class IneSource:
    files: tuple[str, ...]
    days: int = 30

    def acquire(self, acquisition, codes, originals):
        primary = {}
        for name in self.files:
            definition = INE_INPUTS[name]
            path = acquisition.fetch(name, definition.url, 180)
            receipt = acquisition.receipts[name]
            validate_receipt(name, receipt, definition)
            verify_body(path, receipt)
            originals[name] = {"url": definition.url, "sha256": receipt["sha256"],
                               "sha256_rnd02": RND02[name],
                               "coincide_rnd02": receipt["sha256"] == RND02[name]}
            parsed, schema = parse_original(name, path, codes, definition)
            verify_body(path, receipt)
            proof = {field: receipt.get(field) for field in (
                "file", "url", "sha256", "checked_at", "published_at", "file_mtime_utc")}
            proof.update(operation=definition.operation, documentation=definition.documentation)
            capture_id = digest(proof)
            proof.update(schema=schema, edition=receipt.get("edition"))
            for indicator, rows in parsed.items():
                counts = Counter(period for _, period in rows)
                if not counts or any(n != len(codes) for n in counts.values()):
                    raise ValueError(f"Cobertura municipal incompleta en {indicator}")
                primary[indicator] = Source(rows, set(counts), capture_id, proof)
        return primary


def append_capture(snapshot, source):
    proof = dict(source.receipt)
    proof.pop("schema")
    proof.pop("edition")
    snapshot["sources"].append({**proof, "capture_id": source.capture_id})
    return len(snapshot["sources"]) - 1


def semantic(row):
    return [row[1], row[2], row[6], row[7]]


def project_ine(base, primary, today):
    codes, territory = municipality_catalog()
    if (base["contract_version"] != VERSION or base["territory"] != territory
            or set(base["municipalities"]) != set(codes)):
        raise ValueError("Catálogo o versión de M17 incompatible")
    candidate = deepcopy(base)
    demographic = primary.get("universo-adrh")
    if demographic:
        validate_atlas(primary)
        indicators = tuple(RENTA.values())
        auxiliary_index = append_capture(candidate, demographic)
    else:
        indicators = ("poblacion",)
        auxiliary_index = None
    source = primary[indicators[0]]
    source_index = append_capture(candidate, source)
    periods = sorted(source.periods)
    if int(periods[-1]) > today.year or any(int(b) != int(a) + 1 for a, b in zip(periods, periods[1:])):
        raise ValueError("Años futuros o discontinuos en la distribución INE")
    changes = {"periodos_validados": periods, "municipios": len(codes), "revisiones": [],
               "cobertura": {}, "periodos_nuevos": [], "periodos_historicos_incorporados": []}
    if demographic:
        changes["cobertura"]["universo-adrh"] = dict(Counter(
            state for _, state, _, _ in demographic.rows.values()))
    for indicator in indicators:
        spec = SERIES[indicator]
        if (base["series"][indicator]["unit"] != spec.unit
                or base["series"][indicator]["operation"] != spec.operation):
            raise ValueError(f"Contrato incompatible para {indicator}")
        cut = periods[-spec.cut_period_count:]
        last = base["cut_periods"][indicator][-1]
        if len(cut) != spec.cut_period_count or last not in periods:
            raise ValueError(f"Falta el corte vigente de {indicator}")
        candidate["cut_periods"][indicator] = cut
        if not demographic:
            validate_population(primary, candidate["cut_periods"])
        counts = Counter()
        for code in sorted(codes):
            rows = base["municipalities"][code][indicator]
            history = {row[0]: row for row in rows}
            if len(history) != len(rows) or last not in history:
                raise ValueError(f"Histórico inválido en {indicator}/{code}")
            if any(period >= periods[0] and period not in source.periods for period in history):
                raise ValueError(f"Pérdida de periodos de {indicator}")
            for period in periods:
                aux = demographic.rows[code, period] if demographic else None
                item = primary[indicator].prove(code, period, series=indicator, auxiliary=aux)
                row = [period, item["value"], item["availability"], item["raw_token"],
                       source_index, item["line"], income_method(period) if demographic else None,
                       aux[0] if aux else None, auxiliary_index, aux[3] if aux else None]
                counts[row[2]] += 1
                old = history.get(period)
                if old is None:
                    bucket = "periodos_nuevos" if period > last else "periodos_historicos_incorporados"
                    if period not in changes[bucket]:
                        changes[bucket].append(period)
                elif semantic(old) != semantic(row):
                    indexes = (4, 8) if demographic else (4,)
                    before = [base["sources"][old[i]]["sha256"] if old[i] is not None else None for i in indexes]
                    after = [candidate["sources"][row[i]]["sha256"] for i in indexes]
                    if before == after:
                        raise ValueError(f"Cambio sin nuevo original en {indicator}/{code}/{period}")
                    changes["revisiones"].append({
                        "serie": indicator, "ine": code, "periodo": period,
                        "antes": semantic(old), "despues": semantic(row),
                        "sha256_anteriores": before, "sha256_nuevos": after,
                        "retirada": old[1] is not None and row[1] is None,
                    })
                history[period] = row
            candidate["municipalities"][code][indicator] = [history[p] for p in sorted(history)]
        changes["cobertura"][indicator] = dict(counts)
    changes["content_hash"] = digest({
        key: {code: [[r[0], *semantic(r)] for r in series[key]]
              for code, series in candidate["municipalities"].items()} for key in indicators})
    if not any(changes[field] for field in ("revisiones", "periodos_nuevos", "periodos_historicos_incorporados")):
        return None, changes
    candidate["cut_id"] = digest([base["cut_id"], candidate["cut_periods"], changes["content_hash"]])
    candidate["generation"] = digest(candidate)
    return candidate, changes

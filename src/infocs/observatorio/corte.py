"""Originales, ediciones y construcción del corte territorial."""

from collections import Counter
import csv
from dataclasses import dataclass
from datetime import datetime, timezone
import logging
from pathlib import Path
import re
from urllib.request import HTTPRedirectHandler, Request, build_opener

from . import adaptadores
from .contrato import (
    CVE, INE, JAXI, RENTA, SEPE, SEPE_CATALOG, SEPE_FILE,
    SERIES, SUPPRESSED, UNOBSERVED, YEAR, canonical, digest, evidence, hash_file, key,
    observation, read_json,
)

RECEIPTS = "manifiesto_descargas.json"
MAX_BYTES = 65_000_000
LOGGER = logging.getLogger(__name__)


@dataclass(frozen=True)
class Distribution:
    url: str
    documentation: str
    role: str
    operation: str
    year: str | None = None


INE_INPUTS = {
    name: Distribution(INE + name, JAXI + name[:-4], role, name[:-4])
    for name, role in (("29005.csv", "official"), ("30962.csv", "official"), ("30970.csv", "methodology"))
}


def distribution(name):
    if name in INE_INPUTS:
        return INE_INPUTS[name]
    if match := re.fullmatch(SEPE_FILE, name):
        return Distribution(SEPE + name, SEPE_CATALOG, "official", "Paro_por_municipios", match[1])
    if name.endswith(".muni.csv") and name.removesuffix(".muni.csv") in SERIES:
        return Distribution(CVE + name, "https://github.com/MeluS/como-va-espana-mcp", "reference",
                            name.removesuffix(".muni.csv"))
    raise ValueError(f"Distribución ajena al contrato: {name}")


@dataclass
class Source:
    rows: dict
    periods: set
    capture_id: str | None
    receipt: dict | None

    def prove(self, code, period, **options):
        return evidence(self.rows.get((code, period)), self.periods, period, self.capture_id, self.receipt, **options)


EMPTY = Source({}, set(), None, None)


def parse_original(name, path, codes, definition):
    if name == "29005.csv":
        rows, schema = adaptadores.parse_population(path, codes)
        return {"poblacion": rows}, schema
    if name in {"30962.csv", "30970.csv"}:
        return adaptadores.parse_atlas(path, codes, demographic=name == "30970.csv")
    if definition.year:
        rows, schema = adaptadores.parse_sepe(path, codes, definition.year)
        return {"paro-registrado": rows}, schema
    rows, schema = adaptadores.parse_reference(path, codes, definition.operation)
    return {definition.operation: rows}, schema


def verify_body(path, receipt, *, max_bytes=MAX_BYTES):
    if not path.is_file() or path.is_symlink() or not 0 < path.stat().st_size <= max_bytes:
        raise ValueError("Original ausente o tamaño fuera de límite")
    if path.stat().st_size != receipt.get("bytes") or hash_file(path) != receipt.get("sha256"):
        raise ValueError("El cuerpo guardado difiere del manifiesto")


def validate_receipt(name, receipt, definition):
    if not isinstance(receipt, dict):
        raise ValueError("Recibo inválido")
    if receipt.get("error"):
        raise ValueError(receipt["error"])
    if (receipt.get("file") != name or receipt.get("url") != definition.url
            or receipt.get("final_url", definition.url) != definition.url
            or receipt.get("http_status") not in {None, 200}):
        raise ValueError("La procedencia registrada no coincide con la distribución")
    for field in ("file_mtime_utc", "checked_at", "published_at"):
        if (stamp := receipt.get(field)) is not None:
            timestamp = datetime.fromisoformat(stamp)
            if field != "published_at" and timestamp.utcoffset() is None:
                raise ValueError(f"{field} requiere zona horaria")
    if not (receipt.get("checked_at") or receipt.get("file_mtime_utc")):
        raise ValueError("El recibo no acredita fecha de consulta o de conservación")


def load_inputs(directory, codes):
    receipts = read_json(directory / RECEIPTS)
    if not isinstance(receipts, dict):
        raise ValueError("El manifiesto de originales debe ser un objeto")
    missing = INE_INPUTS.keys() - receipts.keys()
    if missing or not any(re.fullmatch(SEPE_FILE, name) for name in receipts):
        raise ValueError(f"Faltan distribuciones oficiales: {', '.join(sorted(missing)) or 'SEPE'}")

    primary, reference, sepe_capture, captures, failures = {}, {}, {}, {}, {}
    for name, receipt in sorted(receipts.items()):
        definition = distribution(name)
        try:
            validate_receipt(name, receipt, definition)
            path = directory / name
            verify_body(path, receipt)
            parsed, schema = parse_original(name, path, codes, definition)
            verify_body(path, receipt)
            entry = {
                **{field: receipt.get(field) for field in (
                    "bytes", "sha256", "transport", "etag", "last_modified", "http_status",
                    "file_mtime_utc", "checked_at", "published_at", "edition")},
                "file": name, "url": definition.url, "role": definition.role,
                "operation": definition.operation, "documentation": definition.documentation,
                "distribution_year": definition.year, "schema": schema,
            }
            capture_id = digest(entry)
            for series, rows in parsed.items():
                counts = Counter(period for _, period in rows)
                if not counts:
                    raise ValueError(f"No hay observaciones para {series}")
                if definition.role != "reference":
                    partial = sorted(p for p, count in counts.items() if count != len(codes))
                    if partial:
                        raise ValueError(f"Periodos oficiales incompletos para {series}: {partial}")
                source = Source(rows, set(counts), capture_id, entry)
                if definition.year:
                    if any(state not in {"valor", SUPPRESSED} for _, state, _, _ in rows.values()):
                        raise ValueError("Hay valores mensuales sin marca oficial SEPE")
                    for period in counts:
                        sepe_capture[period] = source
                    expected = {f"{definition.year}-{month:02d}" for month in range(1, int(max(counts)[-2:]) + 1)}
                    if expected != set(counts):
                        raise ValueError(f"Meses ausentes en la distribución SEPE: {sorted(expected - counts.keys())}")
                elif definition.role == "reference":
                    reference[series] = source
                else:
                    primary[series] = source
            captures[capture_id] = entry
        except (ValueError, OSError, TypeError, csv.Error) as error:
            if definition.role == "reference":
                LOGGER.warning("Contraste secundario %s descartado: %s", name, error)
            else:
                failures[name] = str(error)

    if failures:
        raise ValueError(" | ".join(f"{name}: {error}" for name, error in failures.items()))
    return primary, reference, sepe_capture, captures


def validate_atlas(primary):
    atlas = [primary[name] for name in (*RENTA.values(), "universo-adrh")]
    latest_atlas = {max(source.periods) for source in atlas}
    if len(latest_atlas) != 1 or any(source.periods != atlas[0].periods for source in atlas):
        raise ValueError("Las tablas de renta y universo ADRH no cubren la misma edición y periodos")
    editions = {source.receipt["edition"] for source in atlas}
    if editions != {None} and editions != latest_atlas:
        raise ValueError("La edición registrada para ambas tablas ADRH debe coincidir con el último año común")

    for series in (*RENTA.values(), "universo-adrh"):
        source = primary[series]
        latest = max(source.periods)
        if not any(value is not None for (_, period), (value, _, _, _) in source.rows.items() if period == latest):
            raise ValueError(f"{series}: el último periodo ADRH no contiene valores")


def validate_population(primary, cut):
    pop = primary["poblacion"]
    if int(cut["poblacion"][1]) - int(cut["poblacion"][0]) != 1:
        raise ValueError("Los dos años del corte de población deben ser consecutivos")
    if set(cut["poblacion"]) & set(pop.receipt["schema"]["excluded_periods_with_data"]):
        raise ValueError("El código histórico 12066 aparece con datos en el corte vigente")

    if any(state != "valor" for (_, period), (_, state, _, _) in pop.rows.items() if period in cut["poblacion"]):
        raise ValueError("Valores ausentes en el corte vigente de población")


def select_periods(primary, sepe, expected, previous):
    observed = {series: set(sepe) if series == "paro-registrado" else primary[series].periods for series in SERIES}
    validate_atlas(primary)
    cut = {series: sorted(periods)[-SERIES[series].cut_period_count:] for series, periods in observed.items()}
    for series, periods in cut.items():
        if len(periods) != SERIES[series].cut_period_count:
            raise ValueError(f"No hay suficientes periodos oficiales para {series}")
        floor = expected.get(series)
        earlier = previous.get(series, [])
        if (floor and floor > periods[-1]) or (earlier and periods[-1] < earlier[-1]):
            raise ValueError(f"{series}: la distribución no alcanza el último periodo requerido")
    validate_population(primary, cut)
    previous_months = previous.get("paro-registrado", [])
    if previous_months:
        check_sepe_continuity(previous_months[-1], cut["paro-registrado"][-1], sepe)
    return observed, cut


def check_sepe_continuity(last, current, sepe):
    start_year, start_month = map(int, last.split("-"))
    end_year, end_month = map(int, current.split("-"))
    for offset in range(start_year * 12 + start_month, end_year * 12 + end_month):
        year, month = divmod(offset, 12)
        period = f"{year:04d}-{month + 1:02d}"
        if period not in sepe:
            raise ValueError(f"Falta {period} en la actualización mensual de SEPE")


def assemble(codes, primary, reference, sepe, observed, previous):
    history = dict(previous)
    latest_sepe = sepe[max(sepe)]
    no_sepe_period = Source({}, set(), latest_sepe.capture_id, latest_sepe.receipt)
    demographic = primary["universo-adrh"]
    for series in SERIES:
        secondary = reference.get(series, EMPTY)
        for period in sorted(observed[series] | secondary.periods):
            official = sepe.get(period, no_sepe_period) if series == "paro-registrado" else primary[series]
            for code in sorted(codes):
                identity = series, code, period
                old = history.get(identity)
                left = official.prove(code, period, series=series, auxiliary=demographic.rows.get((code, period)))
                if old and left["availability"] in UNOBSERVED and old["availability"] not in UNOBSERVED:
                    continue
                right = secondary.prove(code, period)
                if old and right["availability"] in UNOBSERVED and old["reference"]["capture_id"]:
                    right = old["reference"]
                auxiliary = ((demographic.rows.get((code, period)), demographic.capture_id)
                             if series in RENTA.values() else (None, None))
                history[identity] = observation(series, code, period, left, right, auxiliary)
    return sorted(history.values(), key=key)


class ExactDistribution(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError(f"Redirección inesperada en {req.full_url}")


def fetch_originals(output: Path, years):
    """Descarga manual en una carpeta nueva. Un intento por original, con recibo incluso si falla."""
    names = (*INE_INPUTS, *(f"Paro_por_municipios_{year}_csv.csv" for year in sorted(set(years))))
    return fetch_distributions(output, names)


def fetch_distributions(output: Path, names):
    """Descarga un conjunto explícito de distribuciones del contrato M17."""
    output.mkdir()
    receipts = {}
    opener = build_opener(ExactDistribution())
    for name in names:
        source = distribution(name)
        receipt = {"file": name, "url": source.url, "transport": "HTTPS",
                   "checked_at": datetime.now(timezone.utc).isoformat()}
        receipts[name] = receipt
        try:
            request = Request(source.url, headers={"User-Agent": "InfoCS-Observatorio/1.0", "Accept-Encoding": "identity"})
            with opener.open(request, timeout=16) as response:
                receipt.update(http_status=response.status, final_url=response.url,
                               etag=response.headers.get("ETag"), last_modified=response.headers.get("Last-Modified"))
                validate_receipt(name, receipt, source)
                raw = response.read(MAX_BYTES + 1)
            if not 0 < len(raw) <= MAX_BYTES or raw.lstrip(b"\xef\xbb\xbf \t\r\n").startswith(b"<"):
                raise ValueError("Tamaño o tipo de cuerpo incompatible")
            path = output / name
            path.write_bytes(raw)
            receipt.update(bytes=len(raw), sha256=hash_file(path))
        except (ValueError, OSError) as error:
            receipt["error"] = str(error)
    (output / RECEIPTS).write_bytes(canonical(receipts) + b"\n")
    return receipts

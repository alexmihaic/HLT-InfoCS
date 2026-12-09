"""Exportación determinista local con un único puntero atómico de publicación."""

from collections import Counter
from contextlib import contextmanager
import csv
from dataclasses import asdict
import os
from pathlib import Path
import re
from shutil import copyfileobj
from tempfile import TemporaryDirectory, mkstemp

from .contrato import ADRH_METHOD, SERIES, VERSION, canonical, digest, hash_file, key, read_json, revisions
from .corte import assemble, load_inputs, select_periods, verify_body

EXPORTS = ("corte.json", "historico.json", "corte.csv", "historico.csv", "cobertura.json", "revisiones.json")
SHA256 = r"[0-9a-f]{64}"


def write_json(path, data):
    with path.open("wb") as stream:
        stream.write(canonical(data) + b"\n")
        stream.flush()
        os.fsync(stream.fileno())


def csv_export(path, meta, rows, codes, captures):
    with path.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.writer(stream, delimiter=";", lineterminator="\n")
        writer.writerow((
            "contrato", "corte_id", "ine", "municipio", "serie", "periodo", "unidad",
            "valor", "estado", "verificacion", "marca_original", "linea", "sha256_semantico",
            "fuente_id", "fuente_url", "fuente_operacion", "fuente_selector", "fuente_sha256",
            "consultado_en", "conservado_en", "publicado_en", "contraste", "referente_valor",
            "referente_estado", "referente_verificacion", "referente_marca_original", "referente_linea",
            "referente_id", "referente_url", "referente_sha256", "poblacion_adrh", "poblacion_adrh_linea",
            "poblacion_adrh_fuente_id", "metodo_adrh",
        ))
        for row in rows:
            left, right = row["primary"], row["reference"]
            official = captures.get(left["capture_id"], {})
            reference = captures.get(right["capture_id"], {})
            writer.writerow((
                meta["contract_version"], meta["cut_id"], row["geo_code"], codes[row["geo_code"]],
                row["series_id"], row["period"], row["unit"], row["value"], row["availability"],
                left["verification"], left["raw_token"], left["line"], row["content_sha256"],
                left["capture_id"], official.get("url"), official.get("operation"),
                SERIES[row["series_id"]].selector, left["payload_sha256"],
                official.get("checked_at"), official.get("file_mtime_utc"), official.get("published_at"),
                row["comparison"], right["value"], right["availability"], right["verification"],
                right["raw_token"], right["line"], right["capture_id"], reference.get("url"),
                right["payload_sha256"], row["adrh_population"], row["adrh_population_line"],
                row["adrh_population_capture_id"], row["adrh_method"],
            ))
        stream.flush()
        os.fsync(stream.fileno())


def coverage(rows):
    groups = {}
    for row in rows:
        series, code, period = key(row)
        group = groups.setdefault((series, period), (Counter(), Counter(), Counter(), set()))
        official, reference, contrast, codes = group
        official[row["availability"]] += 1
        reference[row["reference"]["availability"]] += 1
        contrast[row["comparison"]] += 1
        codes.add(code)
    return [{"series_id": series, "period": period, "universe": len(codes), "primary": official,
             "reference": reference, "comparison": contrast}
            for (series, period), (official, reference, contrast, codes) in groups.items()]


def read_release(directory, generation):
    if not re.fullmatch(SHA256, generation):
        raise ValueError("Identificador de generación inválido")
    path = directory / "ediciones" / generation
    manifest = read_json(path / "manifiesto.json")
    if manifest["contract_version"] != VERSION or digest(manifest) != generation:
        raise ValueError("Versión o huella del manifiesto vigente inválida")
    if set(manifest["files"]) != set(EXPORTS):
        raise ValueError("Inventario de exportaciones incompleto")
    for name in EXPORTS:
        file = path / name
        expected = manifest["files"][name]
        if file.stat().st_size != expected["bytes"] or hash_file(file) != expected["sha256"]:
            raise ValueError(f"Exportación vigente dañada: {name}")
    return path, manifest


def current_release(directory):
    pointer = directory / "vigente.json"
    if not pointer.exists():
        return None, None, {}
    generation = read_json(pointer)["generation"]
    path, manifest = read_release(directory, generation)
    rows = read_json(path / "historico.json")["observations"]
    indexed = {key(row): row for row in rows}
    if len(indexed) != len(rows):
        raise ValueError("El corte vigente contiene observaciones duplicadas")
    return generation, manifest, indexed


@contextmanager
def publication_lock(directory):
    # OS locks are released if the process exits, including after a crash.
    with (directory / ".m17.lock").open("a+b") as lock:
        if os.name == "nt":
            import msvcrt
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def sync_directory(path):
    if os.name != "nt":
        fd = os.open(path, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)


class PointerDurabilityError(OSError):
    """El puntero es visible, pero su persistencia no ha podido confirmarse."""

    def __init__(self, generation, error):
        self.generation = generation
        super().__init__(f"No se ha confirmado la persistencia de vigente.json: {error}")


def confirm_pointer(directory, generation):
    try:
        sync_directory(directory)
    except OSError as error:
        raise PointerDurabilityError(generation, error) from error


def advance_pointer(directory, generation):
    fd, filename = mkstemp(prefix=".vigente-", dir=directory)
    pointer = Path(filename)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(canonical({"generation": generation}) + b"\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(pointer, directory / "vigente.json")
        confirm_pointer(directory, generation)
    finally:
        pointer.unlink(missing_ok=True)


def archive_originals(inputs, output, captures):
    """Guarda un cuerpo verificado por SHA-256, incluso si figura en varias ediciones."""
    objects = output / "originales" / "sha256"
    objects.mkdir(parents=True, exist_ok=True)
    for receipt in captures.values():
        destination = objects / receipt["sha256"]
        if destination.exists() or destination.is_symlink():
            verify_body(destination, receipt)
            continue
        with TemporaryDirectory(prefix=".original-", dir=objects) as temp:
            staging = Path(temp) / "cuerpo"
            with (inputs / receipt["file"]).open("rb") as source, staging.open("xb") as target:
                copyfileobj(source, target, length=1024 * 1024)
                target.flush()
                os.fsync(target.fileno())
            verify_body(staging, receipt)
            staging.rename(destination)
        sync_directory(objects)
    sync_directory(objects.parent)


def publish(inputs, output, codes, catalog, expected, *, preserved_sepe_periods=()):
    output.mkdir(parents=True, exist_ok=True)
    ediciones = output / "ediciones"
    ediciones.mkdir(exist_ok=True)
    with publication_lock(output):
        previous_id, previous_manifest, previous = current_release(output)
        if previous_manifest and previous_manifest["territory"]["sha256"] != catalog["sha256"]:
            # Allow catalog corrections by name, never a silent change to the territorial universe.
            if set(previous_manifest["municipalities"]) != set(codes):
                raise ValueError("El catálogo vigente cambia el universo de códigos INE")
        return build_release(inputs, output, codes, catalog, expected, previous_id, previous_manifest, previous,
                             preserved_sepe_periods=preserved_sepe_periods)


def build_release(inputs, output, codes, catalog, expected, previous_id, previous_manifest, previous,
                  *, preserved_sepe_periods=()):
    primary, reference, sepe, new_captures = load_inputs(inputs, codes)
    observed, periods = select_periods(primary, sepe, expected, (previous_manifest or {}).get("cut_periods", {}))
    # A previous portal projection can contain placeholders from the reference history.
    # Preserve them after choosing the official cut, even without the reference files.
    observed["paro-registrado"].update(preserved_sepe_periods)
    history = assemble(codes, primary, reference, sepe, observed, previous)
    cut = [row for row in history if row["period"] in periods[row["series_id"]]]
    captures = {**(previous_manifest or {}).get("captures", {}), **new_captures}

    used = set(new_captures)
    for row in history:
        used.update((row["primary"]["capture_id"], row["reference"]["capture_id"], row["adrh_population_capture_id"]))
    snapshot_captures = {capture_id: captures[capture_id] for capture_id in sorted(used - {None})}
    metadata = {
        "contract_version": VERSION, "territory": catalog, "municipalities": codes,
        "cut_periods": periods, "series": {name: asdict(series) for name, series in SERIES.items()},
        "adrh_methodology_url": ADRH_METHOD, "captures": snapshot_captures,
    }
    metadata["cut_id"] = digest({"version": VERSION, "territory": catalog, "periods": periods, "observations": cut})
    metadata["dataset_sha256"] = digest({"metadata": metadata, "observations": history})
    archive_originals(inputs, output, new_captures)
    if previous_manifest and metadata["dataset_sha256"] == previous_manifest["dataset_sha256"]:
        confirm_pointer(output, previous_id)
        return previous_id, previous_manifest

    changes = revisions(history, previous, captures)
    manifest = {
        **metadata, "previous_generation": previous_id, "cut_rows": len(cut), "history_rows": len(history),
    }
    with TemporaryDirectory(prefix=".preparando-", dir=output) as temp:
        stage = Path(temp)
        for label, rows in (("corte", cut), ("historico", history)):
            write_json(stage / f"{label}.json", {"metadata": metadata, "observations": rows})
            csv_export(stage / f"{label}.csv", metadata, rows, codes, snapshot_captures)
        write_json(stage / "cobertura.json", coverage(history))
        write_json(stage / "revisiones.json", changes)
        manifest["files"] = {name: {"sha256": hash_file(stage / name), "bytes": (stage / name).stat().st_size}
                             for name in EXPORTS}
        write_json(stage / "manifiesto.json", manifest)
        generation = digest(manifest)
        destination = output / "ediciones" / generation
        if destination.exists():
            read_release(output, generation)
        else:
            sync_directory(stage)
            stage.rename(destination)
            sync_directory(destination.parent)
        advance_pointer(output, generation)
    return generation, manifest

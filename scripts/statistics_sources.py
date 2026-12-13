"""Distribuciones oficiales de actividad y empleo. Solo se leen enlaces de los índices."""
from dataclasses import dataclass
from datetime import datetime, timezone
from html.parser import HTMLParser
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory
from typing import Callable
from urllib.parse import urljoin

from infocs.observatorio.contrato import hash_file
from statistics_ine import IneSource
from infocs.observatorio.corte import MAX_BYTES, RECEIPTS, verify_body
from infocs.observatorio.publicacion import write_json
import prepare_municipal_employment as employment

TGSS = ("https://www.seg-social.es/wps/portal/wss/internet/EstadisticasPresupuestosEstudios/"
        "Estadisticas/est8/est10/est305/c43ad8ea-fe79-4329-ac8e-e5758f3c4d7a/"
        "6609c55f-65e4-4e64-b1ab-8917fce27a84/141281")
SEPE = "https://www.sepe.es/HomeSepe/que-es-el-sepe/estadisticas/datos-estadisticos/municipios"
IVE = "https://bdo.gva.es/bdo/res_optimo_static.php?cons=V0200_C2D0243&idioma=cas&form=csvcoma&nperiodo=20"


class TransientDownloadError(OSError):
    """Fallo de conectividad o respuesta HTTP recuperable."""


def limit(url):
    return 200_000_000 if url == employment.DIRCE else MAX_BYTES


def download(url, path, timeout):
    if sys.platform.startswith("linux") and url.startswith("https://www.ine.es/"):
        # El INE omite el intermedio. No instalar certificados ni confiar en él sin validar.
        issuer = Path(__file__).with_name("fnmt-accomp.crt")
        roots = Path("/etc/ssl/certs/ca-certificates.crt")
        with TemporaryDirectory() as work:
            bundle = Path(work) / "ine.crt"
            check = subprocess.run(["openssl", "verify", "-CAfile", str(roots), str(issuer)],
                                   capture_output=True, timeout=10)
            if check.returncode:
                raise ValueError("Intermedio FNMT no válido con las raíces del sistema")
            bundle.write_bytes(roots.read_bytes() + b"\n" + issuer.read_bytes())
            return transfer(url, path, timeout, ["--cacert", str(bundle)])
    return transfer(url, path, timeout, [])


def transfer(url, path, timeout, tls):
    # No se sigue ninguna redirección automáticamente.
    current = url
    for hop in range(2):
        command = [
            "curl.exe" if os.name == "nt" else "curl", "--disable",
            *tls, "--compressed", "--retry", "2", "--retry-max-time", str(timeout),
            "--silent", "--show-error", "--fail", "--proto", "=https",
            "--connect-timeout", "15", "--max-time", str(timeout),
            "--max-filesize", str(limit(url)), "--output", str(path),
            "--write-out", "%{http_code} %{redirect_url}", "--url", current,
        ]
        try:
            result = subprocess.run(command, capture_output=True, timeout=2 * timeout + 5)
        except subprocess.TimeoutExpired as error:
            raise TransientDownloadError("Tiempo de descarga agotado") from error
        status, _, redirect = result.stdout.decode().partition(" ")
        if result.returncode:
            transient = result.returncode in {6, 7, 18, 28, 52, 55, 56} or status in {
                "408", "429", "500", "502", "503", "504",
            }
            error = TransientDownloadError if transient else OSError
            raise error(result.stderr.decode(errors="replace")[:400])
        if status == "200":
            return current
        if (hop or status not in {"301", "302", "307", "308"}
                or not url.startswith("https://www.seg-social.es/descarga/es/")
                or not re.fullmatch(r"https://www\.seg-social\.es/wps/wcm/connect/wss/[a-f0-9-]+/"
                                    r"[\w.-]+\.xlsx\?MOD=AJPERES", redirect, re.I)):
            raise ValueError(f"HTTP {status} o redirección inesperada en {url}")
        current = redirect


class Acquisition:
    def __init__(self, directory):
        self.directory = directory
        directory.mkdir()
        self.receipts = {}

    def fetch(self, name, url, timeout=60):
        receipt = {"file": name, "url": url, "transport": "HTTPS",
                   "checked_at": datetime.now(timezone.utc).isoformat()}
        self.receipts[name] = receipt
        path = self.directory / name
        try:
            with TemporaryDirectory(dir=self.directory) as work:
                staged = Path(work) / name
                final = download(url, staged, timeout)
                os.link(staged, path)
            receipt.update(final_url=final, http_status=200, bytes=path.stat().st_size, sha256=hash_file(path))
            verify_body(path, receipt, max_bytes=limit(receipt['url']))
            with path.open("rb") as stream:
                html = stream.read(512).lstrip(b"\xef\xbb\xbf \t\r\n").startswith(b"<")
            if html != name.endswith(".html"):
                raise ValueError(f"Tipo de respuesta inesperado en {name}")
            return path
        except Exception as error:
            receipt["error"] = str(error)
            raise
        finally:
            write_json(self.directory / RECEIPTS, self.receipts)


class Links(HTMLParser):
    def __init__(self, path, base):
        super().__init__()
        self.links = []
        self.base = base
        self.feed(path.read_text(encoding="utf-8", errors="replace"))
        self.close()

    def handle_starttag(self, tag, attrs):
        fields = dict(attrs)
        if tag == "a" and fields.get("href"):
            self.links.append((urljoin(self.base, fields["href"]), fields.get("title") or ""))


def monthly(acquisition, base, last):
    path = acquisition.fetch("catalogo.html", base)
    found = {}
    for url, title in Links(path, base).links:
        if base == TGSS:
            if not re.fullmatch(r"https://www\.seg-social\.es/descarga/es/Muni\w+", url, re.I):
                continue
            match = re.search(r"Descargar documento (\w+) (20\d\d)(?: Revisado)?\.", title)
        else:
            match = re.fullmatch(re.escape(base) + r"/(20\d\d)/([a-z]+)\.html", url)
        if not match:
            if base == TGSS and last[:4] in title:
                raise ValueError("Mes TGSS no reconocido")
            continue
        month, year = match.groups() if base == TGSS else match.groups()[::-1]
        if year < last[:4]:
            continue
        period = f"{year}-{employment.MONTHS.index(month.upper()) + 1:02d}"
        revised = base == TGSS and "Revisado" in title
        if (period >= last or revised) and found.setdefault(period, url) != url:
            raise ValueError(f"Enlaces contradictorios para {period}")
    if last not in found:
        raise ValueError(f"El índice no acredita el último mes publicado {last}")
    for period, url in sorted(found.items()):
        if base == SEPE:
            page = acquisition.fetch(f"catalogo-{period}.html", url)
            suffix = period[5:] + period[2:4]
            matches = {link for link, _ in Links(page, url).links if re.fullmatch(
                r"https://www\.sepe\.es/HomeSepe/dam/jcr:[a-f0-9-]+/MUNI_CASTELLON_" + suffix + r"\.xls",
                link, re.I)}
            if len(matches) != 1:
                raise ValueError(f"Falta un XLS inequívoco de Castellón para {period}")
            url = matches.pop()
        yield period, acquisition.fetch(f"tgss-{period}.xlsx" if base == TGSS else f"sepe-{period}.xls", url)


@dataclass(frozen=True)
class Source:
    url: str
    days: int
    frequency: int
    indicators: tuple
    reader: Callable
    discover: Callable
    window: int | None = None
    sparse_details: bool = False

    def acquire(self, acquisition, last, codes, rows):
        captures = {}
        for period, path in self.discover(acquisition, self.url, last):
            receipt = acquisition.receipts[path.name]
            if period:
                self.reader(path, period, codes, rows)
            else:
                self.reader(path, codes, rows)
            verify_body(path, receipt, max_bytes=limit(receipt['url']))
            captures[period or "base"] = {key: receipt[key] for key in ("url", "sha256")}
        return captures


def table(acquisition, url, last):
    yield None, acquisition.fetch("dirce.csv" if url == employment.DIRCE else "ive-hist.csv", url, 180)


SOURCES = {
    "poblacion": IneSource(("29005.csv",)),
    "adrh": IneSource(("30962.csv", "30970.csv")),
    "dirce": Source(employment.DIRCE, 30, 1, tuple(employment.DIRCE_FIELDS.values()), employment.read_dirce, table),
    "ive": Source(IVE, 14, 4, ("afiliados-residencia", "residentes-varias-secciones",
                               *("residentes-" + item for item in employment.SECTORS)), employment.read_ive, table,
                  window=20, sparse_details=True),
    "tgss": Source(TGSS, 7, 12, ("afiliacion-tgss", "autonomos"), employment.read_tgss, monthly),
    "sepe": Source(SEPE, 7, 12, ("contratos", "paro-total-fuente",
                                 *("contratos-" + item for item in employment.SECTORS),
                                 *(f"paro-{sex}-{age}" for sex in ("hombres", "mujeres") for age in employment.AGES)),
                   employment.read_sepe, monthly),
}

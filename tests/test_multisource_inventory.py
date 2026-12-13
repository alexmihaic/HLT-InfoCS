from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from collect_statistics_artifacts import collect_multi
from multisource_inventory import PACKAGE, RECEIPTS, SOURCES, extract_package
from prepare_multisource_candidate import last_valid
from statistics_sources import download


class InventoryTests(unittest.TestCase):
    def test_partial_run_reuse_and_conflict(self):
        run = dict(id=44, run_attempt=1, head_sha="a" * 40, status="completed", conclusion="failure")
        url = SOURCES["dirce"].url
        digest = sha256(b"csv").hexdigest()
        receipt = dict(file="dirce.csv", transport="HTTPS", url=url, final_url=url, http_status=200,
                       bytes=3, sha256=digest, checked_at="2026-12-13T10:00:00Z")
        report = dict(github=dict(commit=run["head_sha"], run=44, intento=1), estado="parcial",
                      fuentes=dict(tgss=dict(estado="fallo", error="timeout"),
                                   dirce=dict(estado="sin_cambios", cambios=dict(revisiones=[], periodos_nuevos=[]),
                                              originales=dict(base=dict(url=url, sha256=digest)))))
        with TemporaryDirectory() as work:
            root = Path(work)
            path = root / "test.zip"
            with ZipFile(path, "w") as archive:
                archive.writestr("ejecucion.json", json.dumps(report))
                archive.writestr("FUENTES.md", "INE")
                archive.writestr("dirce/descargas/" + RECEIPTS, json.dumps({"dirce.csv": receipt}))
                archive.writestr("dirce/descargas/dirce.csv", b"csv")
            remote = {PACKAGE: dict(id=123, name=PACKAGE, expired=False, created_at="2026-12-13T10:00:00Z",
                                    expires_at="2026-12-27T10:00:00Z", size_in_bytes=path.stat().st_size,
                                    digest="sha256:" + sha256(path.read_bytes()).hexdigest())}
            now = datetime(2026, 12, 13, tzinfo=timezone.utc)
            result, warnings = collect_multi(lambda _, output: output.write(path.read_bytes()), run, remote, root, now)
            self.assertEqual(result["estado"], "parcial")
            self.assertFalse(warnings)
            result, _ = collect_multi(None, run, {}, root, now)
            self.assertEqual(result["zip"][PACKAGE], "reutilizado")
            local = root / "44/dirce/descargas/dirce.csv"
            local.write_bytes(b"otro")
            with self.assertRaisesRegex(ValueError, "difiere"):
                collect_multi(None, run, {}, root, now)
            self.assertEqual(local.read_bytes(), b"otro")

    def test_paths_and_wrong_source(self):
        with TemporaryDirectory() as work:
            root = Path(work)
            for name in ("../ejecucion.json", "ive/descargas/dirce.csv", "tgss/descargas/sepe-2026-10.xls"):
                with ZipFile(root / "test.zip", "w") as archive:
                    archive.writestr(name, b"x")
                with self.assertRaises(ValueError):
                    extract_package(root / "test.zip", root)

    def test_independent_valid_checks(self):
        valid = dict(estado="sin_cambios", proxima_consulta="2027-01-12T10:00:00Z")
        reports = [{"fuentes": {"dirce": valid}}, {"fuentes": {"ive": valid, "dirce": {"estado": "fallo"}}}]
        self.assertEqual(last_valid(reports)["fuentes"], dict(ive=valid, dirce=valid))

    def test_linux_rejects_untrusted_issuer(self):
        with patch("statistics_sources.sys.platform", "linux"), patch("statistics_sources.subprocess.run") as call:
            call.return_value.returncode = 1
            with self.assertRaisesRegex(ValueError, "FNMT"):
                download(SOURCES["dirce"].url, Path("dirce.csv"), 10)
            call.assert_called_once()

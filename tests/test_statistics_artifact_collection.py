"""Regression tests for local retention of AUTO-01 artifacts."""

from datetime import datetime
import hashlib
from io import BytesIO
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from archive_statistics_run import archive_run
from collect_statistics_artifacts import (
    ACTIONS, CANDIDATE, ORIGINALS, REPORT, collect_attempt, run_attempts,
)
from infocs.observatorio.corte import RECEIPTS, distribution


SEPE = "Paro_por_municipios_2026_csv.csv"
START = "2026-12-10T09:00:00Z"
CREATED = "2026-12-10T10:00:00Z"
EXPIRES = "2027-01-09T10:00:00Z"
NOW = datetime.fromisoformat("2027-01-08T10:00:00Z")


def sha(data):
    return hashlib.sha256(data).hexdigest()


class ArtifactCollectionTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.archive = Path(temp.name) / "archive"
        self.run = {"id": 123, "run_attempt": 1, "status": "completed", "conclusion": "success",
                    "run_started_at": START}
        self.artifacts = {}
        self.bodies = {}
        self.downloads = []
        self.unavailable = set()
        self.csv = b"codigo;total\n12001;12\n"
        self.candidate = b'{"generation":"candidato"}\n'
        self.receipts = {SEPE: {"file": SEPE, "url": distribution(SEPE).url, "checked_at": CREATED,
                                "sha256": sha(self.csv), "bytes": len(self.csv)}}
        self.report = {"estado": "candidato", "alcance_originales": "sepe",
                       "originales": {SEPE: {**self.receipts[SEPE], "estado": "hash_nuevo"}},
                       "sha256_candidato": sha(self.candidate)}
        self.artifact(REPORT, 101, {"sepe-ab1/ejecucion.json": json.dumps(self.report)})
        self.artifact(ORIGINALS, 102, self.original_files())
        self.artifact(CANDIDATE, 103, {"sepe-ab1/observatorio.json": self.candidate})

    def original_files(self):
        return {SEPE: self.csv, RECEIPTS: json.dumps(self.receipts), "FUENTES.md": "Fuente: SEPE"}

    def artifact(self, name, artifact_id, files, created=CREATED):
        with BytesIO() as data:
            with ZipFile(data, "w") as archive:
                for path, content in files.items():
                    archive.writestr(path, content)
            body = data.getvalue()
        artifact = {"name": name, "id": artifact_id, "digest": f"sha256:{sha(body)}",
                    "size_in_bytes": len(body), "created_at": created, "expires_at": EXPIRES,
                    "expired": False, "workflow_run": {"id": self.run["id"]}}
        self.artifacts[name] = artifact
        self.bodies[artifact_id] = body
        return artifact

    def api(self, endpoint, *, output):
        artifact_id = int(endpoint.split("/")[-2])
        self.assertEqual(endpoint, f"{ACTIONS}/artifacts/{artifact_id}/zip")
        self.downloads.append(artifact_id)
        if artifact_id in self.unavailable:
            raise OSError("interrupción de descarga")
        output.write(self.bodies[artifact_id])

    def collect(self, artifacts=None):
        return collect_attempt(self.api, self.run, self.artifacts if artifacts is None else artifacts,
                               self.archive, NOW)

    def test_resumes_only_missing_artifact_and_survives_expiry(self):
        self.unavailable.add(103)
        result, warnings = self.collect()
        self.assertEqual(result["estado"], "incompleta")
        self.assertEqual(result["zip"], {REPORT: "descargado", ORIGINALS: "descargado"})
        self.assertEqual(self.downloads, [101, 102, 103])
        self.assertTrue(any("caducidad" in warning for warning in warnings))
        self.assertFalse((self.archive / "123").exists())
        self.unavailable.clear()
        result, warnings = self.collect()
        self.assertEqual(result["estado"], "correcta")
        self.assertEqual(result["zip"], {REPORT: "reutilizado", ORIGINALS: "reutilizado",
                                         CANDIDATE: "descargado"})
        self.assertFalse(warnings)
        stamps = {path: path.stat().st_mtime_ns for path in self.archive.rglob("*") if path.is_file()}
        result, warnings = self.collect({})
        self.assertEqual(result["estado"], "correcta")
        self.assertFalse(warnings)
        self.assertEqual(self.downloads, [101, 102, 103, 103])
        self.assertEqual({path: path.stat().st_mtime_ns for path in stamps}, stamps)

    def test_archive_from_existing_manual_copy_without_replacing_files(self):
        inputs = self.archive.parent / "manual"
        inputs.mkdir()
        (inputs / "ejecucion.json").write_text(json.dumps(self.report), encoding="utf-8")
        for name, content in self.original_files().items():
            (inputs / name).write_bytes(content if isinstance(content, bytes) else content.encode())
        legacy = archive_run(inputs, self.archive, "123")
        self.assertFalse((legacy / "observatorio.json").exists())
        old = (legacy / SEPE).stat().st_mtime_ns
        result, warnings = self.collect()
        self.assertEqual(result["estado"], "correcta")
        self.assertFalse(warnings)
        self.assertEqual((legacy / "observatorio.json").read_bytes(), self.candidate)
        self.assertEqual((legacy / SEPE).stat().st_mtime_ns, old)

    def test_corrupt_zip_is_recovered_without_overwriting(self):
        path = self.archive / "123-zips" / f"{ORIGINALS}.zip"
        path.parent.mkdir(parents=True)
        path.write_bytes(b"corrupt")
        result, warnings = self.collect()
        self.assertEqual(result["estado"], "correcta")
        self.assertEqual(result["zip"][ORIGINALS], "recuperado")
        self.assertTrue(any("ZIP local dañado" in warning for warning in warnings))
        self.assertEqual(path.read_bytes(), b"corrupt")
        result, warnings = self.collect()
        self.assertEqual(result["zip"][ORIGINALS], "reutilizado")
        self.assertFalse(warnings)
        self.assertEqual(self.downloads, [101, 102, 103])

    def test_wrong_original_hash_leaves_evidence_without_validated_archive(self):
        self.artifact(ORIGINALS, 102, {**self.original_files(), SEPE: b"otros bytes"})
        result, warnings = self.collect()
        self.assertEqual(result["estado"], "incompleta")
        self.assertTrue(any("difiere del manifiesto" in warning for warning in warnings))
        self.assertFalse((self.archive / "123").exists())
        self.assertTrue((self.archive / "123-zips" / f"{ORIGINALS}.zip").exists())

    def test_zip_rejects_unexpected_path_or_bytes(self):
        self.artifact(REPORT, 101, {"../ejecucion.json": json.dumps(self.report)})
        # GitHub advertises the original hash; this response has different bytes.
        self.bodies[103] = self.bodies[103][::-1]
        result, warnings = self.collect()
        self.assertEqual(result["estado"], "incompleta")
        self.assertEqual(result["zip"], {ORIGINALS: "descargado"})
        self.assertTrue(any("ruta" in warning for warning in warnings))
        self.assertTrue(any("SHA-256" in warning for warning in warnings))

    def test_no_change_requires_no_candidate(self):
        self.report.update(estado="sin_cambios")
        self.artifact(REPORT, 101, {"ejecucion.json": json.dumps(self.report)})
        del self.artifacts[CANDIDATE]
        result, warnings = self.collect()
        self.assertEqual(result["estado"], "correcta")
        self.assertFalse(warnings)
        self.assertFalse((self.archive / "123" / "observatorio.json").exists())

    def test_candidate_report_without_candidate_is_incomplete(self):
        del self.artifacts[CANDIDATE]
        result, warnings = self.collect()
        self.assertEqual(result["estado"], "incompleta")
        self.assertTrue(any("Falta la proyección candidata" in warning for warning in warnings))
        self.assertFalse((self.archive / "123").exists())

    def test_failed_and_pending_keep_diagnostics_separate(self):
        self.run.update(status="in_progress", conclusion=None)
        result, warnings = self.collect({})
        self.assertEqual(result["estado"], "pendiente")
        self.assertFalse(warnings)
        self.run.update(status="completed", conclusion="failure")
        result, warnings = self.collect({REPORT: self.artifacts[REPORT], ORIGINALS: self.artifacts[ORIGINALS]})
        self.assertEqual(result["estado"], "fallida")
        self.assertFalse(warnings)
        self.assertTrue((self.archive / "123-zips" / f"{REPORT}.zip").exists())
        self.assertFalse((self.archive / "123").exists())
        self.run["id"] = 124
        result, warnings = self.collect({})
        self.assertEqual(result["estado"], "fallida")
        self.assertTrue(any("falta un diagnóstico verificado" in warning for warning in warnings))

    def test_attempts_keep_same_named_artifacts_separate_across_pages(self):
        original = self.artifacts[REPORT]
        last = dict(self.run, run_attempt=2, run_started_at="2026-12-11T09:00:00Z")
        latest = self.artifact(REPORT, 201, {"ejecucion.json": "{}"}, "2026-12-11T09:05:00Z")

        def api(endpoint, *, paginate=False):
            if paginate:
                self.assertEqual(endpoint, f"{ACTIONS}/runs/123/artifacts?per_page=100")
                return [{"artifacts": [latest]}, {"artifacts": [original]}]
            if endpoint == f"{ACTIONS}/runs/123":
                return last
            self.assertEqual(endpoint, f"{ACTIONS}/runs/123/attempts/1")
            return self.run

        attempts = list(run_attempts(api, last))
        self.assertEqual(attempts, [(self.run, {REPORT: original}), (last, {REPORT: latest})])


if __name__ == "__main__":
    unittest.main()

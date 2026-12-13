from datetime import datetime, timedelta, timezone
from hashlib import sha256
from io import BytesIO, StringIO
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from multisource_inventory import compare_candidate_bases, verify_package
from multisource_state import ARTIFACT, FILE, WORKFLOW, accumulate, due_sources, restore
from statistics_sources import SOURCES, TransientDownloadError, transfer

NOW = datetime(2026, 12, 13, tzinfo=timezone.utc)
ORIGIN = {"run": 100, "intento": 1, "commit": "a" * 40}


def report(at, **entries):
    return {"inicio": at.isoformat(), "github": ORIGIN, "fuentes": entries,
            "sha256_base": "b" * 64, "sha256_base_m17": "c" * 64}


def valid(at):
    return {"estado": "sin_cambios", "consulta_valida": at.isoformat()}


class StateTests(unittest.TestCase):
    def test_intervals_partial_and_missing(self):
        self.assertEqual(due_sources({}, NOW), list(SOURCES))
        state = accumulate({}, report(NOW, **{name: valid(NOW) for name in SOURCES}))
        failed = {"estado": "fallo", "transitorio": True}
        updated = accumulate(state, report(NOW + timedelta(days=7), tgss=failed))
        self.assertEqual(updated["tgss"]["valida"], state["tgss"]["valida"])
        self.assertEqual(updated["dirce"], state["dirce"])
        self.assertEqual(due_sources(updated, NOW + timedelta(days=7)), ["sepe"])
        self.assertEqual(set(due_sources(state, NOW + timedelta(days=14))), {"tgss", "sepe", "ive"})
        self.assertEqual(set(due_sources(state, NOW + timedelta(days=30))), set(SOURCES))

    def test_two_selective_retries_then_interval_and_success_resets(self):
        failure = {"estado": "fallo", "transitorio": True}
        state = accumulate({}, report(NOW, sepe=failure))
        for days in (1, 2):
            at = NOW + timedelta(days=days)
            self.assertIn("sepe", due_sources(state, at))
            state = accumulate(state, report(at, sepe=failure))
        self.assertNotIn("sepe", due_sources(state, NOW + timedelta(days=3)))
        self.assertIn("sepe", due_sources(state, NOW + timedelta(days=9)))
        state = accumulate(state, report(NOW + timedelta(days=9), sepe=valid(NOW + timedelta(days=9))))
        self.assertNotIn("fallo", state["sepe"])
        state = accumulate(state, report(NOW + timedelta(days=16), tgss={"estado": "fallo"}))
        self.assertNotIn("tgss", due_sources(state, NOW + timedelta(days=17)))

    def test_restore_partial_archive_and_reject_digest_mismatch(self):
        state = accumulate({}, report(NOW, dirce=valid(NOW), sepe={"estado": "fallo"}))
        with BytesIO() as stream:
            with ZipFile(stream, "w") as archive:
                archive.writestr(FILE, json.dumps({"version": 1, "github": ORIGIN, "fuentes": state}))
            blob = stream.getvalue()
        artifact = {"name": ARTIFACT, "id": 8, "size_in_bytes": len(blob),
                    "digest": "sha256:" + sha256(blob).hexdigest(),
                    "workflow_run": {"id": 100, "head_branch": "main", "head_sha": ORIGIN["commit"]},
                    "expired": False, "created_at": NOW.isoformat(),
                    "expires_at": (NOW + timedelta(days=45)).isoformat()}

        def api(endpoint, **kwargs):
            if endpoint.endswith("/zip"):
                kwargs["output"].write(blob)
            elif endpoint.endswith("/runs/100"):
                return {"id": 100, "head_branch": "main", "head_sha": ORIGIN["commit"],
                        "event": "schedule", "path": f".github/workflows/{WORKFLOW}", "status": "completed",
                        "conclusion": "failure"}
            else:
                return [{"artifacts": [artifact]}]

        self.assertEqual(restore(NOW, api), state)
        artifact["digest"] = "sha256:" + "0" * 64
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            restore(NOW, api)
        self.assertEqual(restore(NOW + timedelta(days=45), api), {})

    def test_daily_run_without_due_sources_has_verified_diagnostic(self):
        state = accumulate({}, report(NOW, **{name: valid(NOW) for name in SOURCES}))
        env = {"GITHUB_RUN_ID": "100", "GITHUB_RUN_ATTEMPT": "1", "GITHUB_SHA": ORIGIN["commit"]}
        with TemporaryDirectory() as work:
            folder = Path(work)
            args = ["state", "--output", str(folder / "run"), "--state-output", str(folder / FILE)]
            with patch("multisource_state.os", SimpleNamespace(environ=env)), patch("sys.argv", args), \
                    patch("multisource_state.restore", return_value=state), \
                    patch("multisource_state.datetime", wraps=datetime) as clock, patch("multisource_state.execute") as run:
                clock.now.return_value = NOW + timedelta(days=1)
                from multisource_state import main
                self.assertEqual(main(), 0)
                run.assert_not_called()
            package = folder / "run/aplazada"
            (package / "FUENTES.md").touch()
            self.assertEqual(verify_package(package, {"head_sha": ORIGIN["commit"], "id": 100, "run_attempt": 1}), "aplazada")
            self.assertEqual(json.loads((folder / FILE).read_bytes())["fuentes"], state)

    def test_verify_never_downloads_missing_sources(self):
        from multisource_state import main
        args = ["state", "--output", "unused", "--state-output", "unused", "--source", "verificar"]
        with patch("sys.argv", args), patch("multisource_state.restore", return_value={}), \
                patch("multisource_state.execute") as run, patch("sys.stderr", new_callable=StringIO):
            with self.assertRaises(SystemExit):
                main()
            run.assert_not_called()

    def test_import_rejects_foreign_workflow(self):
        from multisource_state import bootstrap
        run = {"id": 42, "head_branch": "main", "status": "completed", "path": "another.yml"}
        with self.assertRaisesRegex(ValueError, "incompatible"):
            bootstrap("42", NOW, lambda endpoint: run)

    def test_candidate_base_after_concurrent_auto01_update(self):
        name = "observatorio.json"
        report = {"candidato_m17": {"file": name, "base": sha256(b"edicion anterior").hexdigest()}}
        with TemporaryDirectory() as work:
            data = Path(work)
            (data / name).write_bytes(b"edicion anterior")
            self.assertEqual(compare_candidate_bases(report, data), {name: True})
            (data / name).write_bytes(b"edicion nueva de AUTO-01")
            self.assertEqual(compare_candidate_bases(report, data), {name: False})

    def test_transient_failure_excludes_tls_and_http_404(self):
        for code, status, expected in ((28, b"000", TransientDownloadError), (22, b"503", TransientDownloadError),
                                       (22, b"404", OSError), (60, b"000", OSError)):
            with self.subTest(code=code, status=status):
                curl = subprocess.CompletedProcess([], code, stdout=status + b" ", stderr=b"curl failed")
                with patch("statistics_sources.subprocess.run", return_value=curl), self.assertRaises(expected) as ctx:
                    transfer(SOURCES["dirce"].url, Path("dirce.csv"), 10, [])
                self.assertIs(type(ctx.exception), expected)

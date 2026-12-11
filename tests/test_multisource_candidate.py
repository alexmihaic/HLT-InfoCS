from datetime import date
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from prepare_multisource_candidate import execute, merge, read_json, SNAPSHOT, SOURCES
from statistics_sources import Acquisition, download, monthly, SEPE, TGSS

TODAY = date(2026, 12, 11)
OLD = {"url": "https://example.org/old", "sha256": "a" * 64}
NEW = {"url": "https://example.org/new", "sha256": "b" * 64}


def sample(name, periods):
    return {"series": {key: {"periodos": periods, "municipios": {"12040": [0] * len(periods)}}
                       for key in SOURCES[name].indicators},
            "fuentes": {name: {"base": OLD}}}


class CandidateTests(unittest.TestCase):
    def test_rolling_window_keeps_history_and_proof(self):
        periods = [f"{year}-T{q}" for year in range(2021, 2026) for q in range(1, 5)]
        base = sample("ive", periods)
        rows = {key: {"12040": dict.fromkeys(periods[1:] + ["2026-T1"], 0)} for key in base["series"]}
        for key in rows:
            rows[key]["12041"] = rows[key]["12040"].copy()
            base["series"][key]["municipios"]["12041"] = [0] * 20
        rows["residentes-industria"]["12040"].pop("2026-T1")
        updated, proof, changes = merge(base, "ive", rows, {"base": NEW}, {"12040", "12041"}, TODAY)
        self.assertEqual(changes["periodos_nuevos"], ["2026-T1"])
        self.assertEqual(proof, {"base": NEW, "2021-T1": OLD})
        self.assertEqual(updated["residentes-industria"]["municipios"]["12040"], [0] * 20 + [None])
        rows["residentes-industria"]["12040"].pop("2021-T2")
        with self.assertRaisesRegex(ValueError, "Falta"):
            merge(base, "ive", rows, {"base": NEW}, {"12040", "12041"}, TODAY)

    def test_revision_requires_changed_body_and_preserves_markers(self):
        base = sample("tgss", ["2026-10"])
        rows = {key: {"12040": {"2026-10": "<5", "2026-11": ">=9"}} for key in base["series"]}
        captures = {"2026-10": OLD, "2026-11": NEW}
        with self.assertRaisesRegex(ValueError, "sin nuevo original"):
            merge(base, "tgss", rows, captures, {"12040"}, TODAY)
        captures["2026-10"] = NEW
        updated, _, changes = merge(base, "tgss", rows, captures, {"12040"}, TODAY)
        self.assertEqual(updated["autonomos"]["municipios"]["12040"], ["<5", ">=9"])
        self.assertTrue(all(item["retirada"] for item in changes["revisiones"]))
        self.assertEqual(base["series"]["autonomos"]["municipios"]["12040"], [0])

    def test_gap_future_and_incomplete_inventory(self):
        base = sample("dirce", ["2024"])
        for period, codes in [("2026", {"12040"}), ("2027", {"12040"}), ("2025", {"12040", "12041"})]:
            rows = {key: {"12040": {"2024": 0, period: 2}} for key in base["series"]}
            with self.assertRaises(ValueError):
                merge(base, "dirce", rows, {"base": NEW}, codes, TODAY)

    def test_tgss_includes_explicit_revision_alongside_latest(self):
        with TemporaryDirectory() as tmp:
            acquisition = Acquisition(Path(tmp) / "run")
            page = Path(tmp) / "page"
            page.write_text(
                '<a href="/descarga/es/Muni0226R" title="Descargar documento Febrero 2026 Revisado.">'
                '<a href="/descarga/es/Muni092026" title="Descargar documento Septiembre 2026.">'
                '<a href="/descarga/es/Muni1026" title="Descargar documento Octubre 2026.">')
            with patch.object(acquisition, "fetch", return_value=page):
                self.assertEqual([p for p, _ in monthly(acquisition, TGSS, "2026-10")],
                                 ["2026-02", "2026-10"])

    def test_foreign_catalog_link_and_redirect_rejected(self):
        with TemporaryDirectory() as tmp:
            acquisition = Acquisition(Path(tmp) / "run")
            page = Path(tmp) / "page"
            page.write_text(f'<a href="{SEPE}/2026/octubre.html"></a>'
                            '<a href="https://example.org/HomeSepe/dam/jcr:a/MUNI_CASTELLON_1026.xls">')
            with patch.object(acquisition, "fetch", return_value=page):
                with self.assertRaisesRegex(ValueError, "inequívoco"):
                    list(monthly(acquisition, SEPE, "2026-10"))
            response = subprocess.CompletedProcess([], 0, stdout=b"302 http://example.org/file")
            with patch("statistics_sources.subprocess.run", return_value=response) as call:
                with self.assertRaises(ValueError):
                    download(TGSS, page, 10)
                call.assert_called_once()

    def test_failure_does_not_block_candidate_or_trigger_deferred_source(self):
        snapshot = read_json(SNAPSHOT)
        last = snapshot["series"]["contratos"]["periodos"][-1]

        def acquire(spec, acquisition, previous, codes, rows):
            if spec == SOURCES["dirce"]:
                raise TimeoutError("INE")
            self.assertEqual(spec, SOURCES["sepe"])
            for key in spec.indicators:
                for code in codes:
                    rows[key][code][last] = snapshot["series"][key]["municipios"][code][-1]
            rows["contratos"]["12040"][last] = 1234567
            return {last: NEW}

        with TemporaryDirectory() as tmp, patch("statistics_sources.Source.acquire", acquire):
            previous = {"fuentes": {"ive": {"proxima_consulta": "2099-01-01T00:00:00+00:00"}}}
            self.assertEqual(execute(Path(tmp), ["dirce", "ive", "sepe"], previous), 1)
            run, = Path(tmp).iterdir()
            report = read_json(run / "ejecucion.json")
            self.assertEqual(report["estado"], "parcial")
            self.assertEqual(report["fuentes"]["ive"]["estado"], "aplazada")
            candidate = read_json(run / SNAPSHOT.name)
            self.assertEqual(candidate["series"]["empresas"], snapshot["series"]["empresas"])
            self.assertEqual(candidate["series"]["contratos"]["municipios"]["12040"][-1], 1234567)
            self.assertEqual(snapshot, read_json(SNAPSHOT))

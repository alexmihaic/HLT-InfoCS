"""Regression cases for comparing a source candidate against the portal baseline."""
from copy import deepcopy
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from prepare_statistics_candidate import INDICATOR, compare, SepeCatalog, unchanged_sepe  # noqa: E402
from infocs.observatorio.contrato import NO_PERIOD, SEPE


def snapshot():
    return {
        "contract_version": "1.0.0", "territory": {}, "series": {INDICATOR: {"unit": "personas"}},
        "cut_periods": {INDICATOR: ["2026-10"]}, "sources": [{"sha256": "a" * 64}, {"sha256": "b" * 64}],
        "municipalities": {"12040": {INDICATOR: [
            ["2025-12", None, NO_PERIOD, None, 0, None],
            ["2026-10", 12, "directo", "12", 0, 20],
        ]}},
    }


class StatisticsCandidateTests(unittest.TestCase):
    def test_no_change_requires_exact_published_bytes_and_period(self):
        receipts = {"a.csv": {"sha256": "a" * 64}}
        published = {"a.csv": "a" * 64, "29005.csv": "b" * 64}
        self.assertTrue(unchanged_sepe(receipts, published, "2026-10", "2026-10"))
        self.assertFalse(unchanged_sepe(receipts, published, "2026-10", "2026-11"))
        self.assertFalse(unchanged_sepe(receipts, {}, "2026-10", "2026-10"))

    def test_only_exact_catalogued_distributions_are_discovered(self):
        catalog = SepeCatalog()
        filename = "Paro_por_municipios_2026_csv.csv"
        catalog.feed(f'<a href="https://invalid.example/{filename}">Otro</a>'
                     f'<a href="{SEPE}{filename}?ignored">Otro</a>'
                     f'<a href="{SEPE}{filename}">Oficial</a>')
        self.assertEqual(catalog.files, {"2026": filename})

    def test_historical_backfill_and_new_month_are_distinct(self):
        before = snapshot()
        after = deepcopy(before)
        after["municipalities"]["12040"][INDICATOR] = [
            ["2025-12", 9, "directo", "9", 1, 10],
            ["2026-10", 12, "directo", "12", 1, 20],
            ["2026-11", 7, "directo", "7", 1, 30],
        ]
        after["cut_periods"][INDICATOR] = ["2026-11"]
        result = compare(before, after, INDICATOR)
        self.assertEqual(result["periodos_nuevos"], ["2026-11"])
        self.assertEqual(result["periodos_historicos_incorporados"], ["2025-12"])
        self.assertEqual(result["revisiones"], [])

    def test_revision_requires_a_new_capture(self):
        before = snapshot()
        after = deepcopy(before)
        row = after["municipalities"]["12040"][INDICATOR][1]
        row[1:4] = [13, "directo", "13"]
        with self.assertRaisesRegex(ValueError, "sin evidencia"):
            compare(before, after, INDICATOR)
        row[4] = 1
        revision, = compare(before, after, INDICATOR)["revisiones"]
        self.assertEqual((revision["antes"]["valor"], revision["despues"]["valor"]), (12, 13))
        self.assertNotEqual(revision["antes"]["sha256_semantico"], revision["despues"]["sha256_semantico"])
        row[1:4] = [None, "suprimido", "<5"]
        withdrawal, = compare(before, after, INDICATOR)["retiradas_para_revision"]
        self.assertNotIn("valor", withdrawal["antes"])

    def test_lost_history_and_skipped_month_fail(self):
        before = snapshot()
        after = deepcopy(before)
        rows = after["municipalities"]["12040"][INDICATOR]
        rows.pop(0)
        with self.assertRaisesRegex(ValueError, "pierde observaciones"):
            compare(before, after, INDICATOR)
        rows.insert(0, before["municipalities"]["12040"][INDICATOR][0])
        rows.append(["2026-12", 7, "directo", "7", 1, 30])
        after["cut_periods"][INDICATOR] = ["2026-12"]
        with self.assertRaisesRegex(ValueError, "Falta 2026-11"):
            compare(before, after, INDICATOR)

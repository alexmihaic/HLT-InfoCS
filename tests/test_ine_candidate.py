from datetime import date, datetime, timezone
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from infocs.observatorio.contrato import RENTA, hash_file, municipality_catalog, read_json
from infocs.observatorio.corte import INE_INPUTS, RECEIPTS
from infocs.observatorio.publicacion import write_json
from prepare_multisource_candidate import M17, execute
from statistics_ine import PreservedIne, project_ine
from statistics_sources import SOURCES


class AnnualTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.base = read_json(M17)
        self.codes = set(municipality_catalog()[0])

    def table(self, name, years, value=65):
        folder = self.root / ("poblacion" if name == "29005.csv" else "adrh") / "descargas"
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / name
        with path.open("w", encoding="utf8") as stream:
            if name == "29005.csv":
                print("Municipios;Sexo;Periodo;Total", file=stream)
                labels = ["Total"]
            else:
                dimension = "Indicadores demográficos" if name == "30970.csv" else "Indicadores de renta media y mediana"
                print(f"Municipios;Distritos;Secciones;{dimension};Periodo;Total", file=stream)
                labels = ["Población"] if name == "30970.csv" else RENTA
            for code in sorted(self.codes):
                for year in years:
                    for label in labels:
                        separator = ";" if name == "29005.csv" else ";;;"
                        print(f"{code} Municipio{separator}{label};{year};{value}", file=stream)
        manifest = folder / RECEIPTS
        receipts = read_json(manifest) if manifest.exists() else {}
        receipts[name] = {"file": name, "url": INE_INPUTS[name].url, "http_status": 200,
                          "checked_at": "2026-12-11T00:00:00+00:00",
                          "bytes": path.stat().st_size, "sha256": hash_file(path)}
        write_json(manifest, receipts)
        return path

    def load(self, name):
        originals = {}
        primary = SOURCES[name].acquire(PreservedIne(self.root / name / "descargas"), self.codes, originals)
        self.assertFalse(any(item["coincide_rnd02"] for item in originals.values()))
        return primary

    def test_population_new_year_and_adrh_failure_are_independent(self):
        self.table("29005.csv", [2026, 2027])
        self.table("30962.csv", [2024, 2025])
        self.table("30970.csv", [2024])
        with patch("prepare_multisource_candidate.datetime") as clock:
            clock.now.return_value = datetime(2027, 12, 11, tzinfo=timezone.utc)
            clock.fromisoformat = datetime.fromisoformat
            status = execute(self.root / "output", ["poblacion", "adrh"], ine_archive=self.root)
        self.assertEqual(status, 1)
        run, = (self.root / "output").iterdir()
        report = read_json(run / "ejecucion.json")
        self.assertIn("misma edición", report["fuentes"]["adrh"]["error"])
        result = read_json(run / "observatorio.json")
        self.assertEqual(result["cut_periods"]["poblacion"], ["2026", "2027"])
        for code, old in self.base["municipalities"].items():
            new = result["municipalities"][code]
            self.assertEqual(new["poblacion"][:-2], old["poblacion"][:-1])
            for indicator in (*RENTA.values(), "paro-registrado"):
                self.assertEqual(new[indicator], old[indicator])

    def test_joint_revision_assignment_and_unverified_edition(self):
        self.table("30962.csv", [2024, 2025], 14000)
        self.table("30970.csv", [2024, 2025], 70)
        primary = self.load("adrh")
        candidate, changes = project_ine(self.base, primary, date(2026, 12, 11))
        self.assertEqual(changes["periodos_nuevos"], ["2025"])
        self.assertTrue(changes["revisiones"])
        for indicator in RENTA.values():
            rows = candidate["municipalities"]["12040"][indicator]
            self.assertEqual(rows[-2][2], "asignado")
            self.assertEqual(rows[-2][6:8], ["promedio_comarca_agraria", 70])
            self.assertEqual(rows[-1][2], "naturaleza_pendiente")
            self.assertIsNone(rows[-1][6])
            self.assertEqual(candidate["sources"][rows[-1][8]]["file"], "30970.csv")
        self.assertIsNone(project_ine(candidate, primary, date(2026, 12, 11))[0])

    def test_offline_universe_revision_uses_receipt_date(self):
        self.table("30962.csv", [2024], 15000)
        self.table("30970.csv", [2024], 125)
        initial, _ = project_ine(self.base, self.load("adrh"), date(2026, 12, 11))
        self.table("30970.csv", [2024], 65)
        baseline = self.root / "observatorio.json"
        write_json(baseline, initial)
        with patch("prepare_multisource_candidate.M17", baseline):
            status = execute(self.root / "output", ["adrh"], ine_archive=self.root)
        self.assertEqual(status, 0)
        run, = (self.root / "output").iterdir()
        report = read_json(run / "ejecucion.json")["fuentes"]["adrh"]
        self.assertEqual(report["proxima_consulta"], "2027-01-10T00:00:00+00:00")
        self.assertEqual(len(report["cambios"]["revisiones"]), 270)
        result = read_json(run / "observatorio.json")
        for key in RENTA.values():
            self.assertEqual(result["municipalities"]["12040"][key][-1][1:3], [15000, "asignado"])

    def test_corrupt_archive_and_missing_municipality(self):
        self.codes.remove("12040")
        path = self.table("29005.csv", [2025, 2026])
        self.codes.add("12040")
        with self.assertRaisesRegex(ValueError, "Cobertura municipal"):
            self.load("poblacion")
        with path.open("ab") as stream:
            stream.write(b"x")
        with self.assertRaisesRegex(ValueError, "difiere"):
            self.load("poblacion")

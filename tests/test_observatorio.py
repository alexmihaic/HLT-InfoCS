from contextlib import redirect_stdout
import csv
from io import StringIO
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from infocs.observatorio.__main__ import main
from infocs.observatorio.contrato import canonical, hash_file, key, municipality_catalog, read_json
from infocs.observatorio.corte import RECEIPTS, distribution
from infocs.observatorio.publicacion import EXPORTS, publication_lock, publish, read_release


class ObservatorioTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.inputs = self.root / "originales"
        self.inputs.mkdir()
        self.output = self.root / "salidas"
        self.codes, self.catalog = municipality_catalog()
        self.code = sorted(self.codes)[0]

    def original(self, name, lines, encoding="utf-8"):
        path = self.inputs / name
        path.write_text("\n".join(lines) + "\n", encoding=encoding, newline="\n")
        manifests = self.inputs / RECEIPTS
        receipts = read_json(manifests) if manifests.exists() else {}
        receipts[name] = {
            "file": name, "url": distribution(name).url, "sha256": hash_file(path),
            "bytes": path.stat().st_size, "checked_at": "2027-01-02T10:00:00+00:00",
        }
        manifests.write_bytes(canonical(receipts))
        return path

    def census(self, years, value=140):
        self.original("29005.csv", ["Municipios;Sexo;Periodo;Total"] + [
            f"{code} Municipio;Total;{year};{value}" for code in self.codes for year in years
        ])

    def atlas(self, periods, first_value="100"):
        self.original("30962.csv", ["Municipios;Distritos;Secciones;Indicadores de renta media y mediana;Periodo;Total"] + [
            f"{code} Municipio;;;Renta neta media por {metric};{period};{first_value if code == self.code else 200}"
            for code in self.codes for period in periods for metric in ("persona", "hogar")
        ])
        self.original("30970.csv", ["Municipios;Distritos;Secciones;Indicadores demográficos;Periodo;Total"] + [
            f"{code} Municipio;;;Población;{period};98" for code in self.codes for period in periods
        ])

    def sepe(self, year, months, mark=" <5 ", duplicate=False, foreign=False):
        lines = [
            "PARO REGISTRADO POR MUNICIPIOS",
            "Código mes;Codigo Provincia;Codigo Municipio;total Paro Registrado",
        ] + [
            f"{year}{month:02};{'46' if foreign and code == self.code else '12'};{code};{mark if code == self.code else 30}"
            for code in self.codes for month in months
        ]
        if duplicate:
            lines.append(lines[-1])
        return self.original(f"Paro_por_municipios_{year}_csv.csv", lines, "cp1252")

    def build(self, expected=None):
        return publish(self.inputs, self.output, self.codes, self.catalog, expected or {})

    def cut(self, generation):
        path, manifest = read_release(self.output, generation)
        payload = read_json(path / "corte.json")
        return path, manifest, {key(row): row for row in payload["observations"]}

    def baseline(self):
        self.census(("2025", "2026"))
        self.atlas(("2024",))
        self.sepe(2026, range(1, 13))
        return self.build()[0]

    def test_rollover_preserves_history_and_never_uses_reference_as_primary(self):
        old = self.baseline()
        (self.inputs / "Paro_por_municipios_2026_csv.csv").unlink()
        receipts = read_json(self.inputs / RECEIPTS)
        del receipts["Paro_por_municipios_2026_csv.csv"]
        (self.inputs / RECEIPTS).write_bytes(canonical(receipts))
        self.census(("2026", "2027"))
        self.atlas(("2024", "2025"))
        self.sepe(2027, (1,))
        self.original("paro-registrado.muni.csv", [
            "# Paro registrado. Unidad: personas. Fuente: SEPE",
            "codigo,territorio,periodo,valor",
            f"{self.code},Municipio,2027-01,3",
        ])
        generation, _ = self.build({"paro-registrado": "2027-01"})
        path, manifest, rows = self.cut(generation)
        self.assertEqual(manifest["previous_generation"], old)
        self.assertEqual(manifest["cut_periods"], {
            "poblacion": ["2026", "2027"], "renta-media": ["2025"],
            "renta-hogar": ["2025"], "paro-registrado": ["2027-01"],
        })
        sepe = rows["paro-registrado", self.code, "2027-01"]
        self.assertEqual((sepe["value"], sepe["primary"]["raw_token"]), (None, " <5 "))
        self.assertIsNone(sepe["reference"]["value"])
        self.assertEqual(sepe["comparison"], "supresion_no_respetada")
        self.assertEqual(rows["renta-media", self.code, "2025"]["availability"], "naturaleza_pendiente")
        self.assertEqual(rows["renta-media", self.code, "2025"]["unit"], "EUR/persona/año")
        self.assertEqual(rows["renta-hogar", self.code, "2025"]["unit"], "EUR/hogar/año")
        history = read_json(path / "historico.json")["observations"]
        earlier = next(row for row in history if key(row) == ("paro-registrado", self.code, "2026-12"))
        self.assertIn(earlier["primary"]["capture_id"], manifest["captures"])
        self.assertEqual(earlier["availability"], "suprimido")

    def test_unavailable_contrast_preserves_official_update_and_previous_evidence(self):
        self.baseline()
        reference = self.original("poblacion.muni.csv", [
            "# Población residente. Unidad: personas. Fuente: INE, tabla 29005",
            "codigo,territorio,periodo,valor",
            f"{self.code},Municipio,2026,140",
        ])
        old, manifest = self.build()
        old_path, _, _ = self.cut(old)
        old_manifest_hash = hash_file(old_path / "manifiesto.json")
        reference_hash = hash_file(reference)
        originals = self.output / "originales" / "sha256"
        existing_bodies = set(originals.iterdir())
        self.assertIn(originals / reference_hash, existing_bodies)

        reference.write_bytes(b"contraste roto")
        self.census(("2026", "2027"), value=145)
        with self.assertLogs("infocs.observatorio.corte", "WARNING") as log:
            generation, current = self.build()
        self.assertIn("Contraste secundario poblacion.muni.csv descartado", log.output[0])
        self.assertEqual(current["previous_generation"], old)
        path, _, rows = self.cut(generation)
        self.assertEqual(rows["poblacion", self.code, "2027"]["value"], 145)
        self.assertIsNone(rows["poblacion", self.code, "2027"]["reference"]["value"])
        self.assertEqual(rows["poblacion", self.code, "2026"]["reference"]["payload_sha256"], reference_hash)
        self.assertEqual(self.cut(old)[1], manifest)
        self.assertEqual(hash_file(old_path / "manifiesto.json"), old_manifest_hash)
        self.assertNotEqual(path, old_path)
        self.assertEqual(len(set(originals.iterdir()) - existing_bodies), 1)
        for receipt in {**manifest["captures"], **current["captures"]}.values():
            self.assertEqual(hash_file(originals / receipt["sha256"]), receipt["sha256"])

        receipts = read_json(self.inputs / RECEIPTS)
        del receipts["poblacion.muni.csv"]
        (self.inputs / RECEIPTS).write_bytes(canonical(receipts))
        self.assertEqual(self.build()[0], generation)

    def test_partial_failures_keep_current_and_retry_is_idempotent(self):
        old = self.baseline()
        pointer = self.output / "vigente.json"
        previous = pointer.read_bytes()
        with publication_lock(self.output), self.assertRaises(OSError):
            self.build()
        for options, message in (({"duplicate": True}, "duplicada"), ({"foreign": True}, "territorial")):
            self.sepe(2026, range(1, 13), **options)
            with self.assertRaisesRegex(ValueError, message):
                self.build()
            self.assertEqual(pointer.read_bytes(), previous)
        original = self.sepe(2026, range(1, 13))
        original.write_bytes(original.read_bytes() + b"\n")
        with self.assertRaisesRegex(ValueError, "difiere del manifiesto"):
            self.build()
        self.sepe(2026, (1, 3))
        with self.assertRaisesRegex(ValueError, "Meses ausentes"):
            self.build()
        self.sepe(2026, range(1, 12))
        with self.assertRaisesRegex(ValueError, "periodo requerido"):
            self.build()
        self.sepe(2026, range(1, 13))
        self.census(("2025", "2026"), value=145)
        with patch("infocs.observatorio.publicacion.advance_pointer", side_effect=OSError("interrupción")):
            with self.assertRaisesRegex(OSError, "interrupción"):
                self.build()
        self.assertEqual(pointer.read_bytes(), previous)
        self.assertEqual(read_release(self.output, old)[1]["cut_rows"], 675)
        new, _ = self.build()
        self.assertNotEqual(old, new)
        self.assertEqual(self.build()[0], new)
        path, _, _ = self.cut(new)
        revisions = read_json(path / "revisiones.json")
        self.assertEqual(len(revisions["changed"]), 270)
        change = revisions["changed"][0]
        self.assertEqual((change["before_value"], change["after_value"]), (140, 145))
        self.assertNotEqual(change["before_evidence"]["payload_sha256"], change["after_evidence"]["payload_sha256"])

    def test_fsync_failure_after_pointer_replacement_reports_visible_generation(self):
        old = self.baseline()
        self.census(("2025", "2026"), value=145)
        pointer = self.output / "vigente.json"
        diagnostic = self.root / "diagnostico.json"

        def fail_after_replace(path):
            if path == self.output:
                self.assertNotEqual(read_json(pointer)["generation"], old)
                raise OSError("fsync simulado")

        args = ["observatorio", "generar", "--originales", str(self.inputs), "--salida", str(self.output),
                "--diagnostico", str(diagnostic)]
        stdout = StringIO()
        with (patch("sys.argv", args), redirect_stdout(stdout),
              patch("infocs.observatorio.publicacion.sync_directory", side_effect=fail_after_replace)):
            self.assertEqual(main(), 3)
        visible = read_json(pointer)["generation"]
        report = read_json(diagnostic)
        self.assertEqual(report["estado"], "durabilidad_pendiente")
        self.assertEqual(report["generacion"], visible)
        self.assertEqual(json.loads(stdout.getvalue())["generacion"], visible)
        self.assertEqual(read_release(self.output, visible)[1]["previous_generation"], old)
        read_release(self.output, old)

        editions = set((self.output / "ediciones").iterdir())
        originals = set((self.output / "originales" / "sha256").iterdir())
        with (patch("infocs.observatorio.publicacion.sync_directory") as sync,
              patch("infocs.observatorio.publicacion.advance_pointer") as advance):
            self.assertEqual(self.build()[0], visible)
        sync.assert_any_call(self.output)
        advance.assert_not_called()
        self.assertEqual(set((self.output / "ediciones").iterdir()), editions)
        self.assertEqual(set((self.output / "originales" / "sha256").iterdir()), originals)

    def test_official_withdrawal_goes_to_review(self):
        self.baseline()
        self.atlas(("2024",), first_value=".")
        new, _ = self.build()
        path, _, rows = self.cut(new)
        absent = rows["renta-hogar", self.code, "2024"]
        self.assertEqual((absent["value"], absent["primary"]["raw_token"]), (None, "."))
        review = read_json(path / "revisiones.json")["withdrawals_to_review"]
        self.assertEqual(len(review), 2)
        self.assertEqual({entry["after_state"] for entry in review}, {"ausente_celda"})


@unittest.skipUnless(os.environ.get("INFOCS_RND02"), "requiere originales conservados de R&D 02")
class RealParityTests(unittest.TestCase):
    def test_offline_full_parity_and_reproducibility(self):
        baseline = Path(os.environ["INFOCS_RND02"])
        source, expected = baseline / "entradas", baseline / "corte_final"
        codes, catalog = municipality_catalog()

        def project(old, new):
            return {field: project(value, new[field]) for field, value in old.items()} if isinstance(old, dict) else new

        with TemporaryDirectory() as temp:
            paths = [Path(temp) / name for name in ("primero", "segundo")]
            results = [publish(source, path, codes, catalog, {}) for path in paths]
            self.assertEqual(results[0], results[1])
            generation, manifest = results[0]
            first, second = [read_release(path, generation)[0] for path in paths]
            for filename in (*EXPORTS, "manifiesto.json"):
                self.assertEqual(hash_file(first / filename), hash_file(second / filename))
            archived = paths[0] / "originales" / "sha256"
            receipts = read_json(source / RECEIPTS)
            self.assertEqual({p.name for p in archived.iterdir()}, {r["sha256"] for r in receipts.values()})
            for receipt in receipts.values():
                self.assertEqual(hash_file(archived / receipt["sha256"]), receipt["sha256"])
            self.assertEqual((manifest["cut_rows"], manifest["history_rows"]), (675, 10935))
            for label, originals in (("corte", read_json(expected / "corte.json")), ("historico", [
                json.loads(line) for line in (expected / "historico.jsonl").read_text(encoding="utf-8").splitlines()
            ])):
                actual = read_json(first / f"{label}.json")["observations"]
                keyed = {key(row): row for row in actual}
                self.assertEqual(len(keyed), len(originals))
                for row in originals:
                    if row["series_id"] == "poblacion":
                        row["adrh_population_line"] = None
                    self.assertEqual(project(row, keyed[key(row)]), row)
                with (first / f"{label}.csv").open(encoding="utf-8-sig", newline="") as stream:
                    exported = list(csv.DictReader(stream, delimiter=";"))
                self.assertEqual(len(exported), len(actual))
                for row, item in zip(actual, exported):
                    self.assertEqual((item["serie"], item["ine"], item["periodo"]), key(row))
                    self.assertEqual((item["estado"], item["unidad"]), (row["availability"], row["unit"]))
                    self.assertEqual(item["marca_original"], row["primary"]["raw_token"] or "")
                    self.assertEqual(item["valor"], "" if row["value"] is None else str(row["value"]))
            self.assertEqual(read_json(first / "cobertura.json"),
                             sorted(read_json(expected / "cobertura.json"), key=lambda row: (row["series_id"], row["period"])))

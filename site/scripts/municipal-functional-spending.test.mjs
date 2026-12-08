import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { municipalities } from '../src/lib/data/municipalities.ts';

const directory = new URL('../dist/municipios/', import.meta.url);
const file = (code, filename) => readFile(new URL(code + '/' + filename, directory), 'utf8');
const path = 'observatorio/dinero-publico/';

test('functional levels independently reconcile to published expenditure for each municipality and exercise', async () => {
  const coverage = { 2022: 0, 2023: 0, 2024: 0 };
  for (const { code } of municipalities) {
    if (code === '12061') {
      const page = await file(code, 'index.html');
      assert.match(page, /no publica un desglose funcional/);
      await assert.rejects(file(code, path + 'gasto-funcional.json'), { code: 'ENOENT' });
      continue;
    }
    const [page, functionalJson, totalsJson] = await Promise.all([
      file(code, 'index.html'), file(code, path + 'gasto-funcional.json'), file(code, path + 'liquidacion.json'),
    ]);
    const cut = JSON.parse(functionalJson);
    const totals = JSON.parse(totalsJson);
    assert.equal(cut.perimetro, totals.perimetro);
    assert.match(page, /id="observatorio-gasto-funcional"/);
    for (const total of totals.observaciones) {
      const year = total.ejercicio;
      const rows = cut.observaciones.filter(row => row.ejercicio === year);
      assert.ok(rows.every(row => row.sha256_conprel === total.sha256_conprel));
      assert.ok(rows.every(row => row.archivo_conprel === total.archivo_conprel));
      if (total.gastos_eur === null) {
        assert.equal(rows.length, 1);
        assert.equal(rows[0].estado, 'Sin desglose publicado');
        assert.equal(rows[0].importe_eur, null);
        assert.equal(rows[0].porcentaje_gasto_total, null);
        continue;
      }
      coverage[year]++;
      const cents = euro => Math.round(euro * 100);
      assert.equal(new Set(rows.map(row => row.codigo)).size, rows.length);
      for (const level of ['área', 'política', 'grupo']) {
        const entries = rows.filter(row => row.nivel === level);
        assert.ok(entries.length > 0);
        assert.equal(entries.reduce((sum, row) => sum + cents(row.importe_eur), 0), cents(total.gastos_eur));
        assert.ok(entries.every(row => row.diferencia_total_menos_nivel_eur === 0));
      }
      for (const row of rows) {
        assert.equal(row.gasto_total_liquidado_eur, total.gastos_eur);
        assert.equal(row.porcentaje_gasto_total, 100 * cents(row.importe_eur) / cents(total.gastos_eur));
        if (row.codigo_padre !== null) assert.ok(rows.some(parent => parent.codigo === row.codigo_padre));
        if (rows.some(child => child.codigo_padre === row.codigo)) assert.equal(row.diferencia_categoria_menos_hijas_eur, 0);
      }
    }
  }
  assert.deepEqual(coverage, { 2022: 128, 2023: 133, 2024: 129 });
});

test('Castelló export retains official program codes, and functional downloads have real rows', async () => {
  const code = '12040';
  const json = JSON.parse(await file(code, path + 'gasto-funcional.json'));
  const areas = json.observaciones.filter(row => row.ejercicio === '2024' && row.nivel === 'área');
  assert.equal(areas.find(row => row.codigo === '1').importe_eur, 108251782.88);
  assert.equal(areas.find(row => row.codigo === '0').gasto_total_liquidado_eur, 227402114.15);
  assert.ok(json.observaciones.some(row => row.codigo === '011' && row.codigo_padre === '01'));
  const csv = await file(code, path + 'gasto-funcional.csv');
  assert.match(csv, /porcentaje_gasto_total/);
  assert.match(csv, /;2024;grupo;011;01;/);
  assert.equal(csv.trimEnd().split('\n').length, json.observaciones.length + 1);
});

test('small shares stay visible and the debt area is labelled as annual expenditure', async () => {
  const page = await file('12040', 'index.html');
  assert.match(page, /&lt;0,1\s%/);
  assert.match(page, /Gasto en deuda pública/);
  assert.match(page, /La deuda viva municipal mide el saldo pendiente al cierre/);
});

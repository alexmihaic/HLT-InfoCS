
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { municipalities } from '../src/lib/data/municipalities.ts';

const directory = new URL('../dist/municipios/', import.meta.url);
const file = (code, filename) => readFile(new URL(code + '/' + filename, directory), 'utf8');
const exportPath = 'observatorio/dinero-publico/series.';

test('finance covers the INE catalog, preserving debt precision and matching each denominator by year', async () => {
  for (const { code, name } of municipalities) {
    const [page, csv, raw, original] = await Promise.all([
      file(code, 'index.html'), file(code, exportPath + 'csv'), file(code, exportPath + 'json'),
      file(code, 'observatorio/series.json'),
    ]);
    const result = JSON.parse(raw);
    assert.deepEqual([result.ine, result.municipio], [code, name]);
    assert.deepEqual(result.observaciones.map(entry => entry.ejercicio), ['2022','2023','2024']);
    assert.ok(page.includes('id="observatorio-dinero-publico"'));
    assert.ok(page.includes('/' + code + '/' + exportPath + 'csv'));
    assert.match(csv, /fecha_poblacion/);
    const population = JSON.parse(original).observations.filter(row => row.series_id === 'poblacion');
    for (const row of result.observaciones) {
      const exercise = population.find(item => item.period === row.ejercicio);
      const denominator = exercise?.availability === 'directo' && exercise.value > 0 ? exercise.value : null;
      assert.equal(row.poblacion_ine, denominator);
      assert.equal(row.fecha_poblacion, row.ejercicio + '-01-01');
      assert.equal(row.deuda_eur, row.importe_origen_miles_eur * 1000);
      assert.equal(row.deuda_por_habitante_eur, denominator ? Math.round(row.deuda_eur * 100 / denominator) / 100 : null);
      assert.match(row.informe_hacienda, /https:\/\/www\.hacienda\.gob\.es\//);
    }
  }
});

test('Castelló and Palanques keep independently identifiable published readings and zero remains a value', async () => {
  for (const [code, amounts] of Object.entries({ 12040: [30573, 25746, 31168], 12087: [17, 13, 8], 12037: [0, 0, 0] })) {
    const result = JSON.parse(await file(code, exportPath + 'json'));
    assert.deepEqual(result.observaciones.map(row => row.importe_origen_miles_eur), amounts);
    if (code === '12037') assert.ok(result.observaciones.every(row => row.deuda_por_habitante_eur === 0));
  }
});

test('debt charts preserve lines and only fill when the axis starts at zero', async () => {
  for (const [code, areas] of [['12040', 0], ['12005', 4]]) {
    const page = await file(code, 'index.html');
    const start = page.indexOf('<section class="money group"');
    const end = page.indexOf('<section class="methodology surface-panel"', start);
    const section = page.slice(start, end);

    assert.equal((section.match(/<polyline class="trend"/g) ?? []).length, 4, code);
    assert.equal((section.match(/<polygon class="area"/g) ?? []).length, areas, code);
  }
});

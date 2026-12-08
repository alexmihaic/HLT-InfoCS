import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { municipalities } from '../src/lib/data/municipalities.ts';

const directory = new URL('../dist/municipios/', import.meta.url);
const file = (code, filename) => readFile(new URL(code + '/' + filename, directory), 'utf8');
const path = 'observatorio/vivienda/series.';

test('municipal housing retains coverage, provenance and original absences', async () => {
  const coverage = Object.fromEntries([
    ['alquiler-mensual', 0], ['alquiler-m2', 0], ['compraventas', 0],
    ['precio-compraventa', 0], ['viviendas-turisticas', 0], ['parque-residencial', 0],
  ]);
  for (const { code } of municipalities) {
    const [page, raw] = await Promise.all([file(code, 'index.html'), file(code, path + 'json')]);
    assert.match(page, /id="observatorio-vivienda"/);
    assert.ok(page.includes('/' + code + '/' + path + 'csv'));
    const dataset = JSON.parse(raw);
    assert.equal(dataset.ine, code);
    for (const id of Object.keys(coverage)) {
      const rows = dataset.observaciones.filter(row => row.indicador === id);
      assert.ok(rows.length);
      const latest = rows.at(-1);
      assert.match(latest.sha256_fuente, /^[0-9a-f]{64}$/);
      assert.match(latest.fuente, /^https:\/\//);
      if (latest.valor !== null) coverage[id]++;
    }
  }
  assert.deepEqual(coverage, {
    'alquiler-mensual': 54, 'alquiler-m2': 54, compraventas: 135,
    'precio-compraventa': 9, 'viviendas-turisticas': 135, 'parque-residencial': 135,
  });
});

test('Castelló and Palanques distinguish declared rent, sale price, counts and actual zero', async () => {
  const page = await file('12040', 'index.html');
  assert.match(page, /rentas de vivienda habitual que figuran en el IRPF\. Los precios actuales de los anuncios inmobiliarios son precios de oferta/);
  const castellon = JSON.parse(await file('12040', path + 'json'));
  const palanques = JSON.parse(await file('12087', path + 'json'));
  const last = (dataset, id) => dataset.observaciones.findLast(row => row.indicador === id);
  assert.deepEqual([last(castellon, 'alquiler-mensual').periodo, last(castellon, 'alquiler-mensual').valor], ['2024', 500]);
  assert.equal(last(castellon, 'alquiler-m2').valor.toFixed(2), '5.43');
  assert.equal(last(castellon, 'precio-compraventa').valor, 130696);
  assert.deepEqual([last(castellon, 'compraventas').periodo, last(castellon, 'compraventas').estado], ['2026-T2', 'provisional']);
  assert.equal(last(castellon, 'viviendas-turisticas').valor, 393);
  assert.equal(last(castellon, 'parque-residencial').valor, 91229);
  assert.equal(last(palanques, 'alquiler-mensual').valor, null);
  assert.equal(last(palanques, 'precio-compraventa').estado, 'sin_fila');
  assert.equal(last(palanques, 'compraventas').valor, 0);
  assert.equal(last(palanques, 'viviendas-turisticas').valor, 0);
  const csv = await file('12040', path + 'csv');
  assert.match(csv, /;alquiler-mensual;2024;500;/);
  assert.equal(csv.trimEnd().split('\n').length, castellon.observaciones.length + 1);
});

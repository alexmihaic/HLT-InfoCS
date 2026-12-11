import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { municipalities } from '../src/lib/data/municipalities.ts';
import { chartGeometry } from '../src/lib/presentation/statistics.ts';

const directory = new URL('../dist/municipios/', import.meta.url);
const file = (code, filename) => readFile(new URL(code + '/' + filename, directory), 'utf8');
const path = 'observatorio/actividad-empleo/series.';
const latest = (dataset, id) => dataset.observaciones.findLast(row => row.indicador === id);

test('activity and employment exports preserve real coverage, provenance and official periods', async () => {
  const coverage = { 'afiliacion-tgss': 0, autonomos: 0, 'afiliados-residencia': 0, contratos: 0, empresas: 0 };
  for (const { code } of municipalities) {
    const [page, raw] = await Promise.all([file(code, 'index.html'), file(code, path + 'json')]);
    assert.match(page, /id="observatorio-actividad-empleo"/);
    assert.ok(page.includes('/' + code + '/' + path + 'csv'));
    const dataset = JSON.parse(raw);
    assert.equal(dataset.ine, code);
    for (const id of Object.keys(coverage)) {
      const row = latest(dataset, id);
      assert.match(row.sha256_fuente, /^[0-9a-f]{64}$/);
      assert.match(row.fuente, /^https:\/\//);
      if (row.valor !== null) coverage[id]++;
    }
  }
  assert.deepEqual(coverage, { 'afiliacion-tgss': 54, autonomos: 124, 'afiliados-residencia': 135, contratos: 101, empresas: 121 });
});

test('Castelló and small municipalities keep exact, suppressed, minimum, absent and zero values separate', async () => {
  const datasets = await Promise.all(['12040', '12087', '12097'].map(async code =>
    JSON.parse(await file(code, path + 'json'))));
  const [castello, palanques, sacanet] = datasets;
  assert.deepEqual(['afiliacion-tgss', 'autonomos', 'afiliados-residencia', 'contratos', 'empresas'].map(id =>
    latest(castello, id).valor), [107499, 11810, 71848, 5240, 12710]);
  assert.equal(latest(castello, 'afiliados-residencia').periodo, '2025-T4');
  assert.equal(latest(castello, 'contratos').periodo, '2026-11');
  assert.equal(latest(castello, 'paro-hombres-menores25').valor, 539);
  assert.equal(latest(castello, 'paro-total-fuente').valor, 12120);
  assert.deepEqual(['afiliacion-tgss', 'autonomos', 'contratos'].map(id => {
    const { valor, estado, marca_origen } = latest(palanques, id);
    return [valor, estado, marca_origen];
  }), [[null, 'cota', '>=9'], [null, 'suprimido', '<5'], [null, 'sin_dato', null]]);
  assert.equal(latest(palanques, 'empresas').marca_origen, '.');
  assert.equal(latest(sacanet, 'autonomos').valor, 0);
  const csv = await file('12040', path + 'csv');
  assert.match(csv, /;2026-10;107499;/);
});

test('trend lines break at a documented methodology change, even for adjacent years', () => {
  const point = (time, value, breakBefore = false) => ({
    time, value, period: String(time), shortPeriod: String(time), displayValue: String(value), state: 'Dato oficial', breakBefore,
  });
  const chart = chartGeometry([point(1, 21), point(13, 26), point(25, 30, true), point(37, 32)], 12);
  assert.deepEqual(chart.segments.map(segment => segment.map(row => row.value)), [[21, 26], [30, 32]]);
});

test('Castell de Cabres preserves the distinct sources for general unemployment and the breakdown', async () => {
  const [page, generalJson, breakdownJson] = await Promise.all([
    file('12037', 'index.html'), file('12037', 'observatorio/series.json'), file('12037', path + 'json'),
  ]);
  const general = JSON.parse(generalJson).observations.find(row =>
    row.series_id === 'paro-registrado' && row.period === '2026-10');
  const breakdown = JSON.parse(breakdownJson).observaciones.find(row =>
    row.indicador === 'paro-total-fuente' && row.periodo === '2026-10');
  assert.ok(general.source.url.startsWith('https://sede.sepe.gob.es/'));
  assert.ok(['directo', 'suprimido'].includes(general.availability));
  assert.equal(breakdown.valor, null);
  assert.equal(breakdown.estado, 'sin_dato');
  const november = latest(JSON.parse(breakdownJson), 'paro-total-fuente');
  assert.equal(november.periodo, '2026-11');
  assert.equal(november.valor, null);
  assert.equal(november.estado, 'suprimido');
  assert.equal(november.marca_origen, '<5');
  assert.match(november.fuente, /MUNI_CASTELLON_1126[.]xls$/);
  assert.match(page, /indicador general de paro registrado/);
  assert.match(page, /tiene su propia disponibilidad/);
});

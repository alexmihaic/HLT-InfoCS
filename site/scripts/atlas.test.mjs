import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { municipalities } from '../src/lib/data/municipalities.ts';
import { atlasClass } from '../src/lib/presentation/atlas.ts';
import geography from '../src/data/atlas-municipal.json' with { type: 'json' };

const atlas = new URL('../dist/atlas/', import.meta.url);
const json = async path => JSON.parse(await readFile(new URL(path, atlas), 'utf8'));
const get = id => json('datos/' + id + '.json');
const codes = municipalities.map(({ code }) => code).sort();

test('official geography and static alternative cover the same 135 municipal codes', async () => {
  const page = await readFile(new URL('index.html', atlas), 'utf8');
  assert.deepEqual(Object.keys(geography.features).sort(), codes);
  assert.deepEqual([...page.matchAll(/data-shape="(\d{5})"/g)].map(match => match[1]).sort(), codes);
  assert.deepEqual([...page.matchAll(/data-row="(\d{5})"/g)].map(match => match[1]).sort(), codes);
  for (const { d, center } of Object.values(geography.features)) {
    assert.match(d, /^M[\d., MZ]+Z$/);
    assert.ok(center.every((axis, i) => axis > 0 && axis < [geography.width, geography.height][i]));
  }
  assert.equal(geography.features['12040'].d.match(/M/g).length, 22);
  assert.match(page, /Obra derivada de BDLJE CC-BY 4\.0 ign\.es/);
  assert.match(page, /href="\/atlas\/" aria-current="page">Atlas/);
});

test('static atlas layers preserve the population series and publication states', async () => {
  const files = await readdir(new URL('datos/', atlas));
  assert.equal(files.length, 20);
  for (const filename of files) {
    const data = await json('datos/' + filename);
    assert.deepEqual(Object.keys(data.rows).sort(), codes);
    assert.ok(data.periods.every((period, i) => i === 0 || data.periods[i - 1] < period));
    assert.ok(Object.values(data.rows).every(rows => rows.length === data.periods.length));
    assert.ok(data.limits.every((limit, i) => i === 0 || data.limits[i - 1] < limit));
  }
  const population = await get('poblacion');
  for (const code of ['12040', '12135', '12123', '12037', '12087']) {
    const official = await json('../municipios/' + code + '/observatorio/series.json');
    for (const [i, period] of population.periods.entries()) {
      const row = official.observations.find(row => row.series_id === 'poblacion' && row.period === period);
      assert.equal(population.rows[code][i][0], row.value);
    }
  }
  for (const [id, code, period, expected, style] of [
    ['paro-registrado', '12037', '2026-10', [0, 'Dato directo'], 'zero'],
    ['autonomos', '12087', '2026-10', [null, 'Suprimido en origen', '<5'], 'suppressed'],
    ['afiliacion-tgss', '12087', '2026-10', [null, 'Mínimo publicado', '>=9'], 'minimum'],
    ['contratos', '12087', '2026-10', [null, 'Sin dato publicado'], 'missing'],
  ]) {
    const dataset = await get(id);
    const cell = dataset.rows[code][dataset.periods.indexOf(period)];
    assert.deepEqual(cell, expected);
    assert.equal(atlasClass(cell, dataset.limits), style);
  }
  assert.ok((await get('empresas')).periods.every(period => period >= '2023'));
});

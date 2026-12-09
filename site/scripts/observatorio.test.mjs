import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import snapshot from '../src/data/observatorio.json' with { type: 'json' };
import { municipalities } from '../src/lib/data/municipalities.ts';

const dist = new URL('../dist/municipios/', import.meta.url);
const file = (code, path) => readFile(new URL(`${code}/${path}`, dist), 'utf8');

test('all municipal pages expose both static downloads and the full official history', async () => {
  let history = 0;
  let cut = 0;
  for (const { code, name } of municipalities) {
    const [page, csv, raw] = await Promise.all([
      file(code, 'index.html'), file(code, 'observatorio/series.csv'), file(code, 'observatorio/series.json'),
    ]);
    const data = JSON.parse(raw);
    assert.deepEqual([data.geo_code, data.municipality], [code, name]);
    assert.match(data.generation, /^[a-f0-9]{64}$/);
    for (const format of ['csv', 'json']) assert.ok(page.includes(`href="/municipios/${code}/observatorio/series.${format}"`));
    assert.match(page, /Contexto socioeconómico/);
    assert.match(page, /Publicaciones con vínculo acreditado/);
    assert.match(page, /application\/rss\+xml/);
    assert.equal(new Set(data.observations.map(row => `${row.series_id}/${row.period}`)).size, data.observations.length);
    assert.equal(new Set(data.observations.map(row => row.series_id)).size, 4);
    assert.equal(csv.split('\n').length - 2, data.observations.length);
    assert.ok(!data.observations.some(row => row.source?.url.includes('comovaespana')));
    cut += data.observations.filter(row => row.in_cut).length;
    history += data.observations.length;
  }
  assert.equal(cut, 675);
  const projected = Object.values(snapshot.municipalities)
    .flatMap(series => Object.values(series)).reduce((count, rows) => count + rows.length, 0);
  assert.equal(history, projected);
});

test('official zeroes, suppressed counts and missing rent keep their published states', async () => {
  for (const [code, markers] of Object.entries({
    12040: ['188.045'], 12135: ['54.215'], 12087: ['Asignado por el INE'],
    12123: ['Sin dato', 'Celda sin dato'], 12037: ['Asignado por el INE'],
  })) {
    const html = await file(code, 'index.html');
    for (const marker of markers) assert.ok(html.includes(marker), `${code}: ${marker}`);
    const data = JSON.parse(await file(code, 'observatorio/series.json'));
    const sepe = data.observations.filter(row => row.series_id === 'paro-registrado');
    assert.deepEqual(sepe.map(row => [row.period, row.value, row.availability, row.raw_token]),
      snapshot.municipalities[code]['paro-registrado'].map(row => row.slice(0, 4)));
    for (const row of sepe) {
      assert.equal(row.unit, 'personas');
      if (row.availability === 'suprimido') assert.deepEqual([row.value, row.raw_token], [null, '<5']);
      if (row.value === 0) assert.equal(row.availability, 'directo');
    }
  }
});

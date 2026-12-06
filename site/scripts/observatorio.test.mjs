import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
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
  assert.equal(history, 10935);
});

test('suppression, missing rent and numeric zero stay distinct in the examples', async () => {
  for (const [code, expected] of Object.entries({
    12040: ['188.045', '12.152'], 12135: ['54.215', '3.126'],
    12087: ['&lt;5', 'Suprimido', 'Asignado por el INE'],
    12123: ['Sin dato', 'Celda sin dato'], 12037: ['Asignado por el INE'],
  })) {
    const html = await file(code, 'index.html');
    for (const marker of expected) assert.ok(html.includes(marker), `${code}: ${marker}`);
    const data = JSON.parse(await file(code, 'observatorio/series.json'));
    const sepe = data.observations.find(row => row.series_id === 'paro-registrado' && row.in_cut);
    if (code === '12087') assert.deepEqual([sepe.value, sepe.raw_token, sepe.availability], [null, '<5', 'suprimido']);
    if (code === '12037') {
      assert.match(html, /<strong(?: [^>]*)?>0<\/strong>/);
      assert.deepEqual([sepe.value, sepe.raw_token, sepe.availability], [0, '0', 'directo']);
    }
    assert.equal(sepe.unit, 'personas');
  }
});

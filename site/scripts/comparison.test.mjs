import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { comparisonSegments, comparisonRows, comparisonCsv, comparisonParams, firstFreeTone, selectionCodes, selectionTones } from '../src/lib/presentation/comparison.ts';

const site = new URL('../dist/', import.meta.url);
const read = path => readFile(new URL(path, site), 'utf8');
const readJson = async path => JSON.parse(await read(path));

test('comparison is reachable from Atlas and every municipal page template', async () => {
  const page = await read('comparador/index.html');
  assert.match(page, /<caption data-caption/);
  assert.match(page, /<caption data-history-caption/);
  assert.match(await read('atlas/index.html'), /href="\/comparador\/"/);
  for (const code of ['12040', '12037', '12135']) {
    assert.ok((await read('municipios/' + code + '/index.html')).includes('/comparador/?municipios=' + code));
  }
  assert.deepEqual(selectionCodes('12040,12040,invalid,12135,12037,12087,12123',
    new Set(['12040', '12135', '12037', '12087', '12123'])), ['12040', '12135', '12037', '12087']);
});

test('DIRCE keeps the historical 2022 data outside the post-change line and Atlas period list', async () => {
  const [comparison, atlas] = await Promise.all(['comparador/empresas.json', 'atlas/datos/empresas.json'].map(readJson));
  assert.ok(comparison.periods.includes('2022'));
  assert.ok(atlas.periods.every(period => period >= '2023'));
  assert.deepEqual(comparison.rows['12040'].slice(comparison.periods.indexOf('2023')), atlas.rows['12040']);
  const segments = comparisonSegments(comparison, '12040', { interval: 12, breaks: ['2023'] });
  assert.equal(segments[0].at(-1).period, '2022');
  assert.ok(segments.find(segment => segment[0].period === '2023'));
});

test('charts preserve gaps, zeros and assigned rents while exports keep exact states and markers', async () => {
  const data = {
    id: 'muestra', unit: 'personas', source: 'Fuente', sourceUrl: 'https://example.org',
    periods: ['2022-01', '2022-02', '2022-03', '2022-04', '2022-05', '2022-07', '2022-08'],
    rows: { '12040': [[0, 'Dato oficial'], [null, 'Suprimido en origen', '<5'], [2, 'Dato oficial'],
      [42, 'Asignado por el INE'], [null, 'Mínimo publicado', '>=9'], [3, 'Dato oficial'], [4, 'Dato oficial']] },
  };
  const rules = { interval: 1 };
  assert.deepEqual(comparisonSegments(data, '12040', rules).map(segment => segment.map(point => point.value)), [[0], [2], [3, 4]]);
  const rows = comparisonRows(data, [{ code: '12040', name: 'Castelló', variants: [] }], rules, '2022-01');
  assert.equal(rows[0].valor, 0);
  assert.equal(rows[0].periodo_seleccionado, true);
  assert.deepEqual([rows[1].valor, rows[1].marca_origen, rows[3].valor, rows[3].incluido_en_grafico], [null, '<5', 42, false]);
  assert.match(comparisonCsv(data, rows), /Suprimido en origen;<5;false/);
});

test('municipal colours survive removal, addition and a shared URL', () => {
  const tones = selectionTones(['12040', '12135', '12037'], null);
  tones.delete('12040');
  assert.equal(firstFreeTone(tones), 0);
  tones.set('12087', firstFreeTone(tones));
  const codes = ['12135', '12037', '12087'];
  const params = comparisonParams('poblacion', '2026', codes, tones);
  assert.deepEqual([...selectionTones(codes, params.get('colores')).values()], [1, 2, 0]);
  assert.deepEqual([...selectionTones(codes, '1,1,7').values()], [0, 1, 2]);
  assert.equal(comparisonParams('poblacion', '2026', codes, selectionTones(codes, null)).has('colores'), false);
});

test('Atlas and Comparador consume the same SEPE periods and values as the municipal downloads', async () => {
  const page = await read('comparador/index.html');
  assert.match(page, /"id":"paro-registrado"/);
  const dataset = await readJson('atlas/datos/paro-registrado.json');
  const towns = [
    { code: '12040', name: 'Castelló', variants: [] },
    { code: '12087', name: 'Palanques', variants: [] },
  ];
  const compared = comparisonRows(dataset, towns, { interval: 1 }, dataset.periods.at(-1));
  assert.equal(compared.length, towns.length * dataset.periods.length);
  for (const { code } of towns) {
    const data = await readJson(`municipios/${code}/observatorio/series.json`);
    const municipal = new Map(data.observations.filter(row => row.series_id === 'paro-registrado')
      .map(row => [row.period, row]));
    const csv = await read(`municipios/${code}/observatorio/series.csv`);
    for (const row of compared.filter(item => item.codigo_ine === code)) {
      const expected = municipal.get(row.periodo);
      assert.equal(row.valor, expected.value);
      assert.equal(row.marca_origen, expected.availability === 'suprimido' ? expected.raw_token : null);
      assert.ok(csv.includes(`;paro-registrado;${row.periodo};personas;${expected.value ?? ''};${expected.availability};`));
    }
    const current = [...municipal.values()].find(row => row.in_cut);
    assert.equal(dataset.periods.at(-1), current.period);
    const html = await read(`municipios/${code}/index.html`);
    assert.ok(html.includes('Paro registrado'));
    assert.ok(html.includes(current.value === null ? '&lt;5' : Intl.NumberFormat('es-ES').format(current.value)));
  }
});

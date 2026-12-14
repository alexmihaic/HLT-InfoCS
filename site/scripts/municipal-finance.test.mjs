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
    assert.deepEqual(result.observaciones.map(entry => entry.ejercicio), ['2022','2023','2024','2025']);
    assert.ok(page.includes('id="observatorio-dinero-publico"'));
    assert.ok(page.includes('/' + code + '/' + exportPath + 'csv'));
    assert.match(csv, /fecha_poblacion/);
    const population = JSON.parse(original).observations.filter(row => row.series_id === 'poblacion');
    for (const row of result.observaciones) {
      const exercise = population.find(item => item.period === row.ejercicio);
      const denominator = exercise?.availability === 'directo' && exercise.value > 0 ? exercise.value : null;
      assert.equal(row.poblacion_ine, denominator);
      assert.equal(row.fecha_poblacion, row.ejercicio + '-01-01');
      assert.equal(row.deuda_eur, Math.round(row.importe_origen_miles_eur * 100_000) / 100);
      assert.equal(row.deuda_por_habitante_eur, denominator ? Math.round(row.deuda_eur * 100 / denominator) / 100 : null);
      assert.match(row.informe_hacienda ?? row.archivo_hacienda, /https:\/\/www\.hacienda\.gob\.es\//);
      if (row.ejercicio === '2025') {
        assert.match(row.archivo_hacienda, /deuda-viva-ayuntamientos-202512\.xlsx$/);
        assert.equal(row.informe_hacienda, null);
        assert.equal(row.hoja_hacienda, 'Datos');
        assert.ok(row.fila_hoja_hacienda > 12);
        assert.match(row.sha256_hacienda, /^[a-f0-9]{64}$/);
      } else {
        assert.ok(Number.isInteger(row.importe_origen_miles_eur));
        assert.equal(row.archivo_hacienda, null);
      }
    }
  }
});

test('Castelló and Palanques keep independently identifiable published readings and zero remains a value', async () => {
  for (const [code, amounts] of Object.entries({ 12040: [30573, 25746, 31168, 35792.897], 12087: [17, 13, 8, 4.11928], 12037: [0, 0, 0, 0] })) {
    const result = JSON.parse(await file(code, exportPath + 'json'));
    assert.deepEqual(result.observaciones.map(row => row.importe_origen_miles_eur), amounts);
    if (code === '12040') {
      const current = result.observaciones.at(-1);
      assert.equal(current.poblacion_ine, 183711);
      assert.equal(current.deuda_eur, 35792897);
      assert.equal(current.fila_hoja_hacienda, 7777);
    }
    if (code === '12087') assert.equal(result.observaciones.at(-1).deuda_eur, 4119.28);
    if (code === '12037') assert.ok(result.observaciones.every(row => row.deuda_por_habitante_eur === 0));
  }
});

test('debt charts preserve lines and only fill when the axis starts at zero', async () => {
  for (const [code, areas] of [['12040', 0], ['12005', 4]]) {
    const page = await file(code, 'index.html');
    const start = page.indexOf('aria-labelledby="observatorio-dinero-publico"');
    const end = page.indexOf('aria-labelledby="observatorio-metodologia"', start);
    const liquidation = page.indexOf('aria-labelledby="observatorio-liquidacion"', start);
    const section = page.slice(start, liquidation < 0 ? end : Math.min(end, liquidation));

    assert.equal((section.match(/<polyline class="trend"/g) ?? []).length, 4, code);
    assert.equal((section.match(/<polygon class="area"/g) ?? []).length, areas, code);
  }
});

test('CONPREL liquidations preserve official totals, exercise denominators and missing years', async () => {
  const base = 'observatorio/dinero-publico/liquidacion.';
  const coverage = { 2022: 0, 2023: 0, 2024: 0 };
  const perResidentCoverage = { ...coverage };
  const missing = [];
  for (const { code } of municipalities) {
    const page = await file(code, 'index.html');
    if (code === '12061') {
      missing.push(code);
      await assert.rejects(file(code, base + 'json'), { code: 'ENOENT' });
      assert.match(page, /CONPREL no publica una liquidación/);
      assert.ok(!page.includes('id="indicator-ingresos-liquidados"'));
      continue;
    }
    const [csv, raw, original] = await Promise.all([
      file(code, base + 'csv'), file(code, base + 'json'), file(code, 'observatorio/series.json'),
    ]);
    const data = JSON.parse(raw);
    assert.equal(data.ine, code);
    assert.equal(data.perimetro, 'Presupuesto del ayuntamiento');
    assert.deepEqual(data.observaciones.map(row => row.ejercicio), ['2022', '2023', '2024']);
    const population = JSON.parse(original).observations.filter(row => row.series_id === 'poblacion');
    for (const row of data.observaciones) {
      const exercise = population.find(item => item.period === row.ejercicio);
      const denominator = exercise?.availability === 'directo' && exercise.value > 0 ? exercise.value : null;
      assert.equal(row.poblacion_ine, denominator);
      assert.equal(row.fecha_poblacion, row.ejercicio + '-01-01');
      assert.equal(row.gasto_por_habitante_eur, row.gastos_eur === null || denominator === null ? null
        : Math.round(row.gastos_eur * 100 / denominator) / 100);
      assert.equal(row.estado_gastos, row.gastos_eur === null ? 'Sin liquidación publicada' : 'Dato oficial');
      assert.equal(row.estado_ingresos, row.ingresos_eur === null ? 'Sin liquidación publicada' : 'Dato oficial');
      assert.match(row.sha256_conprel, /^[a-f0-9]{64}$/);
      assert.equal(row.archivo_conprel, 'Liquidaciones' + row.ejercicio + '.zip');
      assert.equal(new URL(row.fuente_liquidacion).searchParams.get('Ejercicio'), row.ejercicio);
      if (row.gastos_eur !== null && row.ingresos_eur !== null) coverage[row.ejercicio]++;
      if (row.gasto_por_habitante_eur !== null) perResidentCoverage[row.ejercicio]++;
    }
    if (code === '12040') {
      assert.deepEqual(data.observaciones.map(row => [row.ejercicio, row.ingresos_eur, row.gastos_eur]), [
        ['2022', 196304351.47, 185641631.13],
        ['2023', 219885634.88, 201776193.94],
        ['2024', 222853167.44, 227402114.15],
      ]);
      for (const row of data.observaciones.slice(1)) assert.equal(new URL(row.fuente_acta).hostname, 'www.castello.es');
    }
    if (code === '12134') {
      assert.equal(data.observaciones.at(-1).gastos_eur, null);
      assert.match(page, /Sin liquidación publicada/);
    }
    for (const id of ['ingresos-liquidados', 'gastos-liquidados', 'gasto-por-habitante']) {
      assert.ok(page.includes('id="indicator-' + id + '"'));
    }
    assert.match(csv, /gasto_por_habitante_eur/);
  }
  assert.deepEqual(missing, ['12061']);
  assert.deepEqual(coverage, { 2022: 128, 2023: 133, 2024: 129 });
  assert.deepEqual(perResidentCoverage, coverage);
});

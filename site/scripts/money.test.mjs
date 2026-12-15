// MONEY-01 · Explorador del dinero público municipal: modelo del gasto, comprobación y comparación.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { installViteImports } from './ts-loader.mjs';

installViteImports();
const spending = await import('../src/lib/money/spending.ts');
const { spendingCheck } = await import('../src/lib/money/check.ts');
const { townSpending, moneySummary } = await import('../src/lib/money/data.ts');
const { financeSeries } = await import('../src/lib/presentation/municipalFinance.ts');
const { buildSpendingYear, modeTexts, formatEuros, formatPercent, compareAreas, formatPoints, formatSpread, pointDifference, segmentWidth, isTiny } = spending;

const item = (code, cents, label = 'Cat ' + code) => ({ code, label, cents });
const year = (items, totalCents, population = 1000) => buildSpendingYear({ year: '2024', totalCents, population, items });

test('cada 100 € usa céntimos y total liquidado sin renormalizar; los niveles no se suman entre sí', () => {
  const view = year([item('1', 60_00), item('13', 25_00), item('131', 10_00), item('2', 30_00)], 100_00);
  assert.equal(view.nodes.get('1').share, 60);
  assert.ok(Math.abs(view.nodes.get('13').parentShare - 25 / 60 * 100) < 1e-9);
  assert.equal(view.nodes.get('131').parentShare, 40);
  // Suma de áreas 90 € de 100 €: se conserva la diferencia, no se escala a 100.
  assert.deepEqual(view.levelGaps, [10_00, 75_00, 90_00]);
  assert.deepEqual(view.proportional, { ok: true, remainderCents: 10_00 });
  assert.equal(modeTexts(view.nodes.get('1')).per100, '60,00 €');
  assert.equal(modeTexts(view.nodes.get('1')).percent, '60 %');
  assert.equal(modeTexts(view.nodes.get('1')).capita, '0,06 €');
});

test('importes negativos, totales nulos o cero y áreas que superan el total usan la alternativa tabular', () => {
  assert.equal(year([item('1', -5_00)], 100_00).proportional.ok, false);
  assert.match(year([item('1', 5_00)], null).proportional.reason, /denominador/);
  assert.equal(year([item('1', 5_00)], 0).proportional.ok, false);
  assert.match(year([item('1', 70_00), item('2', 50_00)], 100_00).proportional.reason, /supera/);
  assert.equal(year([], 100_00).proportional.ok, false);
  const noTotal = year([item('1', 5_00)], null);
  assert.equal(noTotal.nodes.get('1').share, null);
  assert.equal(modeTexts(noTotal.nodes.get('1')).percent, 'Sin gasto total válido');
  assert.equal(modeTexts(noTotal.nodes.get('1')).amount, '5,00 €');
});

test('una cantidad positiva inferior al redondeo sigue visible; un cero oficial no es una categoría ausente', () => {
  assert.equal(formatEuros(0.004), '<0,01 €');
  assert.equal(formatPercent(0.04), '<0,1 %');
  assert.equal(formatEuros(0), '0,00 €');
  assert.equal(segmentWidth(1, 1_000_000_000), 1e-7, 'la barra nunca amplía una magnitud real');
  assert.equal(segmentWidth(25, 100), 25);
  assert.ok(isTiny(0.2) && !isTiny(0.5) && !isTiny(0) && !isTiny(null));
  assert.equal(segmentWidth(0, 100), 0);
  const view = year([item('1', 99_999_99), item('2', 1), item('3', 0)], 100_000_00);
  assert.equal(modeTexts(view.nodes.get('2')).per100, '<0,01 €');
  assert.match(modeTexts(view.nodes.get('3')).amount, /cero oficial/);
  assert.equal(view.nodes.get('4'), undefined);
  assert.equal(modeTexts({ cents: null, share: null, perCapita: null }).amount, 'Sin importe publicado');
});

test('sin padrón compatible no hay euros por habitante; una descendiente sin su superior conserva su lugar', () => {
  assert.equal(year([item('1', 5_00)], 10_00, null).nodes.get('1').perCapita, null);
  assert.equal(modeTexts(year([item('1', 5_00)], 10_00, 0).nodes.get('1')).capita, 'Sin padrón compatible');
  const orphan = year([item('131', 5_00)], 10_00);
  assert.equal(orphan.nodes.get('1').cents, null);
  assert.equal(orphan.areas[0].children[0].children[0].code, '131');
  // La categoría superior sin importe no genera porcentaje respecto a ella.
  assert.equal(orphan.nodes.get('131').parentShare, null);
  assert.equal(year([item('1', 5_00), item('13', 9_00)], 20_00).nodes.get('13').parentShare, null);
});

test('comparación: mismas áreas por código, ausencias sin cero y diferencias en puntos porcentuales', () => {
  const a = year([item('1', 50_00), item('2', 50_00)], 100_00), b = year([item('1', 20_00)], 100_00);
  const rows = compareAreas([{ code: 'A', name: 'A', year: a }, { code: 'B', name: 'B', year: b }, { code: 'C', name: 'C', year: null }]);
  assert.deepEqual(rows.map(row => row.code), ['1', '2']);
  assert.equal(rows[1].cells.get('B').cents, null);
  assert.equal(rows[0].cells.get('C').cents, null);
  assert.equal(pointDifference(50, 20), 30);
  assert.equal(formatPoints(30), '+30 p. p.');
  assert.equal(pointDifference(null, 20), null);
  assert.equal(formatSpread(-7.46), '7,5 p. p.');
});

test('«Comprobar el gasto» solo muestra lo conservado: huella, denominador, fórmula y sin fechas de fila inventadas', () => {
  const base = { code: '12040', name: 'Castelló de la Plana/Castellón de la Plana', classification: 'https://www.boe.es/x', consulted: '2026-12-06',
    exports: [{ label: 'Gasto por finalidad', href: '/municipios/12040/observatorio/dinero-publico/gasto-funcional.json' }],
    year: { year: '2024', totalCents: 100_00, population: 50, populationSource: 'https://www.ine.es/p', file: 'Liquidaciones2024.zip', sha256: 'a'.repeat(64), source: 'https://h.es/f' } };
  const check = spendingCheck({ ...base, item: { code: '13', label: 'Seguridad', cents: 20_00, parentCode: '1', parentLabel: 'Servicios', parentCents: 40_00 } });
  assert.match(check.derivation.formula, /100 × importe de la categoría \/ gasto total liquidado = 20\s?%/);
  assert.match(check.derivation.formula, /habitantes = 0,40/);
  assert.match(check.derivation.formula, /categoría superior .* = 50\s?%/);
  const facts = check.subjects[0].essential.map(f => f.label);
  for (const label of ['Ejercicio', 'Nivel', 'Código y denominación oficial', 'Fichero CONPREL conservado', 'Clasificación oficial', 'Categoría superior']) assert.ok(facts.includes(label), label);
  assert.ok(check.subjects[0].technical.some(f => f.label === 'SHA-256 del original' && f.value === 'a'.repeat(64)));
  assert.ok(check.subjects[0].missing.includes('la fila original del fichero'));
  assert.ok(!JSON.stringify(check).includes('Consultado el'), 'no inventa fechas de consulta específicas');
  const absent = spendingCheck({ ...base, item: { code: '0', label: 'Deuda', cents: null, parentCode: null, parentLabel: null, parentCents: null } });
  assert.match(absent.subjects[0].warnings[0], /no equivale a cero/);
  assert.equal(absent.derivation, null);
  const zero = spendingCheck({ ...base, item: { code: '0', label: 'Deuda', cents: 0, parentCode: null, parentLabel: null, parentCents: null } });
  assert.match(zero.subjects[0].warnings[0], /cero publicado/);
});

test('Castelló: volumen y desglose coherentes con la liquidación; niveles sin sumar', () => {
  const { years } = townSpending('12040', 'Castelló de la Plana');
  const y = years.find(entry => entry.view.year === '2024').view;
  assert.equal(y.areas.length, 6);
  assert.equal(y.totalCents, 22_740_211_415);
  assert.ok(y.proportional.ok);
  assert.ok(y.areas.reduce((sum, area) => sum + area.cents, 0) <= y.totalCents);
  assert.ok(y.perCapitaTotal > 500 && y.perCapitaTotal < 5000);
  assert.ok([...y.nodes.values()].some(node => node.level === 2));
});

test('municipios pequeños y ejercicios parciales: Aín conserva áreas ausentes; Castell de Cabres no inventa importes', () => {
  const ain = townSpending('12002', 'Aín').years;
  const y2023 = ain.find(entry => entry.view.year === '2023').view, y2024 = ain.find(entry => entry.view.year === '2024').view;
  assert.ok(y2023.nodes.get('0').cents > 0);
  assert.equal(y2024.nodes.get('0'), undefined, 'área ausente en 2024: no es cero');
  assert.equal(y2024.nodes.get('1').cents, 8_244_775);
  const cabres = townSpending('12037', 'Castell de Cabres').years;
  for (const entry of cabres) for (const node of entry.view.nodes.values()) assert.ok(node.cents === null || Number.isSafeInteger(node.cents));
});

test('Forcall: sin liquidación CONPREL no hay desglose ni cifras de ingresos y gastos, pero la deuda sigue disponible', () => {
  const { years, hasBreakdown } = townSpending('12061', 'Forcall');
  assert.equal(hasBreakdown, false);
  assert.ok(years.every(entry => entry.view.areas.length === 0 && entry.view.proportional.ok === false));
  const summary = moneySummary('12061', 'Forcall');
  assert.equal(summary.latest, null);
  assert.ok(Number.isFinite(summary.debt.deuda_eur), 'la deuda se publica aunque no haya liquidación');
});

test('resumen económico: ejercicio propio por fase y deuda con la ruptura de precisión entre 2024 y 2025', () => {
  const summary = moneySummary('12040', 'Castelló de la Plana');
  assert.equal(summary.latest.ejercicio, '2024');
  assert.equal(summary.debt.ejercicio, '2025');
  const series = financeSeries('12040').find(item => item.id === 'deuda-viva');
  const last = series.history.at(-1), previous = series.history.at(-2);
  assert.equal(last.shortPeriod, '2025');
  assert.equal(last.breakBefore, true, 'la serie se interrumpe donde cambia la precisión del origen');
  assert.notEqual(previous.shortPeriod, '2025');
});

test('Onda y Vila-real se comparan por áreas del mismo ejercicio', () => {
  const [onda, vila] = [['12084', 'Onda'], ['12135', 'Vila-real']].map(([code, name]) =>
    townSpending(code, name).years.find(entry => entry.view.year === '2023').view);
  const rows = compareAreas([{ code: '12084', name: 'Onda', year: onda }, { code: '12135', name: 'Vila-real', year: vila }]);
  assert.ok(rows.length >= 5);
  assert.ok(rows.every(row => row.cells.size === 2));
});

test('compilación: la ficha ofrece las cuatro lecturas, el resumen, la evolución y el enlace a la comparación', async () => {
  const read = path => readFile(new URL('../dist/' + path, import.meta.url), 'utf8');
  const page = await read('municipios/12040/index.html');
  assert.match(page, /Resumen económico/);
  for (const mode of ['per100', 'amount', 'percent', 'capita']) assert.match(page, new RegExp('data-m="' + mode + '"'));
  assert.match(page, /role="img" aria-label="De cada 100 euros de gasto liquidado en 2024/);
  assert.match(page, /data-spending-data/);
  assert.doesNotMatch(page, /--w:0\.4(?!\d)/, 'sin anchos mínimos artificiales en la barra');
  assert.match(page, /\/comparador\/\?municipios=12040#gasto-funcional/);
  assert.match(page, /No se resta|InfoCs no resta ingresos y gastos/);
  const forcall = await read('municipios/12061/index.html');
  assert.match(forcall, /CONPREL no publica un desglose funcional para este ayuntamiento/);
  assert.doesNotMatch(forcall, /data-spending-data/);
  const dataset = JSON.parse(await read('comparador/gasto-funcional.json'));
  assert.ok(dataset.years['2024'].towns['12084'] && !dataset.years['2024'].towns['12061']);
  assert.match(await read('comparador/index.html'), /data-spending-compare/);
});

test('la barra conserva el ancho real: una parte inferior al 0,5 % se señala aparte y no se amplía', async () => {
  // 12001 · 2022: el área 0 supone un 0,451 % del gasto liquidado.
  const page = await readFile(new URL('../dist/municipios/12001/index.html', import.meta.url), 'utf8');
  const widths = [...page.matchAll(/class="seg[^"]*"[^>]*style="--w:([\d.e-]+)/g)].map(match => Number(match[1]));
  assert.ok(widths.length > 0 && widths.every(width => width >= 0.5), 'ningún segmento dibujado por debajo del umbral');
  assert.match(page, /Parte inferior al 0,5(&nbsp;| | )%, no visible en la barra/);
  assert.match(page, /class="[^"]*tiny[^"]*"/);
  assert.match(page, /de cada 100 euros de gasto liquidado en 2022:[^"]*0,45 € en Deuda pública/i);
});

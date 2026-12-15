// EXPLORE-01 · Explorador multicriterio. Casos sintéticos (fixtures) y reales (catálogo de DATA-01) claramente separados.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { installViteImports } from './ts-loader.mjs';

installViteImports();
const { catalogIndicators, statistics } = await import('../src/lib/catalog/index.ts');
const { createStatistics, describeCatalog } = await import('../src/lib/catalog/engine.ts');
const { municipalities } = await import('../src/lib/data/municipalities.ts');
const m = await import('../src/lib/explore/model.ts');
const { buildBulk, bulkProvider } = await import('../src/lib/explore/bulk.ts');
const { createGuard, createLoader } = await import('../src/lib/explore/async.ts');
const { presets } = await import('../src/lib/explore/presets.ts');

const cond = (indicator, op, a, extra = {}) => ({ indicator, metric: 'value', horizon: 1, period: '2024', op, a, b: null, ...extra });
const iv = (lo, hi, loClosed = true, hiClosed = true) => ({ lo, hi, loClosed, hiClosed });

// ---------- Sintéticos ----------
const provenance = { organization: 'Sintética', url: null, documentation: null, sha256: null, consultedAt: null, publishedAt: null, line: null, edition: 'Fixture' };
const obs = (indicator, municipality, period, value, availability = 'directo', extra = {}) =>
  ({ indicator, municipality, period, value, availability, raw: null, bound: null, unit: 'u', provenance, notes: [], ...extra });
const towns = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((n, i) => ({ code: '1200' + (i + 1), name: 'Pueblo ' + n, variants: ['Pueblo ' + n] }));
const base = (id, extra = {}) => ({
  id, name: 'Serie ' + id, description: '', category: 'Prueba', synonyms: [], preferredFor: [], kind: 'observado', measure: 'stock', unit: 'u', digits: 0,
  organization: 'Sintética', sourceUrl: 'https://example.org', frequency: 'anual', operations: ['value', 'series', 'compare', 'difference', 'change_abs', 'change_pct'],
  comparability: { group: id, rule: 'regla' }, discontinuities: [], formula: null, perCapita: null, note: null, distributions: [], breakdownOf: null,
  edition: { family: 'f', label: 'Fixture', consultedAt: null, preservedAt: null }, ...extra,
});
const rows = {
  'x|12001': [obs('x', '12001', '2023', 10), obs('x', '12001', '2024', 20)],
  'x|12002': [obs('x', '12002', '2023', 0, 'cero_oficial'), obs('x', '12002', '2024', 0, 'cero_oficial')],
  'x|12003': [obs('x', '12003', '2023', 4, 'suprimido', { bound: { op: '<', n: 5 }, raw: '<5' }), obs('x', '12003', '2024', null, 'suprimido', { bound: { op: '<', n: 5 }, raw: '<5' })],
  'x|12004': [obs('x', '12004', '2023', 8, 'minimo', { bound: { op: '>=', n: 8 }, raw: '>=8' }), obs('x', '12004', '2024', null, 'minimo', { bound: { op: '>=', n: 8 }, raw: '>=8' })],
  'x|12005': [obs('x', '12005', '2023', 7, 'asignado'), obs('x', '12005', '2024', 7, 'asignado')],
  'x|12006': [obs('x', '12006', '2023', 5, 'directo'), obs('x', '12006', '2024', null, 'ausente')],
  'x|12007': [obs('x', '12007', '2023', 3, 'provisional'), obs('x', '12007', '2024', 30, 'provisional')],
  // serie con ruptura en 2024
  'r|12001': [obs('r', '12001', '2022', 1), obs('r', '12001', '2023', 2), obs('r', '12001', '2024', 3)],
};
const synthDefs = describeCatalog([base('x'), base('r', { discontinuities: [{ before: '2024', kind: 'metodologica', reason: 'Cambio de método.' }] })], towns, { read: (id, code) => rows[id + '|' + code] ?? [] });
const synth = createStatistics({ municipalities: towns, indicators: synthDefs, provider: { read: (id, code) => rows[id + '|' + code] ?? [] } });
const verdicts = c => Object.fromEntries(m.evaluateQuery(synth, [c], towns).map(r => [r.code, r.verdict]));

test('[sintético] límites exactos de los operadores y valores cero', () => {
  assert.equal(m.decide(iv(20, 20), { op: 'gt', a: 20 }), 'fail');
  assert.equal(m.decide(iv(20, 20), { op: 'gte', a: 20 }), 'pass');
  assert.equal(m.decide(iv(20, 20), { op: 'lt', a: 20 }), 'fail');
  assert.equal(m.decide(iv(20, 20), { op: 'lte', a: 20 }), 'pass');
  assert.equal(m.decide(iv(20, 20), { op: 'eq', a: 20 }), 'pass');
  assert.equal(m.decide(iv(20, 20), { op: 'eq', a: 21 }), 'fail');
  assert.equal(m.decide(iv(20, 20), { op: 'between', a: 20, b: 20 }), 'pass');
  assert.equal(m.decide(iv(20, 20), { op: 'between', a: 20.0001, b: 30 }), 'fail');
  assert.equal(m.decide(iv(0, 0), { op: 'eq', a: 0 }), 'pass');
  assert.equal(m.decide(iv(0, 0), { op: 'gt', a: 0 }), 'fail');
  assert.equal(m.decide(iv(0, 0), { op: 'lte', a: 0 }), 'pass');
  const v = verdicts(cond('x', 'eq', 0));
  assert.equal(v['12002'], 'pass', 'un cero oficial es un valor, no una ausencia');
  assert.equal(v['12001'], 'fail');
});

test('[sintético] cotas: «<5» y «>=8» deciden solo lo que demuestran y se conservan como cota', () => {
  const lt = m.decide;
  const below5 = iv(-Infinity, 5, false, false), atLeast8 = iv(8, Infinity, true, false);
  assert.equal(lt(below5, { op: 'lt', a: 10 }), 'pass');
  assert.equal(lt(below5, { op: 'lt', a: 5 }), 'pass');
  assert.equal(lt(below5, { op: 'lte', a: 5 }), 'pass');
  assert.equal(lt(below5, { op: 'gt', a: 3 }), 'unknown');
  assert.equal(lt(below5, { op: 'gte', a: 5 }), 'fail');
  assert.equal(lt(below5, { op: 'eq', a: 7 }), 'fail');
  assert.equal(lt(below5, { op: 'eq', a: 2 }), 'unknown');
  assert.equal(lt(atLeast8, { op: 'gt', a: 7 }), 'pass');
  assert.equal(lt(atLeast8, { op: 'gte', a: 8 }), 'pass');
  assert.equal(lt(atLeast8, { op: 'gt', a: 8 }), 'unknown');
  assert.equal(lt(atLeast8, { op: 'lt', a: 8 }), 'fail');
  assert.equal(lt(atLeast8, { op: 'between', a: 1, b: 7 }), 'fail');
  assert.equal(lt(atLeast8, { op: 'between', a: 1, b: 20 }), 'unknown');
  const v = m.evaluateQuery(synth, [cond('x', 'lt', 10)], towns);
  assert.equal(v.find(r => r.code === '12003').verdict, 'pass');
  assert.equal(v.find(r => r.code === '12003').outcomes[0].viaBound, true);
  assert.equal(v.find(r => r.code === '12003').outcomes[0].sort, null, 'una cota no se convierte en valor exacto');
  assert.equal(v.find(r => r.code === '12004').verdict, 'unknown', '≥8 no demuestra que sea menor que 10');
  assert.equal(m.evaluateQuery(synth, [cond('x', 'lt', 8)], towns).find(r => r.code === '12004').verdict, 'fail');
  assert.equal(verdicts(cond('x', 'gt', 8))['12004'], 'unknown');
});

test('[sintético] renta asignada, provisional, ausente y periodo ausente son indeterminados y con motivo', () => {
  const r = m.evaluateQuery(synth, [cond('x', 'gte', 0)], towns);
  const by = code => r.find(item => item.code === code).outcomes[0];
  assert.equal(by('12005').verdict, 'unknown');
  assert.match(by('12005').reason, /asignado por el INE/);
  assert.equal(by('12007').verdict, 'unknown');
  assert.match(by('12007').reason, /provisional/i);
  assert.equal(by('12006').verdict, 'unknown');
  assert.match(by('12006').reason, /No se interpreta como cero/);
  const missing = m.evaluateQuery(synth, [cond('x', 'gte', 0, { period: '2031' })], towns);
  assert.ok(missing.every(item => item.verdict === 'unknown'));
  assert.match(missing[0].outcomes[0].reason, /no tiene el periodo 2031|2031/);
});

test('[sintético] una condición incumplida basta; todo indeterminado y sin resultados', () => {
  const both = m.evaluateQuery(synth, [cond('x', 'gt', 100, { period: '2023' }), cond('x', 'gte', 0)], towns);
  assert.equal(both.find(r => r.code === '12006').verdict, 'fail', 'fail + unknown → fail');
  assert.equal(both.find(r => r.code === '12005').verdict, 'unknown', 'unknown + unknown no se descarta');
  assert.equal(m.combine(['pass', 'unknown']), 'unknown');
  assert.equal(m.combine(['pass', 'pass']), 'pass');
  assert.equal(m.combine([]), 'unknown');
  const none = m.summarize(m.evaluateQuery(synth, [cond('x', 'gt', 1_000_000)], towns));
  assert.equal(none.counts.pass, 0);
  assert.equal(none.counts.pass + none.counts.fail + none.counts.unknown, towns.length);
});

test('[sintético] variaciones: usan las reglas del motor, no cruzan rupturas ni sustituyen periodos', () => {
  const pct = (indicator, period, horizon, op, a) => ({ ...cond(indicator, op, a), metric: 'change_pct', period, horizon });
  const growth = m.evaluateQuery(synth, [pct('x', '2024', 1, 'gte', 100)], towns);
  assert.equal(growth.find(r => r.code === '12001').verdict, 'pass');
  assert.equal(growth.find(r => r.code === '12001').outcomes[0].sort, 100);
  assert.equal(growth.find(r => r.code === '12002').verdict, 'unknown');
  assert.match(growth.find(r => r.code === '12002').outcomes[0].reason, /cero/);
  const crossed = m.evaluateQuery(synth, [pct('r', '2024', 1, 'gt', 0)], towns).find(r => r.code === '12001');
  assert.equal(crossed.verdict, 'unknown');
  assert.match(crossed.outcomes[0].reason, /ruptura/);
  const sameSide = m.evaluateQuery(synth, [{ ...pct('r', '2023', 1, 'gt', 0) }], towns).find(r => r.code === '12001');
  assert.equal(sameSide.verdict, 'pass');
  const absent = m.evaluateQuery(synth, [pct('x', '2024', 5, 'gt', 0)], towns)[0];
  assert.match(absent.outcomes[0].reason, /no consta entre los publicados/);
  assert.equal(m.startPeriod('2026-11', 1), '2025-11');
  assert.equal(m.startPeriod('2025-T4', 5), '2020-T4');
});

test('validación de condiciones y números', () => {
  const def = synthDefs[0];
  assert.equal(m.validateCondition(def, cond('x', 'gt', 1)), null);
  assert.match(m.validateCondition(def, cond('x', 'gt', NaN)), /número/);
  assert.match(m.validateCondition(def, cond('x', 'between', 5, { b: 1 })), /límite inferior/);
  assert.match(m.validateCondition(def, cond('x', 'gt', 1, { period: '1900' })), /periodo/);
  assert.match(m.validateCondition(def, cond('x', 'gt', 1, { metric: 'change_pct', horizon: 3 })), /1, 5 o 10/);
  assert.match(m.validateCondition(undefined, cond('x', 'gt', 1)), /desconocido/);
  assert.equal(m.parseNumber('1.234,5'), 1234.5);
  assert.equal(m.parseNumber('1234,5'), 1234.5);
  assert.equal(m.parseNumber('1234.5'), 1234.5);
  assert.equal(m.parseNumber('-3'), -3);
  assert.equal(m.parseNumber(''), null);
  assert.equal(m.parseNumber('12abc'), null);
});

test('URL: restaura condiciones, periodos y ordenación; descarta lo no válido', () => {
  const defs = new Map(synthDefs.map(d => [d.id, d]));
  const cs = [cond('x', 'between', 1, { b: 9, horizon: 0 }), { ...cond('x', 'gt', 2.5), metric: 'change_pct', horizon: 5 }];
  const params = m.queryParams(cs, { key: 'c1', direction: 'desc' }, 'unknown');
  const restored = m.parseQuery(params.toString(), defs);
  assert.deepEqual(restored.conditions, cs);
  assert.deepEqual(restored.sort, { key: 'c1', direction: 'desc' });
  assert.equal(restored.filter, 'unknown');
  assert.equal(m.queryParams(cs, { key: 'name', direction: 'asc' }, 'all').has('orden'), false);
  const reset = m.queryParams([{ ...cond('x', 'between', NaN, { b: NaN }) }], { key: 'name', direction: 'asc' }, 'all').toString();
  assert.ok(!/NaN/.test(reset), 'un valor reiniciado no aparece como NaN en la URL');
  assert.equal(m.parseQuery(reset, defs).conditions.length, 0);
  const bad = m.parseQuery('c=x~v~1900~0~gt~1&c=noexiste~v~2024~0~gt~1&c=basura&orden=c9:asc&ver=zzz', defs);
  assert.equal(bad.conditions.length, 0);
  assert.equal(bad.dropped.length, 3);
  assert.deepEqual(bad.sort, { key: 'name', direction: 'asc' });
  assert.equal(bad.filter, 'all');
  const many = m.parseQuery(Array.from({ length: 8 }, () => 'c=' + m.encodeCondition(cond('x', 'gt', 1))).join('&'), defs);
  assert.equal(many.conditions.length, m.maxConditions, 'límite de condiciones simultáneas');
});

test('ordenación por columna: sin valor exacto al final y sin puntuaciones globales', () => {
  const results = m.evaluateQuery(synth, [cond('x', 'gte', 0)], towns);
  const asc = m.sortResults(results, { key: 'c0', direction: 'asc' }).map(r => r.code);
  assert.deepEqual(asc.slice(0, 2), ['12002', '12001']);
  const desc = m.sortResults(results, { key: 'c0', direction: 'desc' }).map(r => r.code);
  assert.equal(desc[0], '12001');
  assert.ok(['12003', '12004', '12005', '12006', '12007'].includes(desc.at(-1)), 'sin valor exacto: al final en ambos sentidos');
  assert.ok(!('score' in results[0]) && !('rank' in results[0]));
});

test('cambios rápidos: la caché reutiliza, reintenta tras un fallo y solo la última petición presenta resultados', async () => {
  let calls = 0, fail = true;
  const loader = createLoader(async id => { calls++; if (fail) throw new Error('x'); return id; });
  await assert.rejects(loader.load('a'));
  fail = false;
  assert.equal(await loader.load('a'), 'a');
  await loader.load('a');
  assert.equal(calls, 2, 'una descarga fallida se reintenta y la válida se reutiliza');
  assert.equal(loader.stats.reused, 1);
  const guard = createGuard();
  const slow = guard.next();
  const fast = guard.next();
  assert.equal(guard.isCurrent(slow), false);
  assert.equal(guard.isCurrent(fast), true);
});

test('cambio de indicador o medida: se conserva el umbral compatible y se reinicia el que cambia de significado', () => {
  const [pop, rent, money, money2, pctDef] = ['poblacion', 'renta-media', 'deuda-viva', 'gastos-liquidados', 'empresas'].map(id => statistics.getIndicator(id));
  const c = { indicator: 'poblacion', metric: 'value', horizon: 1, period: '2026', op: 'between', a: 100, b: 900 };
  const toRent = m.switchIndicator(c, pop, rent, '2024');
  assert.equal(toRent.reset, true, 'habitantes → € por persona y año');
  assert.ok(Number.isNaN(toRent.condition.a) && Number.isNaN(toRent.condition.b));
  assert.equal(toRent.condition.op, 'between', 'el operador se conserva');
  assert.equal(toRent.condition.period, '2024');
  const sameUnit = m.switchIndicator({ ...c, indicator: 'deuda-viva', a: 5, b: 9 }, money, money2, '2024');
  assert.equal(sameUnit.reset, false, '€ → € conserva el valor');
  assert.equal(sameUnit.condition.a, 5);
  assert.equal(sameUnit.condition.b, 9);
  const eq = m.switchIndicator({ ...c, op: 'gt', b: null }, pop, rent, '2024');
  assert.equal(eq.condition.b, null);
  // Entre variaciones porcentuales de indicadores distintos el umbral sigue siendo un %.
  assert.equal(m.switchIndicator({ ...c, metric: 'change_pct', a: 2, b: 4 }, pop, pctDef, '2025').reset, false);
  // Cambiar de medida cambia el significado aunque la unidad coincida.
  const toPct = m.switchMetric(c, pop, 'change_pct');
  assert.equal(toPct.reset, true);
  assert.ok(Number.isNaN(toPct.condition.a));
  assert.equal(m.switchMetric({ ...c, op: 'eq', b: null }, pop, 'change_pct').condition.op, 'gte', 'una igualdad no tiene sentido en una variación porcentual');
  assert.equal(m.switchMetric({ ...c, metric: 'change_pct', a: 1, b: 2 }, pop, 'change_abs').reset, true);
  assert.equal(m.switchMetric(c, pop, 'value').reset, false);
  assert.match(m.validateCondition(pop, toRent.condition), /número/, 'un valor reiniciado impide evaluar hasta que se introduzca otro');
});

// ---------- Reales ----------
const real = (cs, only) => m.evaluateQuery(statistics, cs, only ?? municipalities);
const latest = id => statistics.getIndicator(id).coverage.latestPeriod;
const rc = (id, op, a, extra = {}) => ({ ...cond(id, op, a), period: extra.period ?? latest(id), ...extra });

test('[real] Forcall sin cobertura CONPREL: indeterminado en gasto por habitante, y no puede incumplir ni cumplir', () => {
  const forcall = municipalities.filter(t => t.code === '12061');
  const [r] = real([rc('gasto-por-habitante', 'lt', 1_000_000)], forcall);
  assert.equal(r.verdict, 'unknown');
  assert.match(r.outcomes[0].reason, /no figura en la fuente/);
  const [mixed] = real([rc('gasto-por-habitante', 'lt', 1_000_000), rc('poblacion', 'gt', 100_000)], forcall);
  assert.equal(mixed.verdict, 'fail', 'otra condición incumplida de manera acreditada lo descarta');
});

test('[real] renta asignada por el INE no se evalúa y el periodo sin cobertura no se sustituye', () => {
  const results = real([rc('renta-media', 'gte', 0)]);
  const assigned = results.filter(r => r.outcomes[0].availability === 'asignado');
  assert.ok(assigned.length > 0 && assigned.every(r => r.verdict === 'unknown' && /asignado por el INE/.test(r.outcomes[0].reason)));
  assert.ok(results.filter(r => r.verdict === 'pass').every(r => r.outcomes[0].availability === 'directo'));
});

test('[real] la ruptura de la deuda entre 2024 y 2025 impide la variación; 2022–2024 sí se calcula', () => {
  const across = real([{ ...rc('deuda-viva', 'gt', 0), metric: 'change_abs', horizon: 1 }]);
  assert.ok(across.every(r => r.verdict === 'unknown'));
  assert.match(across[0].outcomes[0].reason, /ruptura|Hacienda cambió/);
  const within = real([{ ...rc('deuda-viva', 'gte', 0, { period: '2024' }), metric: 'change_abs', horizon: 1 }]);
  assert.ok(within.some(r => r.verdict === 'pass') && within.some(r => r.outcomes[0].sort !== null));
});

test('[real] supresiones y mínimos de paro registrado deciden por la cota o quedan indeterminados', () => {
  const results = real([rc('paro-registrado', 'lt', 10)]);
  const bounded = results.filter(r => r.outcomes[0].viaBound);
  assert.ok(bounded.length > 0 && bounded.every(r => r.outcomes[0].sort === null));
  const strict = real([rc('paro-registrado', 'eq', 3)]);
  assert.ok(strict.filter(r => r.outcomes[0].viaBound).every(r => r.verdict !== 'pass'), 'una cota nunca prueba una igualdad');
});

test('[real] las consultas de ejemplo producen resultados reales y los tres resultados suman 135', () => {
  assert.equal(presets.length, 5);
  for (const preset of presets) {
    const cs = preset.conditions.map(p => ({ ...p, period: latest(p.indicator) }));
    for (const c of cs) assert.equal(m.validateCondition(statistics.getIndicator(c.indicator), c), null, preset.id);
    const { counts } = m.summarize(real(cs));
    assert.equal(counts.pass + counts.fail + counts.unknown, 135, preset.id);
    assert.ok(counts.pass > 0, preset.id + ' debe tener resultados reales');
  }
});

test('[real] periodos distintos entre condiciones se declaran explícitamente', () => {
  const cs = [rc('poblacion', 'gt', 0), rc('renta-media', 'gt', 0)];
  assert.equal(m.mixesPeriods(cs), true);
  assert.deepEqual(m.effectivePeriods(cs), [latest('poblacion'), latest('renta-media')]);
  assert.equal(m.mixesPeriods([rc('poblacion', 'gt', 0), rc('poblacion', 'lt', 1e9)]), false);
});

test('[real] los datos descargables por indicador reproducen exactamente el resultado del motor', () => {
  const defs = new Map(catalogIndicators.map(d => [d.id, d]));
  const ids = ['poblacion', 'renta-media', 'deuda-por-habitante', 'alquiler-mensual', 'alquiler-m2', 'empresas', 'afiliacion-tgss', 'gasto-por-habitante', 'paro-registrado'];
  const files = new Map(ids.map(id => {
    const def = defs.get(id);
    return [id, JSON.parse(JSON.stringify(buildBulk(def, municipalities, code => {
      const s = statistics.series(id, code, { includeUnpublished: true });
      return s.ok ? s.data.observations : [];
    })))];
  }));
  const viaBulk = createStatistics({ municipalities, indicators: catalogIndicators, provider: bulkProvider(defs, files) });
  const slim = result => result.map(r => ({ c: r.code, v: r.verdict, o: r.outcomes.map(o => [o.verdict, o.shown, o.sort, o.reason, o.viaBound]) }));
  for (const preset of presets) {
    const cs = preset.conditions.map(p => ({ ...p, period: latest(p.indicator) }));
    assert.deepEqual(slim(m.evaluateQuery(viaBulk, cs, municipalities)), slim(m.evaluateQuery(statistics, cs, municipalities)), preset.id);
  }
});

test('[real] la exportación coincide con la tabla y conserva estados, periodos, unidades y criterios', () => {
  const defs = new Map(catalogIndicators.map(d => [d.id, d]));
  const cs = presets[0].conditions.map(p => ({ ...p, period: latest(p.indicator) }));
  const results = real(cs);
  const json = m.exportJson(cs, results, defs);
  const { counts } = m.summarize(results);
  assert.deepEqual(json.resumen, { cumple: counts.pass, no_cumple: counts.fail, indeterminado: counts.unknown, municipios: 135 });
  assert.equal(json.municipios.length, 135);
  assert.equal(json.condiciones[0].unidad, 'habitantes');
  assert.equal(json.condiciones[1].periodo_inicial, m.startPeriod(latest('poblacion'), 5));
  assert.deepEqual(json.municipios.map(r => r.resultado).filter(v => v === 'pass').length, counts.pass);
  const csv = m.exportCsv(cs, results, defs);
  const lines = csv.trimEnd().split('\n');
  assert.equal(lines.length, 136);
  assert.ok(lines[0].startsWith('﻿ine;municipio;resultado;c1_condicion'));
  const castello = lines.find(l => l.startsWith('12040;'));
  assert.match(castello, /;fail;/);
});

test('[compilación] página, datos por indicador, mapa con 135 municipios y entrada de navegación', async () => {
  const read = path => readFile(new URL('../dist/' + path, import.meta.url), 'utf8');
  const page = await read('explorar/index.html');
  assert.equal([...page.matchAll(/data-shape="/g)].length, 135);
  assert.match(page, /Explorador estadístico/);
  assert.match(page, /Cumplen todas/);
  assert.match(await read('index.html'), /href="\/explorar\/"/);
  assert.equal((await readdir(new URL('../dist/explorar/datos/', import.meta.url))).length, catalogIndicators.length);
  const file = JSON.parse(await read('explorar/datos/poblacion.json'));
  assert.equal(Object.keys(file.towns).length, 135);
  assert.ok(Object.values(file.towns).every(cells => cells.length === file.periods.length));
  const size = (await read('explorar/datos/compraventas.json')).length;
  assert.ok(size < 250_000, 'el fichero más pesado de un indicador sigue siendo moderado: ' + size);
});

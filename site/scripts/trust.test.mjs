// TRUST-01 · «Comprobar esta cifra». Casos reales del catálogo de DATA-01: la referencia debe corresponder a la
// observación mostrada (no al último fichero de su familia) y no debe inventar metadatos ausentes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installViteImports } from './ts-loader.mjs';

installViteImports();
const { statistics: s, catalogIndicators } = await import('../src/lib/catalog/index.ts');
const { municipalities } = await import('../src/lib/data/municipalities.ts');
const { checkValue, checkChange, checkDifference, checkPoint } = await import('../src/lib/trust/model.ts');
const { atlasDataset } = await import('../src/lib/data/atlas.ts');
const { statisticsTime: observationTime } = await import('../src/lib/presentation/statistics.ts');
const must = value => { assert.ok(value, 'sin comprobación'); return value; };
const data = r => { assert.ok(r.ok, r.ok ? '' : r.issue.message); return r.data; };

/** Busca la primera observación real de un estado de disponibilidad. */
function find(state, predicate = () => true) {
  for (const def of catalogIndicators) for (const { code } of municipalities) {
    const o = data(s.series(def.id, code, { includeUnpublished: true })).observations.find(o => o.availability === state && predicate(o, def));
    if (o) return { def, code, o };
  }
  return null;
}
const code = name => data(s.resolveMunicipality(name)).municipality.code;

test('valor directo: procedencia completa de la observación mostrada', () => {
  const check = must(checkValue(s, 'poblacion', code('Castelló de la Plana'), '2023'));
  const [subject] = check.subjects;
  assert.equal(subject.availability.state, 'directo');
  assert.equal(subject.municipality.code, '12040');
  assert.match(subject.value, /personas/);
  // El Padrón acredita la fecha de conservación, no la de consulta: no se sustituye una por otra.
  assert.ok(subject.essential.some(f => f.label === 'Conservación del original' && /2026-12-\d\d/.test(f.value)));
  assert.ok(!subject.essential.some(f => f.label === 'Consulta acreditada'));
  assert.ok(subject.missing.includes('la fecha de consulta'));
  if (data(s.observation('poblacion', '12040', '2023')).provenance.sha256) assert.ok(subject.technical.some(f => f.label === 'SHA-256 del original' && /no es una verificación independiente/i.test(f.note)));
  else assert.ok(subject.missing.includes('la huella SHA-256'));
  assert.equal(check.complete, false);
  assert.ok(check.links.some(l => l.href === '/atlas/?indicador=poblacion&periodo=2023&municipio=12040'));
});

test('la referencia apunta al fichero del periodo, no al último de su familia', () => {
  const town = code('Onda');
  // Deuda: un fichero distinto por ejercicio; la huella debe ser la de ese ejercicio.
  const debt = s.getIndicator('deuda-viva');
  for (const period of debt.periods) {
    const o = data(s.observation('deuda-viva', town, period));
    const check = must(checkValue(s, 'deuda-viva', town, period));
    if (o.provenance.sha256) assert.ok(check.subjects[0].technical.some(f => f.label === 'SHA-256 del original' && f.value === o.provenance.sha256), 'deuda ' + period);
    else assert.ok(check.subjects[0].missing.includes('la huella SHA-256'), 'deuda ' + period + ': no se inventa la huella');
    assert.ok(check.subjects[0].technical.some(f => f.label === 'Referencia en el original' ), 'fila de la hoja ' + period);
  }
  const hashes = new Set(debt.periods.map(period => data(s.observation('deuda-viva', town, period)).provenance.sha256));
  assert.ok(hashes.size > 1, 'la familia tiene varios ficheros');
  // Población: un solo original para toda la serie; la referencia es la línea de ese periodo.
  const old = data(s.observation('poblacion', town, '2015'));
  const latest = data(s.observation('poblacion', town, s.getIndicator('poblacion').periods.at(-1)));
  assert.notEqual(old.provenance.line, latest.provenance.line);
  const check = must(checkValue(s, 'poblacion', town, '2015'));
  assert.ok(check.subjects[0].technical.some(f => f.value === 'Línea o fila ' + old.provenance.line));
});

test('cero oficial, supresión, mínimo, ausencia y sin fila no se convierten en cero', () => {
  for (const [state, pattern] of [
    ['cero_oficial', /cero publicado/], ['suprimido', /secreto estadístico/], ['minimo', /cota inferior/], ['ausente', /no equivale a cero/],
  ]) {
    const hit = find(state);
    if (!hit) continue;
    const check = must(checkValue(s, hit.def.id, hit.code, hit.o.period));
    assert.equal(check.subjects[0].availability.state, state, state);
    assert.ok(check.subjects[0].warnings.some(w => pattern.test(w)), state);
    if (state !== 'cero_oficial') assert.doesNotMatch(check.subjects[0].value, /^0(,0)? /, state);
  }
  const sup = find('suprimido');
  if (sup) assert.ok(!must(checkValue(s, sup.def.id, sup.code, sup.o.period)).subjects[0].raw, 'la marca ya está en el texto de la cifra: no se repite');
  const debtRaw = data(s.observation('deuda-viva', code('Onda'), '2022')).raw;
  if (debtRaw) assert.ok(must(checkValue(s, 'deuda-viva', code('Onda'), '2022')).subjects[0].raw, 'la marca informativa se conserva');
});

test('valor asignado, estimación, provisional y dato calculado se distinguen del dato directo', () => {
  for (const state of ['asignado', 'estimacion', 'provisional', 'calculado']) {
    const hit = find(state);
    if (!hit) continue;
    const check = must(checkValue(s, hit.def.id, hit.code, hit.o.period));
    const [subject] = check.subjects;
    assert.equal(subject.availability.state, state, state);
    // Una cifra calculada se explica con su fórmula; no necesita además la advertencia genérica.
    assert.equal(subject.warnings.length > 0, state !== 'calculado', state);
    if (state === 'calculado') { assert.ok(check.derivation, 'una cifra calculada muestra su fórmula'); assert.ok(check.derivation.inputs.length >= 2); }
  }
});

test('deuda y gasto por habitante muestran fórmula, entradas, periodos y procedencia de cada entrada', () => {
  const town = code('Vila-real');
  for (const id of ['deuda-por-habitante', 'gasto-por-habitante']) {
    const def = s.getIndicator(id);
    const period = def.periods.at(-1);
    const check = must(checkValue(s, id, town, period));
    assert.equal(check.derivation.formula, def.formula.expression);
    assert.equal(check.derivation.inputs.length, 2);
    for (const input of check.derivation.inputs) { assert.ok(input.organization && input.value !== 'Dato de entrada no disponible'); assert.ok(input.label.endsWith(def.formula.inputs.find(i => input.label.startsWith(s.getIndicator(i.indicator).name)).alignment), input.label); }
    assert.match(check.subjects[0].value, /€\/habitante|habitante/);
    assert.ok(check.derivation.limitations.length >= 2);
  }
});

test('variaciones y diferencias calculadas muestran ambos extremos y rechazan lo no comparable', () => {
  const town = code('Castelló de la Plana');
  const check = must(checkChange(s, 'poblacion', town, '2019', '2023'));
  assert.equal(check.subjects.length, 2);
  assert.deepEqual(check.subjects.map(x => x.role), ['Valor inicial', 'Valor final']);
  assert.match(check.derivation.formula, /valor final − valor inicial/);
  assert.equal(checkChange(s, 'empresas', town, '2022', '2024'), null, 'una ruptura metodológica impide el cálculo');
  const [a, b] = [code('Vila-real'), town];
  const diff = must(checkDifference(s, 'paro-registrado', a, b));
  assert.equal(diff.subjects.length, 2);
  assert.match(diff.derivation.formula, /valor de A − valor de B/);
});

test('procedencia incompleta: se declara lo que no consta, sin rellenarlo', () => {
  let incomplete = null;
  for (const def of catalogIndicators) for (const { code } of municipalities) {
    const o = data(s.series(def.id, code, { includeUnpublished: true })).observations.find(o => !o.provenance.sha256 || !o.provenance.url);
    if (o) { incomplete = { def, code, o }; break; }
  }
  assert.ok(incomplete, 'existe alguna observación con procedencia incompleta');
  const check = must(checkValue(s, incomplete.def.id, incomplete.code, incomplete.o.period));
  assert.equal(check.complete, false);
  assert.ok(check.subjects[0].missing.length > 0);
  assert.ok(!check.subjects[0].technical.some(f => f.label === 'SHA-256 del original'));
});

test('el observatorio identifica la observación por periodo y coincide con el Atlas', () => {
  
  const town = code('Onda');
  const def = s.getIndicator('paro-registrado');
  const atlas = atlasDataset(def.id);
  const shared = def.periods.filter(p => atlas.periods.includes(p));
  assert.ok(shared.length > 0, 'el Atlas y el catálogo comparten periodos');
  const period = shared.at(-1);
  const check = checkPoint(s, def.id, town, observationTime(period));
  assert.ok(check, 'hay comprobación para el último periodo');
  assert.equal(check.subjects[0].periodKey, period);
  const cell = atlas.rows[town][atlas.periods.indexOf(period)];
  assert.equal(cell[0], data(s.observation(def.id, town, period)).value, 'la cifra comprobada es la que pinta el Atlas');
});

test('las exportaciones de InfoCs no se presentan como distribuciones oficiales', () => {
  const check = must(checkValue(s, 'poblacion', '12040', '2023'));
  assert.ok(!check.subjects[0].essential.some(f => f.label === 'Distribución oficial'));
  for (const label of ['Distribución de InfoCs · Descarga municipal', 'Distribución de InfoCs · Atlas y Comparador']) {
    assert.ok(check.subjects[0].essential.some(f => f.label === label), label);
  }
});

test('la fecha de consulta se atribuye a la evidencia que la respalda', () => {
  // Empleo y vivienda: la fecha es de la colección consultada, no de cada observación.
  const emp = must(checkValue(s, 'afiliacion-tgss', '12040', s.getIndicator('afiliacion-tgss').periods.at(-1)));
  const [subject] = emp.subjects;
  assert.ok(!subject.essential.some(f => f.label === 'Consulta acreditada'));
  const collection = subject.essential.find(f => f.label === 'Colección consultada');
  assert.ok(collection && /Conjunto consultado el /.test(collection.value) && /no acreditada para esta observación/.test(collection.note ?? ''), JSON.stringify(collection));
  // Deuda: la fecha acompaña al fichero del ejercicio, sí es de la evidencia de la observación.
  const debt = must(checkValue(s, 'deuda-viva', '12005', '2022'));
  assert.ok(debt.subjects[0].essential.some(f => f.label === 'Consulta acreditada' && /Consultado el /.test(f.value)));
  assert.ok(!debt.subjects[0].essential.some(f => f.label === 'Colección consultada'));
});

test('la nota del indicador no repite la regla de comparabilidad ni el cálculo explicado', () => {
  const derived = must(checkValue(s, 'deuda-por-habitante', '12040', s.getIndicator('deuda-por-habitante').periods.at(-1)));
  assert.ok(!derived.warnings.some(w => w.label === 'Nota del indicador'), 'con derivación la nota se omite');
  const paro = must(checkValue(s, 'paro-registrado', '12040', s.getIndicator('paro-registrado').periods.at(-1)));
  assert.ok(paro.warnings.some(w => w.label === 'Nota del indicador'), 'la nota aporta información nueva');
});

test('todo el observatorio (mensual, trimestral y ejercicios) identifica su observación actual', () => {
  const toTime = p => { const [y, m] = p.split('-').map(Number); return y * 12 + (m ?? 1); };
  const town = '12040';
  const monthly = s.getIndicator('paro-registrado').periods.at(-1);
  assert.equal(checkPoint(s, 'paro-registrado', town, toTime(monthly)).subjects[0].periodKey, monthly);
  for (const id of ['afiliados-residencia', 'compraventas']) {
    const period = s.getIndicator(id).periods.at(-1);
    assert.equal(must(checkPoint(s, id, town, observationTime(period))).subjects[0].periodKey, period, id);
  }
});

test('cada observación comprobable responde y null cuando no existe', () => {
  assert.equal(checkValue(s, 'poblacion', '12040', '1800'), null);
  assert.equal(checkValue(s, 'no-existe', '12040'), null);
  assert.equal(checkPoint(s, 'poblacion', '12040', -1), null);
});

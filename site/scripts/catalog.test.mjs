import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { installViteImports } from './ts-loader.mjs';

installViteImports();
const { statistics: s, catalogIndicators, catalogFamilies, staticCatalog } = await import('../src/lib/catalog/index.ts');
const { atlasIndicators } = await import('../src/lib/data/atlas.ts');
const { employmentExport } = await import('../src/lib/data/municipalEmployment.ts');
const { housingIds } = await import('../src/lib/data/municipalHousing.ts');
const { comparisonIndicators } = await import('../src/lib/data/comparison.ts');
const { municipalities } = await import('../src/lib/data/municipalities.ts');

const dist = new URL('../dist/', import.meta.url);
const distJson = async path => JSON.parse(await readFile(new URL(path, dist), 'utf8'));
const town = name => { const r = s.resolveMunicipality(name); assert.ok(r.ok, name); return r.data.municipality.code; };
const data = result => { assert.ok(result.ok, result.ok ? '' : result.issue.message); return result.data; };
const issue = result => { assert.equal(result.ok, false, 'se esperaba un rechazo'); return result.issue; };
const all = id => municipalities.flatMap(({ code }) => data(s.series(id, code, { includeUnpublished: true })).observations);

test('el catálogo cubre todos los indicadores publicados', () => {
  const ids = new Set(catalogIndicators.map(({ id }) => id));
  assert.equal(ids.size, catalogIndicators.length);
  const published = [
    ...atlasIndicators.map(({ id }) => id),
    ...comparisonIndicators.map(({ id }) => id),
    ...employmentExport('12040', '').observaciones.map(row => row.indicador),
    ...housingIds,
    'gastos-liquidados', 'ingresos-liquidados', 'gasto-por-habitante', 'deuda-viva', 'deuda-por-habitante',
  ];
  for (const id of published) assert.ok(ids.has(id), 'falta en el catálogo: ' + id);
  assert.ok([...ids].filter(id => id.startsWith('gasto-funcional-')).length >= 5);
  for (const def of catalogIndicators) {
    assert.ok(def.name && def.description && def.synonyms.length && def.organization && def.sourceUrl.startsWith('https://'), def.id);
    assert.ok(def.periods.length && def.coverage.latestPeriod === def.periods.at(-1), def.id);
    assert.ok(def.distributions.length && catalogFamilies.some(f => f.id === def.edition.family), def.id);
    assert.ok(def.edition.label && def.comparability.group && def.availabilityStates.length, def.id);
  }
  for (const { id, category } of atlasIndicators) assert.equal(s.getIndicator(id).category, category, id);
});

test('periodos y rupturas del catálogo coinciden con los del Atlas y el Comparador', () => {
  for (const { id, interval, breaks = [] } of comparisonIndicators) {
    const def = s.getIndicator(id);
    const months = { mensual: 1, trimestral: 3, semestral: 6, anual: 12, puntual: null }[def.frequency];
    if (months !== null) assert.equal(months, interval, id);
    for (const before of breaks) assert.ok(def.discontinuities.some(d => d.before === before), id + ' ' + before);
  }
  assert.deepEqual(s.getIndicator('empresas').discontinuities.map(d => d.before), ['2023']);
  assert.deepEqual(s.getIndicator('viviendas-turisticas').discontinuities.map(d => d.before), ['2024-11']);
});

test('la representación estática compilada coincide con el catálogo en memoria y no duplica series', async () => {
  const built = await distJson('catalogo/indicadores.json');
  assert.deepEqual(built, JSON.parse(JSON.stringify(staticCatalog())));
  assert.equal(built.municipalities.count, 135);
  assert.ok(JSON.stringify(built).length < 400_000);
  assert.ok(built.indicators.every(def => !('observations' in def) && !('municipalities' in def)));
});

test('los municipios se resuelven por nombre, variante y código INE; los ambiguos se señalan', () => {
  for (const { code, name, variants } of municipalities) {
    assert.equal(data(s.resolveMunicipality(code)).municipality.code, code);
    for (const text of [name, ...variants]) {
      const r = s.resolveMunicipality(text);
      assert.ok(r.ok && r.data.municipality.code === code, text);
    }
  }
  assert.equal(town('CASTELLÓN de la plana'), '12040');
  assert.equal(town('vilareal'), '12135');
  assert.equal(issue(s.resolveMunicipality('Vila')).code, 'ambiguous_municipality');
  assert.equal(issue(s.resolveMunicipality('Valencia')).code, 'unknown_municipality');
  assert.equal(issue(s.resolveMunicipality('12999')).code, 'unknown_municipality');
});

test('los indicadores se resuelven por nombre y sinónimo; las magnitudes distintas no se confunden', () => {
  const id = text => data(s.resolveIndicator(text)).indicator.id;
  assert.equal(id('habitantes'), 'poblacion');
  assert.equal(id('paro registrado'), 'paro-registrado');
  assert.equal(id('deuda por habitante'), 'deuda-por-habitante');
  assert.equal(id('cuánto debe por habitante'), 'deuda-por-habitante');
  assert.equal(id('renta media'), 'renta-media');
  assert.equal(id('renta por hogar'), 'renta-hogar');
  assert.equal(id('pisos turísticos'), 'viviendas-turisticas');
  assert.equal(data(s.resolveIndicator('paro de hombres menores de 25 años')).indicator.id, 'paro-hombres-menores25');
  const ambiguous = issue(s.resolveIndicator('afiliados'));
  assert.equal(ambiguous.code, 'ambiguous_indicator');
  assert.deepEqual(ambiguous.details.map(d => d.id).sort(), ['afiliacion-tgss', 'afiliados-residencia']);
  assert.equal(issue(s.resolveIndicator('felicidad')).code, 'unknown_indicator');
});

test('caso: ¿cuántos habitantes tiene Morella?', () => {
  const { latest } = data(s.latest('poblacion', town('Morella')));
  assert.equal(latest.period, '2026');
  assert.equal(latest.availability, 'directo');
  assert.equal(typeof latest.value, 'number');
  assert.match(latest.provenance.url, /^https:\/\/www\.ine\.es\//);
});

test('caso: último paro registrado de Vila-real', () => {
  const { latest } = data(s.latest('paro-registrado', town('Vila-real')));
  assert.equal(latest.period, s.getIndicator('paro-registrado').coverage.latestPeriod);
  assert.equal(latest.unit, 'personas');
  assert.match(latest.provenance.organization, /^SEPE/);
});

test('caso: cambio de la población de Benicarló desde 2015', () => {
  const code = town('Benicarló');
  const change = data(s.change('poblacion', code, '2015'));
  assert.equal(change.from.period, '2015');
  assert.equal(change.to.period, '2026');
  assert.equal(change.absolute, change.to.value - change.from.value);
  assert.ok(Math.abs(change.percent - 100 * change.absolute / change.from.value) < 1e-9);
  const series = data(s.series('poblacion', code, { from: '2015' }));
  assert.equal(series.observations[0].period, '2015');
  assert.equal(series.segments.length, 1);
});

test('caso: diferencia de renta entre Onda y Nules', () => {
  const diff = data(s.difference('renta-media', town('Onda'), town('Nules')));
  assert.equal(diff.period, '2024');
  assert.equal(diff.absolute, diff.a.value - diff.b.value);
  assert.ok(diff.a.provenance.sha256 && diff.b.provenance.sha256);
});

test('caso: deuda por habitante de Castelló de la Plana respeta denominador y ejercicio', () => {
  const code = town('Castelló de la Plana');
  const obs = data(s.perCapita('deuda-viva', code));
  assert.equal(obs.indicator, 'deuda-por-habitante');
  assert.equal(obs.availability, 'calculado');
  const { inputs } = s.derivation(obs);
  const [debt, population] = inputs.map(input => input.observation);
  assert.equal(debt.period, obs.period);
  assert.equal(population.period, obs.period);
  assert.equal(population.indicator, 'poblacion');
  assert.equal(obs.value, Math.round(debt.value * 100 / population.value) / 100);
  // No existe un indicador por habitante de ingresos: se rechaza en lugar de improvisar un denominador.
  assert.equal(issue(s.perCapita('ingresos-liquidados', code)).code, 'not_derivable');
});

test('caso: indicadores con datos directos en un municipio pequeño y respaldo de una cifra', () => {
  const smallest = municipalities.map(({ code }) => [code, data(s.latest('poblacion', code)).latest.value])
    .sort((a, b) => a[1] - b[1])[0][0];
  const { indicators } = data(s.profile(smallest, { directOnly: true }));
  const full = data(s.profile(smallest)).indicators;
  assert.ok(indicators.length > 5 && indicators.length < full.length);
  assert.ok(indicators.every(item => item.directPeriods > 0));
  assert.ok(indicators.some(item => item.indicator === 'poblacion'));
  const proof = data(s.provenance('poblacion', smallest, '2026'));
  assert.ok(proof.provenance.sha256 && proof.edition.label && proof.distributions.some(d => d.path.includes(smallest)));
});

test('un valor suprimido no se convierte en cero ni admite variaciones', () => {
  const suppressed = all('paro-registrado').find(o => o.availability === 'suprimido');
  assert.ok(suppressed);
  assert.equal(suppressed.value, null);
  assert.deepEqual(suppressed.bound, { op: '<', n: 5 });
  const code = suppressed.municipality;
  const other = data(s.series('paro-registrado', code)).observations.find(o => o.value !== null && o.period < suppressed.period);
  if (other) assert.equal(issue(s.change('paro-registrado', code, other.period, suppressed.period)).code, 'value_unavailable');
  const segments = data(s.series('paro-registrado', code)).segments;
  assert.ok(segments.flat().every(o => o.value !== null));
  assert.ok(!segments.flat().some(o => o.period === suppressed.period));
});

test('los ceros oficiales se distinguen de ausencias y mínimos', () => {
  for (const id of ['contratos-agricultura', 'paro-mujeres-menores25', 'compraventas']) {
    for (const o of all(id)) {
      if (o.availability === 'cero_oficial') assert.equal(o.value, 0);
      if (['suprimido', 'minimo', 'ausente', 'sin_fila'].includes(o.availability)) assert.equal(o.value, null, id + ' ' + o.period);
    }
  }
  const zero = all('compraventas').find(o => o.availability === 'cero_oficial');
  assert.ok(zero, 'se esperaba algún cero oficial en las compraventas');
  const later = data(s.series('compraventas', zero.municipality)).observations.find(o => o.period > zero.period && o.value > 0);
  const result = s.change('compraventas', zero.municipality, zero.period, later.period);
  if (result.ok) assert.equal(result.data.percent, null);
  const minimum = all('afiliacion-tgss').find(o => o.availability === 'minimo');
  assert.ok(minimum && minimum.value === null && minimum.bound.op === '>=');
  assert.ok(all('empresas').some(o => o.availability === 'ausente' && o.raw === '.' && o.value === null));
});

test('los valores asignados por el INE no sustentan comparaciones ni variaciones', () => {
  const assigned = all('renta-media').filter(o => o.availability === 'asignado');
  assert.ok(assigned.length > 10);
  const target = assigned.find(o => o.period === '2020');
  assert.equal(issue(s.compare('renta-media', [target.municipality, town('Onda')], target.period)).code, 'incompatible_availability');
  assert.equal(issue(s.change('renta-media', target.municipality, target.period, '2024')).code, 'incompatible_availability');
  const segments = data(s.series('renta-media', target.municipality)).segments.flat();
  assert.ok(!segments.some(o => o.availability === 'asignado'));
});

test('las rupturas metodológicas impiden variaciones y cortan los tramos', () => {
  const code = town('Castelló de la Plana');
  assert.equal(issue(s.change('empresas', code, '2022', '2025')).code, 'discontinuity');
  assert.equal(data(s.change('empresas', code, '2023', '2025')).to.period, '2025');
  const series = data(s.series('empresas', code));
  assert.equal(series.segments.length, 2);
  assert.equal(series.segments[0].at(-1).period, '2022');
  assert.equal(series.segments[1][0].period, '2023');
  assert.equal(issue(s.change('deuda-viva', code, '2024', '2025')).code, 'discontinuity');
  assert.equal(data(s.change('deuda-viva', code, '2022', '2024')).absolute !== undefined, true);
});

test('los datos provisionales y los calendarios cambiados quedan fuera de las variaciones', () => {
  const code = town('Castelló de la Plana');
  assert.equal(s.getIndicator('compraventas').coverage.latestPeriod, '2026-T2');
  assert.equal(data(s.observation('compraventas', code, '2026-T2')).availability, 'provisional');
  assert.equal(issue(s.change('compraventas', code, '2025-T2', '2026-T2')).code, 'incompatible_availability');
  assert.equal(data(s.change('compraventas', code, '2024-T2', '2025-T2')).to.period, '2025-T2');
  assert.equal(issue(s.change('viviendas-turisticas', code, '2023-08', '2026-05')).code, 'discontinuity');
  assert.equal(issue(s.change('viviendas-turisticas', code, '2025-05', '2025-11')).code, 'sub_period_mismatch');
  assert.equal(data(s.change('viviendas-turisticas', code, '2025-05', '2026-05')).absolute !== undefined, true);
  assert.equal(issue(s.change('parque-residencial', code, '2021', '2021')).code, 'operation_not_allowed');
});

test('las distribuciones paralelas permanecen separadas', () => {
  const pairs = [
    ['paro-registrado', 'paro-total-fuente'],      // CSV frente a XLS del SEPE
    ['afiliacion-tgss', 'afiliados-residencia'],    // lugar de trabajo frente a residencia
    ['contratos', 'paro-total-fuente'],             // contratos frente a personas
    ['deuda-viva', 'gastos-liquidados'],            // magnitudes presupuestarias distintas
    ['ingresos-liquidados', 'gastos-liquidados'],
    ['empresas', 'empresa-industria'],
  ];
  for (const [a, b] of pairs) assert.equal(issue(s.checkCompatibility(a, b)).code, 'incompatible_indicators', a + ' / ' + b);
  assert.deepEqual(s.getIndicator('paro-registrado').breakdownOf, null);
  assert.equal(s.getIndicator('paro-mujeres-25a44').breakdownOf, 'paro-total-fuente');
  assert.ok(data(s.checkCompatibility('paro-hombres-25a44', 'paro-mujeres-25a44')).compatible);
  assert.equal(s.getIndicator('paro-registrado').comparability.group, 'paro-sepe-csv');
  assert.equal(s.getIndicator('paro-total-fuente').comparability.group, 'paro-sepe-xls');
});

test('la comparación elige el último periodo comparable y rechaza lo incompatible', () => {
  assert.equal(issue(s.compare('poblacion', [town('Morella')])).code, 'insufficient_municipalities');
  assert.equal(issue(s.compare('poblacion', [town('Morella'), town('Onda')], '2030')).code, 'unknown_period');
  assert.equal(issue(s.compare('paro-registrado', [town('Morella'), town('Onda')], '2026')).code, 'ambiguous_period');
  assert.equal(issue(s.series('poblacion', '99999')).code, 'unknown_municipality');
  const ranking = data(s.compare('poblacion', ['12040', '12135', '12080'], '2026')).ranking;
  assert.equal(ranking[0], '12040');
  assert.equal(ranking.at(-1), '12080');
});

test('el catálogo describe sus observaciones igual que las distribuciones públicas', async () => {
  for (const code of ['12040', '12080', '12135']) {
    const exported = await distJson(`municipios/${code}/observatorio/series.json`);
    for (const row of exported.observations) {
      const o = data(s.series(row.series_id, code, { includeUnpublished: true })).observations.find(x => x.period === row.period);
      assert.equal(o.value, row.value, `${code} ${row.series_id} ${row.period}`);
      if (row.availability === 'suprimido') assert.equal(o.availability, 'suprimido');
      if (row.source) assert.equal(o.provenance.sha256, row.source.sha256);
    }
    const work = await distJson(`municipios/${code}/observatorio/actividad-empleo/series.json`);
    for (const row of work.observaciones) {
      const o = s.series(row.indicador, code).data.observations.find(x => x.period === row.periodo);
      assert.equal(o.value, row.valor, `${code} ${row.indicador} ${row.periodo}`);
      assert.equal(o.raw, row.marca_origen);
      assert.equal(o.provenance.url, row.fuente);
    }
  }
});

test('el catálogo no deja de reflejar las rutas públicas existentes', async () => {
  for (const def of catalogIndicators) {
    for (const d of def.distributions.filter(item => item.path.includes('{ine}'))) {
      for (const format of d.formats) await readFile(new URL(d.path.replace('{ine}', '12040').slice(1) + format, dist));
    }
  }
});

test('una coincidencia por contención es una sugerencia, no una respuesta', () => {
  for (const text of ['último dato de paro registrado', 'paro de hombres en 2025', 'cuántos habitantes hay']) {
    const found = issue(s.resolveIndicator(text));
    assert.equal(found.code, 'indicator_suggestion', text);
    assert.ok(found.details.suggestions.length >= 1);
  }
  assert.equal(issue(s.resolveIndicator('paro de hombres en 2025')).details.suggestions.length, 3);
  assert.equal(issue(s.resolveIndicator('paro de hombres')).details.length, 3);
  assert.equal(data(s.resolveIndicator('Paro registrado')).indicator.id, 'paro-registrado');
});

test('la consulta acreditada no se sustituye por la fecha del fichero conservado', () => {
  const m17 = catalogFamilies.find(f => f.id === 'observatorio-m17');
  assert.equal(m17.consultedAt, '2026-12-10'); // solo la captura de paro tiene `checked_at`
  assert.notEqual(m17.consultedAt, m17.preservedAt);
  assert.match(m17.preservedAt, /^\d{4}-\d{2}-\d{2}$/);
  const { latest } = data(s.latest('poblacion', '12080'));
  assert.equal(latest.provenance.consultedAt, null);
  assert.match(latest.provenance.preservedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(s.getIndicator('poblacion').edition.consultedAt, null);
  assert.match(s.getIndicator('poblacion').edition.preservedAt, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(s.getIndicator('paro-registrado').edition.consultedAt, '2026-12-10');
  // Las familias con fecha de consulta propia la conservan.
  assert.match(catalogFamilies.find(f => f.id === 'vivienda').consultedAt, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(data(s.latest('contratos', '12040')).latest.provenance.consultedAt, /^\d{4}-\d{2}-\d{2}$/);
});

test('el último periodo distingue observación reciente, último valor numérico y último directo', () => {
  // Provisional: el valor numérico más reciente no es un dato directo.
  const sales = data(s.latest('compraventas', '12040'));
  assert.equal(sales.latest.period, '2026-T2');
  assert.equal(sales.latestWithValue.period, '2026-T2');
  assert.equal(sales.latestWithValue.availability, 'provisional');
  assert.equal(sales.latestDirect.period, '2026-T1');
  assert.ok(s.latest('compraventas', '12040').notes.some(n => n.includes('no es un dato directo')));
  // Suprimido: la observación reciente carece de valor y los otros dos retroceden.
  const code = all('paro-registrado').find(o => o.availability === 'suprimido' && o.period === s.getIndicator('paro-registrado').coverage.latestPeriod)?.municipality;
  assert.ok(code, 'se esperaba un municipio suprimido en el último periodo');
  const paro = data(s.latest('paro-registrado', code));
  assert.equal(paro.latest.availability, 'suprimido');
  assert.equal(paro.latest.value, null);
  assert.ok(!paro.latestWithValue || paro.latestWithValue.period < paro.latest.period);
  assert.ok(!paro.latestDirect || paro.latestDirect.period < paro.latest.period);
});

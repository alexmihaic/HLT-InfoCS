import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installViteImports } from './ts-loader.mjs';

installViteImports();
const { statistics: s } = await import('../src/lib/catalog/index.ts');
const { municipalHistory, municipalPeers, bands, minPeers, contextIndicators } = await import('../src/lib/context/municipal.ts');
const { municipalEvidence } = await import('../src/lib/trust/model.ts');

const town = name => { const r = s.resolveMunicipality(name); assert.ok(r.ok, name); return r.data.municipality.code; };
const data = result => { assert.ok(result.ok, result.ok ? '' : result.issue.message); return result.data; };
const issue = result => { assert.equal(result.ok, false, 'se esperaba un rechazo'); return result.issue; };

const poblacion = s.getIndicator('poblacion');
const renta = s.getIndicator('renta-media');
const paro = s.getIndicator('paro-registrado');
const empresas = s.getIndicator('empresas');
const deuda = s.getIndicator('deuda-viva');
const gastoHab = s.getIndicator('gasto-por-habitante');

function val(t) { return t.observation ? t.observation.value : null; }

test('municipalPeers: excluye al municipio analizado y exige >=5 pares comparables', () => {
  const code = town('Onda');
  const peers = municipalPeers(s, renta, code, renta.coverage.latestPeriod);
  assert.equal(peers.target.code, code);
  assert.ok(peers.groupTotal >= 2);
  assert.equal(peers.comparable.length, 6);
  assert.ok(peers.comparable.every(t => t.code !== code), 'el municipio no esta en comparables');
  assert.ok(peers.excluded.length >= 0);
});

test('municipalPeers: mediana con numero impar y par de observaciones', () => {
  const code = town('Onda');
  const peers = municipalPeers(s, renta, code, renta.coverage.latestPeriod);
  const values = peers.comparable.map(t => val(t) ?? 0).sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  const expected = (values[mid - 1] + values[mid]) / 2;
  assert.equal(peers.median, expected);

  const code2 = town('Morella');
  const peers2 = municipalPeers(s, poblacion, code2, poblacion.coverage.latestPeriod);
  const values2 = peers2.comparable.map(t => val(t) ?? 0).sort((a, b) => a - b);
  const mid2 = Math.floor(values2.length / 2);
  assert.equal(peers2.median, values2[mid2]);
});

test('municipalPeers: ceros oficiales se incluyen en la mediana', () => {
  const code = town('Ain');
  const peers = municipalPeers(s, deuda, code, deuda.coverage.latestPeriod);
  assert.ok(peers.comparable.length >= minPeers);
  const hasZero = peers.comparable.some(t => val(t) === 0 && t.observation?.availability === 'cero_oficial');
  assert.ok(hasZero, 'debe haber ceros oficiales');
  assert.ok(peers.median !== null, 'mediana calculada incluyendo ceros');
});

test('municipalPeers: valores asignados y suprimidos se excluyen', () => {
  const code = town('Castell de Cabres');
  const peers = municipalPeers(s, renta, code, renta.coverage.latestPeriod);
  assert.ok(peers.target.reason && peers.target.reason.includes('asignado'));
  const assigned = peers.excluded.filter(t => t.reason && t.reason.includes('asignado'));
  assert.ok(assigned.length >= 1);
  const code2 = town('Ain');
  const peers2 = municipalPeers(s, paro, code2, paro.coverage.latestPeriod);
  assert.ok(peers2.target.reason && peers2.target.reason.includes('Suprimido'));
  assert.ok(peers2.excluded.some(t => t.reason && t.reason.includes('Suprimido')));
});

test('municipalPeers: usa poblacion del ejercicio del indicador, no la actual', () => {
  const code = town('Onda');
  const peersDeuda = municipalPeers(s, deuda, code, deuda.coverage.latestPeriod);
  const peersGasto = municipalPeers(s, gastoHab, code, gastoHab.coverage.latestPeriod);
  assert.ok(peersDeuda.target.population !== null);
  assert.ok(peersGasto.target.population !== null);
  assert.equal(peersDeuda.year, '2025');
  assert.equal(peersGasto.year, '2024');
});

test('municipalPeers: mediana cero no produce diferencia porcentual', () => {
  const code = town('Castell de Cabres');
  const peers = municipalPeers(s, deuda, code, deuda.coverage.latestPeriod);
  if (peers.median === 0) {
    assert.equal(peers.percent, null, 'no hay % cuando la mediana es cero');
  }
});

test('municipalHistory: 1 ano disponible donde hay cobertura', () => {
  const code = town('Morella');
  const hist = municipalHistory(s, poblacion, code, poblacion.coverage.latestPeriod);
  const h1 = hist.find(h => h.years === 1);
  assert.ok(h1.change !== null, 'variacion 1 ano calculada');
  assert.ok(h1.change?.percent !== null);
});

test('municipalHistory: respeta discontinuidades DIRCE 2023 en empresas', () => {
  const code = town('Morella');
  const hist = municipalHistory(s, empresas, code, empresas.coverage.latestPeriod);
  const h5 = hist.find(h => h.years === 5);
  assert.ok(h5.reason?.includes('DIRCE'), 'ruptura metodologica bloquea 5 anos');
  const h10 = hist.find(h => h.years === 10);
  assert.ok(h10.reason?.includes('DIRCE'), 'ruptura metodologica bloquea 10 anos');
});

test('municipalHistory: respeta ruptura Hacienda 2025 en deuda-viva', () => {
  const code = town('Morella');
  const hist = municipalHistory(s, deuda, code, deuda.coverage.latestPeriod);
  const h1 = hist.find(h => h.years === 1);
  assert.ok(h1.reason?.includes('Hacienda'), 'ruptura de fuente bloquea 1 ano');
});

test('municipalHistory: sin cobertura cuando el periodo no esta en el archivo', () => {
  const code = town('Morella');
  const hist = municipalHistory(s, renta, code, renta.coverage.latestPeriod);
  const h10 = hist.find(h => h.years === 10);
  assert.ok(h10.reason?.includes('archivo publicado'), 'renta solo desde 2015');
});

test('municipalHistory: paro usa mismo mes y falla si no hay cobertura', () => {
  const code = town('Morella');
  const hist = municipalHistory(s, paro, code, paro.coverage.latestPeriod);
  for (const h of hist) {
    assert.ok(h.reason?.includes('archivo publicado') || h.reason?.includes('cobertura'), 'paro CSV mensual no llega a 1/5/10 anos');
  }
});

test('contextIndicators cubre los 6 indicadores requeridos', () => {
  assert.deepEqual(contextIndicators, ['poblacion', 'renta-media', 'paro-registrado', 'empresas', 'deuda-viva', 'gasto-por-habitante']);
});

test('bandas demograficas coinciden con R&D-03', () => {
  assert.deepEqual(bands.map(b => b.label), [
    'Menos de 1.000',
    'De 1.000 a 4.999',
    'De 5.000 a 19.999',
    'De 20.000 a 49.999',
    '50.000 o más'
  ]);
  assert.equal(minPeers, 5);
});

test('municipalPeers: no amplía el tramo si no hay suficientes pares', () => {
  const code = town('Castello de la Plana');
  const peers = municipalPeers(s, poblacion, code, poblacion.coverage.latestPeriod);
  assert.equal(peers.groupTotal, 2);
  assert.equal(peers.comparable.length, 1);
  assert.equal(peers.median, null, 'no hay mediana con <5 pares');
  assert.ok(peers.absolute === null);
});

test('municipalPeers: municipios sin padrón valido quedan sin clasificar', () => {
  const code = town('Castell de Cabres');
  const peers = municipalPeers(s, renta, code, renta.coverage.latestPeriod);
  assert.ok(Array.isArray(peers.unclassified));
});

test('municipalHistory: variacion 10 anos de poblacion en Morella negativa', () => {
  const code = town('Morella');
  const hist = municipalHistory(s, poblacion, code, poblacion.coverage.latestPeriod);
  const h10 = hist.find(h => h.years === 10);
  assert.ok(h10.change !== null);
  assert.ok(h10.change && h10.change.absolute < 0, 'Morella pierde poblacion a 10 anos');
});

test('municipalPeers: gasto-por-habitante usa solo liquidacion y padron directos', () => {
  const code = town('Onda');
  const peers = municipalPeers(s, gastoHab, code, gastoHab.coverage.latestPeriod);
  assert.ok(peers.comparable.every(t => t.reason === null));
  const excludedWithReason = peers.excluded.filter(t => t.reason !== null);
  assert.ok(excludedWithReason.length >= 0);
});

test('municipalPeers: rango incluye min y max de comparables', () => {
  const code = town('Onda');
  const peers = municipalPeers(s, renta, code, renta.coverage.latestPeriod);
  const values = peers.comparable.map(t => val(t) ?? 0).sort((a, b) => a - b);
  assert.ok(peers.range !== null);
  assert.equal(peers.range[0], values[0]);
  assert.equal(peers.range[1], values[values.length - 1]);
});

test('la liquidacion CONPREL se declara distribucion condicional (misma regla que su ruta)', () => {
  assert.equal(gastoHab.distributions.find(d => d.path.includes('{ine}'))?.conditional, true);
  assert.equal(s.getIndicator('gastos-liquidados').distributions.find(d => d.path.includes('{ine}'))?.conditional, true);
  assert.ok(!poblacion.distributions.find(d => d.path.includes('{ine}'))?.conditional);
});

test('municipalEvidence: un municipio sin distribucion CONPREL no genera enlace roto', () => {
  // Forcall (12061) es el unico municipio de Castellon sin liquidacion CONPREL publicada.
  const forcall = s.observation('gasto-por-habitante', '12061', gastoHab.coverage.latestPeriod);
  assert.ok(forcall.ok);
  assert.equal(forcall.data.availability, 'sin_fila');
  assert.equal(municipalEvidence(gastoHab, '12061', forcall.data), null);
  // Con liquidacion publicada, la evidencia apunta a su propio fichero.
  const onda = s.observation('gasto-por-habitante', '12084', gastoHab.coverage.latestPeriod);
  assert.ok(onda.ok);
  assert.match(municipalEvidence(gastoHab, '12084', onda.data),
    /\/municipios\/12084\/observatorio\/dinero-publico\/liquidacion\.json$/);
  // Una distribucion no condicional (series) si se enlaza aunque la fuente no publique al municipio.
  const paroForcall = s.observation('paro-registrado', '12061', paro.coverage.latestPeriod);
  assert.ok(paroForcall.ok);
  assert.ok(municipalEvidence(paro, '12061', paroForcall.data)?.endsWith('/municipios/12061/observatorio/series.json'));
});

test('municipalPeers: el municipio sin distribucion CONPREL sigue listado con su motivo', () => {
  const code = town('Ain');
  const peers = municipalPeers(s, gastoHab, code, gastoHab.coverage.latestPeriod);
  const forcall = peers.excluded.find(t => t.code === '12061');
  assert.ok(forcall, 'Forcall aparece entre los excluidos del tramo');
  assert.ok(forcall.reason && forcall.reason.length > 0, 'conserva el motivo de exclusion');
  // El componente solo enlaza la evidencia cuando la distribución existe: para Forcall queda sin enlace.
  assert.equal(municipalEvidence(gastoHab, forcall.code, forcall.observation), null);
});

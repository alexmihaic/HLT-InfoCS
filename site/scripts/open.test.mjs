// OPEN-01 · Contrato público de la API estática v1: equivalencia con DATA-01, estados, procedencia, reutilización y ejemplos.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { installViteImports } from './ts-loader.mjs';

installViteImports();
const { catalogIndicators, statistics } = await import('../src/lib/catalog/index.ts');
const { municipalities } = await import('../src/lib/data/municipalities.ts');
const open = await import('../src/lib/open/contract.ts');
const { examples } = await import('../src/lib/open/examples.ts');

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const api = path => dist + 'api/v1/' + path;
const readJson = path => JSON.parse(readFileSync(api(path), 'utf8'));
const mivauIds = ['alquiler-m2', 'alquiler-mensual', 'compraventas'];
const withheldIds = [...mivauIds, 'afiliacion-tgss', 'autonomos', 'ingresos-liquidados', 'gastos-liquidados', 'gasto-por-habitante',
  ...['0', '1', '2', '3', '4', '9'].map(area => `gasto-funcional-${area}`)];
const openDefs = catalogIndicators.filter(d => !withheldIds.includes(d.id));
const observed = (id, code) => {
  const def = catalogIndicators.find(d => d.id === id);
  return statistics.series(id, code, { includeUnpublished: true }).data.observations.filter(o => def.periods.includes(o.period));
};

test('el directorio describe 135 municipios, 46 indicadores y separa contrato y edición estadística', () => {
  const index = readJson('index.json');
  assert.equal(index.contract.name, 'infocs-statistical-api');
  assert.equal(index.contract.version, '1.0.0');
  assert.equal(index.contract.base, '/api/v1');
  assert.equal(index.counts.municipalities, 135);
  assert.equal(index.counts.indicators, 46);
  assert.equal(index.counts.indicators_open, 32);
  assert.equal(index.counts.indicators_withheld, 14);
  assert.equal(index.counts.change_events, 1755);
  assert.equal(index.counts.change_groups, 13);
  assert.ok(index.edition.statistical.length === 6 && index.edition.statistical.every(f => f.label && 'consulted_at' in f));
  assert.match(index.edition.note, /no es fecha de adquisición ni de publicación oficial/);
  assert.ok(!JSON.stringify(index).match(/generated_at|built_at|compiled_at/), 'la fecha de compilación no se publica como dato');
  assert.equal(readJson('municipalities.json').municipalities.length, 135);
  assert.equal(readJson('indicators.json').indicators.length, 46);
  assert.deepEqual(readJson('municipalities.json').municipalities.map(m => m.ine), municipalities.map(m => m.code));
});

test('los identificadores y códigos de DATA-01 e INE se conservan', () => {
  const list = readJson('indicators.json').indicators;
  assert.deepEqual(list.map(i => i.id), catalogIndicators.map(d => d.id));
  const poblacion = list.find(i => i.id === 'poblacion');
  for (const key of ['unit', 'periods', 'coverage', 'discontinuities', 'comparability', 'formula', 'edition', 'availabilityStates', 'frequency']) {
    assert.deepEqual(poblacion[key], catalogIndicators.find(d => d.id === 'poblacion')[key], key);
  }
  assert.ok(readJson('municipalities.json').municipalities.every(m => /^12\d{3}$/.test(m.ine)));
});

test('las observaciones por indicador equivalen exactamente a las del motor de DATA-01, con su procedencia', () => {
  for (const def of openDefs) {
    const file = readJson(`indicators/${def.id}/observations.json`);
    assert.equal(file.contract.version, '1.0.0');
    assert.deepEqual(file.periods, def.periods);
    assert.equal(Object.keys(file.towns).length, 135);
    for (const { code } of municipalities) {
      const expected = observed(def.id, code);
      const rows = file.towns[code];
      assert.equal(rows.length, expected.length, `${def.id} ${code}`);
      rows.forEach((row, i) => {
        const o = expected[i];
        assert.deepEqual(row.slice(0, 6), [o.period, o.value, o.availability, o.bound?.op ?? null, o.bound?.n ?? null, o.raw], `${def.id} ${code} ${o.period}`);
        const capture = file.captures[row[6]];
        assert.equal(capture.url, o.provenance.url);
        assert.equal(capture.sha256, o.provenance.sha256);
        assert.equal(capture.consulted_at, o.provenance.consultedAt);
        assert.equal(capture.published_at, o.provenance.publishedAt);
        assert.equal(capture.edition, o.provenance.edition);
        assert.equal(row[7], o.provenance.line);
      });
    }
  }
});

test('las observaciones por municipio coinciden con las del indicador y el CSV con el JSON', () => {
  for (const code of ['12040', '12061', '12002', '12037']) {
    const town = readJson(`municipalities/${code}.json`);
    assert.equal(town.municipality.ine, code);
    assert.deepEqual(Object.keys(town.series), openDefs.map(d => d.id));
    for (const def of openDefs.filter(d => ['poblacion', 'paro-registrado', 'renta-media', 'gasto-por-habitante'].includes(d.id))) {
      const fromIndicator = readJson(`indicators/${def.id}/observations.json`);
      const plain = (file, row) => [...row.slice(0, 6), file.captures[row[6]].sha256, row[7]];
      assert.deepEqual(town.series[def.id].map(row => plain(town, row)), fromIndicator.towns[code].map(row => plain(fromIndicator, row)), `${def.id} ${code}`);
    }
  }
  const csv = readFileSync(api('indicators/paro-registrado/observations.csv'), 'utf8').trimEnd().split('\n');
  const json = readJson('indicators/paro-registrado/observations.json');
  assert.equal(csv.length - 1, Object.values(json.towns).reduce((sum, rows) => sum + rows.length, 0));
  assert.equal(csv[0], open.csvColumns.join(','));
  assert.ok(!csv[0].startsWith('﻿'));
});

test('estados: cero oficial, ausente, asignado, estimación, supresión y mínimo se conservan sin convertirse en cifras', () => {
  const rows = (id) => Object.values(readJson(`indicators/${id}/observations.json`).towns).flat();
  const states = id => Object.groupBy(rows(id), r => r[2]);
  assert.ok(states('deuda-viva').cero_oficial?.length > 0 && states('deuda-viva').cero_oficial.every(r => r[1] === 0), 'cero oficial = 0');
  assert.ok(states('poblacion').ausente.every(r => r[1] === null), 'ausente = null, nunca 0');
  const renta = states('renta-media');
  assert.ok(renta.asignado?.length > 0, 'la renta asignada se conserva con su estado');
  assert.ok(renta.directo.length > 0 && renta.asignado.every(r => r[2] === 'asignado'));
  assert.ok(states('viviendas-turisticas').estimacion?.length > 0, 'estimación oficial etiquetada');
  const paro = states('paro-registrado');
  assert.ok(paro.suprimido.length > 0 && paro.suprimido.every(r => r[1] === null && r[3] === '<' && r[4] === 5 && r[5] === '<5'), 'supresión como cota «<5»');
  // TGSS no se redistribuye. Se verifica su semántica en DATA-01, sin cambiar el tratamiento de las cotas.
  const afiliacion = Object.groupBy(municipalities.flatMap(m => observed('afiliacion-tgss', m.code).map(o => open.rowOf(o, new open.CaptureTable()))), r => r[2]);
  assert.ok(afiliacion.minimo.length > 0 && afiliacion.minimo.every(r => r[1] === null), 'un mínimo nunca es una cifra exacta');
  assert.ok(afiliacion.minimo.some(r => r[3] === '>=' && typeof r[4] === 'number' && r[5] === '>=' + r[4]), 'mínimo con su cota «>=n» y su marca original');
  assert.equal(readJson('indicators.json').availability.provisional, 'Dato provisional');
  assert.ok(Object.keys(readJson('indicators.json').availability).length === 12);
});

test('las cifras derivadas conservan fórmula, estado «calculado» y procedencia', () => {
  for (const id of ['deuda-por-habitante']) {
    const indicator = readJson(`indicators/${id}.json`);
    assert.equal(indicator.kind, 'derivado');
    assert.ok(indicator.formula.expression && indicator.formula.inputs.length === 2, id);
    const file = readJson(`indicators/${id}/observations.json`);
    const valued = Object.values(file.towns).flat().filter(r => r[1] !== null);
    assert.ok(valued.length > 0 && valued.every(r => r[2] === 'calculado'), id);
    assert.ok(valued.every(r => file.captures[r[6]].edition && file.captures[r[6]].url && file.captures[r[6]].consulted_at), id + ' lleva procedencia (la huella solo consta si la fuente la tiene)');
  }
});

test('Forcall no tiene cobertura CONPREL: sin descargas condicionales y con «sin_fila», no con ceros', () => {
  const forcall = readJson('municipalities/12061.json');
  const ids = forcall.downloads.map(d => d.id);
  assert.ok(!ids.includes('liquidacion') && !ids.includes('gasto-funcional'));
  assert.ok(ids.includes('series'));
  const spending = observed('gastos-liquidados', '12061');
  assert.ok(spending.length > 0 && spending.every(o => o.value === null && o.availability === 'sin_fila'));
  const castello = readJson('municipalities/12040.json');
  assert.ok(['liquidacion', 'gasto-funcional'].every(id => !castello.downloads.some(d => d.id === id)));
  assert.ok(!('gastos-liquidados' in castello.series));
  for (const type of ['liquidacion', 'gasto-funcional']) {
    for (const ext of ['json', 'csv']) {
      const relative = `/observatorio/dinero-publico/${type}.${ext}`;
      assert.ok(existsSync(`${dist}municipios/12040${relative}`));
      assert.ok(!existsSync(`${dist}municipios/12061${relative}`));
    }
  }
});

test('las descargas que enlaza la API existen en la compilación', () => {
  for (const { code } of municipalities) {
    for (const d of readJson(`municipalities/${code}.json`).downloads) {
      for (const href of [d.json, d.csv]) {
        assert.ok(existsSync(dist + href.slice(1)), href);
        assert.match(href, /\/observatorio\/(?:series|dinero-publico\/series)\.(?:json|csv)$/);
      }
    }
  }
});

test('rupturas metodológicas y de fuente se publican en el indicador', () => {
  const debt = readJson('indicators/deuda-viva.json');
  assert.ok(debt.discontinuities.some(d => d.before === '2025' && d.kind === 'fuente' && d.reason.length > 20));
  const companies = readJson('indicators/empresas.json');
  assert.ok(companies.discontinuities.length > 0);
  assert.ok(readJson('indicators/poblacion.json').coverage.latestPeriod);
});

test('el historial publicado conserva los 1.755 eventos y 13 grupos con enlaces válidos', () => {
  const index = readJson('changes/index.json');
  assert.equal(index.group_count, 13);
  assert.equal(index.event_count, 1755);
  assert.equal(index.groups.reduce((sum, g) => sum + g.events, 0), 1755);
  const ids = new Set();
  let total = 0;
  for (const group of index.groups) {
    const file = JSON.parse(readFileSync(dist + group.links.events.slice(1), 'utf8'));
    assert.equal(file.events.length, group.events);
    for (const event of file.events) { assert.ok(!ids.has(event.id)); ids.add(event.id); assert.ok(event.after.provenance); }
    total += file.events.length;
    assert.ok(existsSync(dist + group.links.detail.slice(1) + 'index.html'), group.links.detail);
  }
  assert.equal(total, 1755);
  assert.match(index.note, /no la de publicación oficial/);
  const [header] = readFileSync(new URL('../src/data/statistical-history.jsonl', import.meta.url), 'utf8').split('\n');
  assert.equal(index.editions.length, JSON.parse(header).editions.length);
});

test('reutilización: exclusión de originales, observaciones y enlaces indirectos para todas las fuentes retenidas', () => {
  const sources = readJson('sources.json');
  assert.deepEqual(sources.withheld_indicators.map(i => i.id).sort(), [...withheldIds].sort());
  const definitions = readJson('indicators.json').indicators;
  const withheldPaths = new Set(catalogIndicators.filter(d => withheldIds.includes(d.id)).flatMap(d => d.distributions.map(d => d.path)));
  for (const d of definitions) assert.ok(d.distributions.every(dist => !withheldPaths.has(dist.path)), d.id);
  const blockedCaptures = /mivau\.gob\.es|transportes\.gob\.es|seg-social\.es|\/CONPREL\b/i;
  for (const { code } of municipalities) {
    const town = readJson(`municipalities/${code}.json`);
    assert.deepEqual(Object.keys(town.series), openDefs.map(d => d.id));
    assert.ok(!blockedCaptures.test(JSON.stringify(town.captures)), code);
    assert.deepEqual([...town.withheld_indicators].sort(), [...withheldIds].sort());
  }
  assert.ok(!blockedCaptures.test(JSON.stringify(sources.families.flatMap(f => f.captures))), 'capturas originales retenidas');
  for (const group of readJson('changes/index.json').groups) {
    assert.ok(!withheldIds.includes(group.indicator));
    assert.ok(!blockedCaptures.test(readFileSync(dist + group.links.events.slice(1), 'utf8')));
  }
  assert.ok(!blockedCaptures.test(JSON.stringify(readJson('changes/index.json'))));
  for (const id of withheldIds) {
    const indicator = readJson(`indicators/${id}.json`);
    assert.equal(indicator.access.status, 'withheld');
    assert.equal(indicator.links.observations_json, null);
    assert.equal(indicator.links.observations_csv, null);
    assert.equal(indicator.sourceUrl, null);
    assert.deepEqual(indicator.distributions, []);
    assert.equal(existsSync(api(`indicators/${id}/observations.json`)), false, id + ' no se redistribuye');
    assert.equal(existsSync(api(`indicators/${id}/observations.csv`)), false);
    for (const code of ['12040', '12084']) assert.ok(!(id in readJson(`municipalities/${code}.json`).series));
  }
  const reuse = sources.families.flatMap(f => f.reuse);
  assert.ok(reuse.some(r => r.organization.startsWith('Instituto Nacional') && r.license === 'CC BY 4.0' && r.conditions[0].url === 'https://www.ine.es/dyngs/AYU/index.htm?cid=125'));
  assert.ok(reuse.some(r => r.license === 'CC BY' && r.organization.includes('Valencià')));
  assert.ok(reuse.every(r => r.status === 'no_acreditada' ? r.license === null : r.conditions.length > 0));
  assert.equal(sources.own_transformations.status, 'sin_licencia_definida');
  assert.deepEqual(new Set(reuse.map(r => r.license)), new Set([null, 'CC BY', 'CC BY 4.0']));
  assert.ok(!/(CC0|MIT|Apache|dominio público|public domain)/i.test(JSON.stringify(readJson('index.json')) + sources.note + sources.own_transformations.statement), 'ninguna licencia inventada');
  assert.ok(!/BOP|bdns|boe\.es\/boe/i.test(JSON.stringify(sources.families.flatMap(f => f.captures))), 'sin documentos administrativos');
  assert.equal(definitions.filter(i => i.access.status === 'withheld').length, 14);
});

test('los enlaces del directorio, de los catálogos y de las plantillas existen y los tipos de contenido son los previstos', () => {
  const index = readJson('index.json');
  for (const resource of index.resources) assert.ok(existsSync(dist + resource.href.slice(1)), resource.href);
  assert.ok(existsSync(api('indicators/poblacion/observations.json')));
  for (const m of readJson('municipalities.json').municipalities) assert.ok(existsSync(dist + m.links.observations.slice(1)));
  for (const i of readJson('indicators.json').indicators) {
    assert.ok(existsSync(dist + i.links.self.slice(1)));
    if (i.access.status === 'open') for (const href of [i.links.observations_json, i.links.observations_csv]) assert.ok(existsSync(dist + href.slice(1)), href);
  }
  const types = new Set(open.apiResources().map(r => r.type));
  assert.deepEqual([...types].sort(), ['application/json', 'text/csv']);
  assert.ok(open.apiResources().every(r => /\.(json|csv)$/.test(r.path)), 'solo extensiones con tipo MIME conocido en el alojamiento');
  assert.equal(open.apiResources().length, readdirRecursive(dist + 'api/v1').length);
  const documentation = readFileSync(dist + 'fuentes/desarrolladores/index.html', 'utf8');
  assert.match(documentation, /API estática/);
  assert.match(documentation, /Acceso público no significa licencia abierta/);
  for (const id of mivauIds) assert.ok(!documentation.includes(`/atlas/datos/${id}.json`));
  assert.match(readFileSync(dist + 'fuentes/index.html', 'utf8'), /\/fuentes\/desarrolladores\//);
});

function readdirRecursive(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? readdirRecursive(dir + '/' + e.name) : [dir + '/' + e.name]);
}

test('tamaños: ningún recurso supera 2 MB y el conjunto es moderado', () => {
  const files = readdirRecursive(dist + 'api/v1');
  const sizes = files.map(f => statSync(f).size);
  assert.ok(Math.max(...sizes) < 2_000_000, 'mayor: ' + Math.max(...sizes));
  assert.ok(sizes.reduce((a, b) => a + b, 0) < 30_000_000, 'total: ' + sizes.reduce((a, b) => a + b, 0));
  assert.ok(statSync(api('index.json')).size < 20_000);
});

// ---- Ejemplos ejecutables ----
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const origin = 'https://infocs.hazlotuyo.pro';
const shimFetch = async url => {
  assert.ok(url.startsWith(origin + '/api/v1/'), url);
  const file = dist + url.slice(origin.length + 1);
  const text = readFileSync(file, 'utf8');
  return { ok: true, json: async () => JSON.parse(text), text: async () => text };
};
async function runJs(example) {
  const lines = [];
  await new AsyncFunction('fetch', 'console', example.code)(shimFetch, { log: (...args) => lines.push(args.map(a => typeof a === 'string' ? a : JSON.stringify(a)).join(' ')) });
  return lines;
}
function runPy(example) {
  const base = pathToFileURL(dist).href.replace(/\/$/, '') + '/api/v1';
  const code = example.code.replace('https://infocs.hazlotuyo.pro/api/v1', base);
  const result = spawnSync('python', ['-I', '-c', code], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim().split(/\r?\n/);
}
const byId = id => examples.find(e => e.id === id);

test('ejemplo JavaScript: municipios con menos de 1.000 habitantes coincide con el motor', async () => {
  const def = catalogIndicators.find(d => d.id === 'poblacion');
  const expected = municipalities.filter(({ code }) => { const last = observed('poblacion', code).at(-1); return last && last.availability === 'directo' && last.value < 1000; }).length;
  assert.deepEqual(await runJs(byId('js-pequenos')), [`${def.periods.at(-1)} ${expected}`]);
  assert.ok(expected > 50);
});

test('ejemplo JavaScript: supresiones y cotas se cuentan aparte', async () => {
  const period = catalogIndicators.find(d => d.id === 'paro-registrado').periods.at(-1);
  const count = { exact: 0, bounded: 0, other: 0 };
  for (const { code } of municipalities) {
    const o = observed('paro-registrado', code).find(x => x.period === period);
    if (!o) count.other++; else if (o.value !== null) count.exact++; else if (o.bound) count.bounded++; else count.other++;
  }
  assert.deepEqual(await runJs(byId('js-estados')), [`${period} ${JSON.stringify(count)}`]);
  assert.ok(count.bounded > 0);
});

test('ejemplo JavaScript: municipio con su captura y huella', async () => {
  const last = observed('poblacion', '12040').at(-1);
  assert.deepEqual(await runJs(byId('js-municipio')), [`Castelló de la Plana/Castellón de la Plana ${last.period} ${last.value} ${last.availability} ${last.provenance.sha256.slice(0, 12)}`]);
});

test('ejemplo Python: lectura del CSV y comparación entre municipios coinciden con el motor', () => {
  const rows = readFileSync(api('indicators/poblacion/observations.csv'), 'utf8').trimEnd().split('\n').length - 1;
  const last = observed('poblacion', '12040').at(-1);
  assert.deepEqual(runPy(byId('py-csv')), [`${rows} ${last.period} ${last.value} ${last.availability}`]);
  const period = catalogIndicators.find(d => d.id === 'renta-media').periods.at(-1);
  const expected = ['12084', '12135'].map(code => { const o = observed('renta-media', code).find(x => x.period === period); return `${code} ${period} ${o ? (o.value === null ? 'None' : o.value) : 'None'} ${o ? o.availability : 'sin fila'}`; });
  assert.deepEqual(runPy(byId('py-comparar')), expected);
});

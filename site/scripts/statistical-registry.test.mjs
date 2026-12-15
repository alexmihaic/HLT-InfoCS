// CHANGE-02 · registro de ediciones, regeneración del historial y RSS estadístico.
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { installViteImports } from './ts-loader.mjs';
import { rebuildHistory, families } from './statistical-history.mjs';
import { evaluateDeployment, serializeRegistry } from './statistical-registry.mjs';

installViteImports();
const { catalogIndicators } = await import('../src/lib/catalog/index.ts');
const { buildStatisticalFeeds } = await import('../src/lib/statisticalChanges/rss.ts');
const { groupStatisticalChanges } = await import('../src/lib/statisticalChanges/model.ts');

const sha = n => String(n).repeat(40).slice(0, 40);
const base = { deployments: [
  { id: '1', commit: sha(1), incorporatedAt: '2026-12-01T10:00:00Z' },
  { id: '2', commit: sha(2), incorporatedAt: '2026-12-02T10:00:00Z' },
], acquisitions: {}, annotations: [] };
const ok = [{ state: 'queued', created_at: '2026-12-03T09:59:00Z' }, { state: 'success', created_at: '2026-12-03T10:00:30Z' },
  { state: 'inactive', created_at: '2026-12-04T10:00:00Z' }];
const dep = (id, commit, environment = 'github-pages') => ({ id, sha: commit, environment });
// Árbol ficticio: blobs por commit y familia. Un commit sin entrada hereda el blob de la familia del anterior.
const trees = { [sha(1)]: 'a', [sha(2)]: 'b', [sha(3)]: 'b', [sha(4)]: 'c' };
const git = { isAncestor: (a, b) => b !== 'origin/main' || a !== sha(9),
  blobs: commit => Object.fromEntries(Object.keys(families).map(f => [f, f === 'vivienda' ? trees[commit] : 'fijo'])) };
const evaluate = (deployment, statuses = ok, registry = base) => evaluateDeployment({ registry, deployment, statuses, git });

test('una edición con cambios en las proyecciones se registra con fecha del primer estado satisfactorio', () => {
  const result = evaluate(dep('4', sha(4)));
  assert.equal(result.status, 'registrar');
  assert.deepEqual(result.entry, { id: '4', commit: sha(4), incorporatedAt: '2026-12-03T10:00:30Z', families: ['vivienda'] });
});

test('un registro repetido no modifica nada y una pareja contradictoria se rechaza', () => {
  assert.equal(evaluate(dep('2', sha(2))).status, 'ya-registrada');
  assert.equal(evaluate(dep('2', sha(4))).status, 'rechazada');
});

test('una edición sin cambios estadísticos (técnica, documental o administrativa) no se registra', () => {
  const result = evaluate(dep('3', sha(3)));
  assert.equal(result.status, 'tecnica');
  assert.equal(result.entry, undefined);
});

test('despliegues fallidos, en curso, sin publicar o de otro entorno se rechazan', () => {
  const failed = [{ state: 'in_progress', created_at: '2026-12-03T10:00:00Z' }, { state: 'failure', created_at: '2026-12-03T10:05:00Z' }];
  assert.match(evaluate(dep('4', sha(4)), failed).reason, /no satisfactorio/);
  assert.equal(evaluate(dep('4', sha(4)), [{ state: 'in_progress', created_at: '2026-12-03T10:00:00Z' }]).status, 'rechazada');
  assert.equal(evaluate(dep('4', sha(4)), []).status, 'rechazada');
  assert.match(evaluate(dep('5', sha(9))).reason, /origin\/main/);
  assert.equal(evaluate(dep('4', sha(4), 'preview')).status, 'rechazada');
});

test('una edición anterior a la última registrada o con fecha previa se rechaza', () => {
  const late = [{ state: 'success', created_at: '2026-12-01T12:00:00Z' }];
  assert.match(evaluate(dep('4', sha(4)), late).reason, /anterior/);
});

test('la serialización del registro es estable y conserva los datos', async () => {
  const text = (await readFile(new URL('./statistical-editions.json', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
  assert.equal(serializeRegistry(JSON.parse(text)), text);
  const added = serializeRegistry({ ...base, deployments: [...base.deployments, evaluate(dep('4', sha(4))).entry] });
  assert.deepEqual(JSON.parse(added).deployments.slice(0, 2), base.deployments);
  assert.equal(serializeRegistry(JSON.parse(added)), added);
});

// Regeneración con git y proyector sustituidos: una familia con una serie sintética.
const obs = (period, value) => ({ indicator: 'serie', municipality: '12040', period, value, availability: 'directo', unit: 'personas',
  method: 'm', raw: null, bound: null, notes: [], provenance: { organization: 'Sintética', url: 'https://example.org/', documentation: null,
    sha256: 'a'.repeat(64), consultedAt: null, consultedScope: 'fichero', publishedAt: null, edition: 'Sintética', line: 1 } });
const content = { [sha(1)]: [obs('2026-10', 20)], [sha(2)]: [obs('2026-10', 20), obs('2026-11', 22)], [sha(4)]: [obs('2026-10', 21), obs('2026-11', 22)] };

test('regeneración determinista e idempotente; una edición nueva conserva los eventos anteriores sin duplicados', () => {
  const sparse = { git: (...args) => args[0] === 'rev-parse'
    ? (args[1].includes('vivienda-municipal') ? trees[args[1].split(':')[0]] : 'fijo') : '' };
  const run = registry => rebuildHistory(registry, { git: sparse.git, project: (commit, changed) =>
    Object.fromEntries(changed.map(f => [f, f === 'vivienda' ? content[commit] : []])) });
  const first = run(base), again = run(structuredClone(base));
  assert.equal(first.body, again.body);
  const next = { ...base, deployments: [...base.deployments, evaluate(dep('4', sha(4))).entry] };
  const updated = run(next);
  const lines = body => body.trimEnd().split('\n').slice(1);
  assert.ok(lines(first.body).every(line => lines(updated.body).includes(line)), 'eventos previos conservados');
  const ids = lines(updated.body).map(line => JSON.parse(line).id);
  assert.equal(new Set(ids).size, ids.length);
  const added = lines(updated.body).map(line => JSON.parse(line)).filter(event => event.edition.startsWith('4-'));
  assert.deepEqual(added.map(event => [event.kind, event.period]), [['revision', '2026-10']]);
  assert.deepEqual(added[0].variation, { absolute: 1, percent: 5 });
  assert.equal(run(next).body, updated.body);
  assert.throws(() => run({ ...next, deployments: [...next.deployments.slice(0, 2), { ...next.deployments[2], families: ['deuda-hacienda'] }] }), /no coinciden/);
});

test('el RSS estadístico agrupa por edición, indicador y periodo, sin duplicados, con enlaces provinciales y municipales', () => {
  const def = catalogIndicators.find(item => item.kind !== 'derivado' && item.edition.family === 'observatorio-m17');
  const event = (code, kind, edition) => ({ id: ['stats-v1', edition, kind, def.id, code, '2026-11'].join('/'), kind, indicator: def.id, municipality: code,
    period: '2026-11', previousEdition: 'e0', edition, before: null, after: { ...obs('2026-11', 5), indicator: def.id }, variation: null });
  const events = [event('12040', 'nuevo_periodo', 'e1'), event('12027', 'nuevo_periodo', 'e1'), event('12040', 'revision', 'e2')];
  const groups = groupStatisticalChanges(events).map(({ id, events: rows }) => ({ id, def, period: '2026-11', kind: rows[0].kind,
    entries: rows.map(row => ({ town: { code: row.municipality, name: row.municipality }, event: row })),
    later: { incorporatedAt: rows[0].edition === 'e1' ? '2026-12-01T10:00:00Z' : '2026-12-05T10:00:00Z' } }));
  const feeds = new Map(buildStatisticalFeeds(groups, new URL('https://example.org/')).map(feed => [feed.path, feed.xml]));
  const province = feeds.get('/rss/estadisticas.xml');
  assert.equal(province.match(/<item>/g).length, 2);
  assert.match(province, /<guid isPermaLink="false">infocs:stats:e1--nuevo_periodo--/);
  assert.ok(province.indexOf('Revisión de valor') < province.indexOf('Nuevo periodo'), 'más reciente primero');
  assert.match(province, /2 municipios de 135 con cambios/);
  const town = feeds.get('/rss/estadisticas/municipios/12040.xml');
  assert.equal(town.match(/<item>/g).length, 2);
  assert.match(town, /\/cambios\/estadisticas\/e1--nuevo_periodo--[^<]*\/#municipio-12040</);
  assert.equal(feeds.get('/rss/estadisticas/municipios/12027.xml').match(/<item>/g).length, 1);
  assert.doesNotMatch(feeds.get('/rss/estadisticas/municipios/12002.xml'), /<item>/);
  assert.equal(feeds.size, 136);
});

test('la compilación publica los canales estadísticos y conserva los administrativos', async () => {
  const read = path => readFile(new URL('../dist/' + path, import.meta.url), 'utf8');
  const [, ...records] = (await readFile(new URL('../src/data/statistical-history.jsonl', import.meta.url), 'utf8')).trimEnd().split('\n');
  const groups = groupStatisticalChanges(records.map(JSON.parse));
  const province = await read('rss/estadisticas.xml');
  assert.match(province, /^<\?xml version="1.0" encoding="UTF-8"\?>/);
  const guids = [...province.matchAll(/<guid[^>]*>([^<]+)<\/guid>/g)].map(match => match[1]);
  assert.equal(guids.length, Math.min(groups.length, 50));
  assert.equal(new Set(guids).size, guids.length);
  assert.equal([...province.matchAll(/<item>/g)].length, [...province.matchAll(/<\/item>/g)].length);
  assert.match(province, /<link>https:\/\/infocs\.hazlotuyo\.pro\/cambios\/estadisticas\/[^<]+\/<\/link>/);
  assert.equal((await readdir(new URL('../dist/rss/estadisticas/municipios/', import.meta.url))).length, 135);
  const castello = await read('rss/estadisticas/municipios/12040.xml');
  assert.match(castello, /#municipio-12040<\/link>/);
  assert.match(castello, /Castelló de la Plana: 12[.\s]120 personas/);
  for (const path of ['rss/incorporaciones.xml', 'rss/cambios.xml', 'rss/municipios/12027.xml'])
    assert.match(await read(path), /<guid isPermaLink="false">infocs:event:/);
  assert.doesNotMatch(await read('rss/cambios.xml'), /infocs:stats:/);
  assert.match(await read('cambios/index.html'), /href="(?:https:\/\/infocs\.hazlotuyo\.pro)?\/rss\/estadisticas\.xml"/);
  assert.match(await read('municipios/12040/index.html'), /\/rss\/estadisticas\/municipios\/12040\.xml/);
  assert.match(await read('seguimiento/index.html'), /\/rss\/estadisticas\.xml/);
});

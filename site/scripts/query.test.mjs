// QUERY-01: node --test scripts/query.test.mjs (tras npm run build).
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { installViteImports } from './ts-loader.mjs';

installViteImports();
const { statistics: s, catalogIndicators, staticCatalog } = await import('../src/lib/catalog/index.ts');
const { interpret } = await import('../src/lib/query/interpret.ts');
const { answer, dataNeeds, isStatisticalQuery } = await import('../src/lib/query/answer.ts');
const { createBrowserStatistics } = await import('../src/lib/query/browser.ts');

const dist = new URL('../dist/', import.meta.url);
const fetchJson = async url => {
  try { return JSON.parse(await readFile(new URL(url.slice(1), dist), 'utf8')); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
};
const catalog = await fetchJson('/catalogo/indicadores.json');
const browser = createBrowserStatistics(catalog, fetchJson);

const ask = (q, stats = s, context) => { const it = interpret(stats, q, context); return isStatisticalQuery(it) ? answer(stats, it) : null; };
const askBrowser = async (q, context) => {
  const it = interpret(browser.statistics, q, context);
  if (!isStatisticalQuery(it)) return null;
  const needs = dataNeeds(browser.statistics, it);
  await browser.ensure(needs.indicators, needs.municipalities);
  return answer(browser.statistics, it);
};

test('la cifra protagonista se separa de la unidad y del periodo', () => {
  const value = ask('Paro registrado en Vila-real');
  assert.match(value.figure.text, /^[\d.]+$/);
  assert.deepEqual([value.figure.unit, value.figure.exact, value.figure.period], ['personas', true, 'noviembre de 2026']);
  const suppressed = ask('Paro de Castell de Cabres en noviembre de 2026');
  assert.deepEqual([suppressed.figure.exact, suppressed.figure.unit], [false, null]);
  const change = ask('Población de Benicarló desde 2015');
  assert.deepEqual([change.figure.text, change.figure.unit, change.percent], ['+3.504', 'personas', '+13,27 %']);
  const compare = ask('Comparar renta de Onda y Nules');
  assert.deepEqual(compare.entries.map(entry => [entry.label, entry.exact]), [['Onda', true], ['Nules', true]]);
  assert.ok(compare.entries.every(entry => entry.share !== null && entry.share > 0 && entry.share <= 1));
  assert.equal(compare.figure.text, '+416');
  assert.equal(compare.links[0].label, 'Ficha municipal (Onda)');
});

const reference = [
  ['¿Cuántos habitantes tiene Morella?', a => { assert.equal(a.kind, 'value'); assert.match(a.headline, /^2\.501 personas$/); assert.equal(a.availability.state, 'directo'); }],
  ['Paro en Vila-real', a => { assert.equal(a.kind, 'value'); assert.match(a.headline, /^[\d.]+ personas$/); assert.equal(a.interpreted.indicator, 'Paro registrado'); }],
  ['Población de Benicarló desde 2015', a => { assert.equal(a.kind, 'change'); assert.match(a.headline, /^\+3\.504 personas \(\+13,27 %\)$/); assert.equal(a.availability.state, 'calculado'); }],
  ['Comparar renta de Onda y Nules', a => { assert.equal(a.kind, 'compare'); assert.match(a.headline, /Onda: 14\.554.*Nules: 14\.138/); assert.ok(a.details.some(d => d.value.startsWith('+416'))); }],
  ['Deuda por habitante de Castelló de la Plana', a => { assert.equal(a.kind, 'value'); assert.equal(a.availability.state, 'calculado'); assert.match(a.headline, /^194,83 €\/habitante$/); assert.ok(a.details.some(d => d.label === 'Fórmula')); assert.ok(a.details.filter(d => d.label.startsWith('Dato de entrada')).length === 2); }],
  ['Paro de hombres en Vila-real', a => { assert.equal(a.kind, 'ambiguous'); assert.equal(a.headline, null); assert.equal(a.alternatives.length, 3); assert.ok(a.alternatives.every(x => /\d/.test(x.detail))); }],
  ['Paro de Castell de Cabres en noviembre de 2026', a => { assert.equal(a.kind, 'value'); assert.match(a.headline, /^Suprimido por la fuente \(«<5»\)$/); assert.equal(a.availability.state, 'suprimido'); assert.ok(!/\d{2,}/.test(a.headline)); }],
  ['Contratos en Castelló en noviembre de 2026', a => { assert.equal(a.kind, 'value'); assert.match(a.headline, /^[\d.]+ contratos$/); assert.ok(a.notes.some(n => n.includes('Castelló de la Plana'))); }],
  ['Afiliados en Onda', a => { assert.equal(a.kind, 'ambiguous'); assert.deepEqual(a.alternatives.map(x => x.label).sort(), ['Afiliación registrada por la TGSS', 'Personas afiliadas por residencia']); }],
  ['Evolución de empresas entre 2022 y 2025', a => { assert.equal(a.kind, 'incomplete'); assert.equal(a.headline, null); assert.ok(a.notes.some(n => n.includes('DIRCE'))); }],
  ['Evolución de empresas en Castelló de la Plana entre 2022 y 2025', a => {
    assert.equal(a.kind, 'series'); assert.ok(a.message.includes('ruptura'));
    assert.ok(a.tables[0].rows.some(r => r.tone === 'break'));
    assert.ok(a.alternatives.some(x => /desde 2023/.test(x.q)));
    assert.ok(!a.details.length);
  }],
];

test('casos de referencia: respuesta, estado y fuente verificable', () => {
  for (const [q, check] of reference) {
    const a = ask(q);
    assert.ok(a, q);
    check(a);
    if (['value', 'change', 'compare'].includes(a.kind)) {
      assert.ok(a.sources.length && a.sources.every(x => x.organization && x.edition && (x.url || x.documentation)), q);
      assert.ok(a.links.some(l => /^\/municipios\/12\d{3}\/$/.test(l.href)), q);
    }
  }
});

test('variantes lingüísticas naturales llegan al mismo indicador y municipio', () => {
  const same = (variants, indicator, town) => {
    for (const q of variants) {
      const a = ask(q);
      assert.ok(a && a.kind === 'value', q);
      assert.equal(a.interpreted.indicator, indicator, q);
      assert.equal(a.interpreted.municipalities[0].split('/')[0], town, q);
    }
  };
  same(['cuánta gente vive en Morella', 'población de Morella', 'Morella habitantes', 'número de habitantes en Morella', 'padrón Morella', 'cuántos vecinos tiene Morella', 'habitantes 12080'], 'Población municipal', 'Morella');
  same(['paro registrado Vila-real', 'cuántos parados hay en Vila-real', 'último dato de paro registrado en Vilareal', 'desempleo en Vila-real'], 'Paro registrado', 'Vila-real');
  assert.equal(ask('paro en la Vilavella').interpreted.municipalities[0], 'Vilavella, la');
  assert.equal(ask('población de la Vall d\'Uixó').kind, 'value');
});

test('las consultas administrativas no generan respuesta estadística', () => {
  for (const q of ['subvenciones Castelló', 'convocatoria ayudas agricultura', 'licitación obras Onda', 'BDNS 123456', 'contratos de obras Onda', 'Ayuntamiento de Onda', '12040', 'población']) {
    assert.equal(ask(q), null, q);
  }
});

test('lo no reconocido no se descarta para forzar una respuesta', () => {
  const a = ask('cuántos habitantes tiene Morella en invierno');
  assert.equal(a.kind, 'clarify');
  assert.equal(a.headline, null);
  assert.match(a.message, /invierno/);
  assert.equal(ask('renta por habitante en Onda').kind, 'refusal');
  assert.equal(ask('renta y paro en Onda').kind, 'clarify');
  assert.equal(ask('paro en Vila').kind, 'ambiguous');
  assert.equal(ask('paro en Morella en marzo').kind, 'clarify');
  assert.equal(ask('población de Morella en 2030').kind, 'refusal');
  assert.equal(ask('paro en 2026 en Morella').kind, 'refusal'); // varios meses: no se elige uno
  assert.equal(ask('paro'), null);
  assert.equal(ask('último paro registrado').kind, 'incomplete');
});

test('la integridad estadística se mantiene en las respuestas', () => {
  // Compraventas provisionales: se muestran como tal y no admiten variación.
  const sales = ask('compraventas en Castelló en el 2.º trimestre de 2026');
  assert.equal(sales.availability.state, 'provisional');
  assert.ok(sales.notes.some(n => n.includes('provisional')));
  assert.equal(ask('variación de compraventas en Castelló desde 2025-T2').kind, 'series');
  const latest = ask('compraventas en Castelló');
  assert.ok(latest.details.some(d => d.label === 'Último dato directo' && d.value.includes('1.º trimestre de 2026')));
  // Valores asignados: no se comparan.
  const assigned = catalogIndicators.length && s.series('renta-media', '12001', { includeUnpublished: true }).data.observations.find(o => o.availability === 'asignado');
  const code = assigned?.municipality ?? s.municipalities.find(m => s.series('renta-media', m.code).data.observations.some(o => o.availability === 'asignado')).code;
  const town = s.municipalities.find(m => m.code === code).name.split('/')[0];
  const comparison = ask(`comparar renta de ${town} y Onda en 2020`);
  assert.equal(comparison.kind, 'refusal');
  assert.match(comparison.message, /asignado/);
  // Ausente: nunca se muestra como cero.
  const missing = ask('contratos en Castell de Cabres en enero de 2024');
  assert.ok(!/^0\b/.test(missing.headline ?? ''), missing.headline);
  // Ruptura: ni cálculo ni cifra de variación.
  const rupture = ask('variación de empresas en Onda desde 2022');
  assert.equal(rupture.kind, 'series');
  assert.ok(!/%/.test(rupture.headline));
  assert.equal(ask('variación de empresas en Onda desde 2023').kind, 'change');
  // Por habitante respeta el indicador publicado.
  assert.equal(ask('gasto por habitante en Vila-real').interpreted.indicator, 'Gasto liquidado por habitante');
  assert.equal(ask('deuda de Onda por habitante').availability.state, 'calculado');
});

test('los nombres de indicador son únicos y se resuelven a sí mismos', () => {
  const names = catalogIndicators.map(d => d.name);
  assert.equal(new Set(names).size, names.length);
  for (const def of catalogIndicators) {
    const r = s.resolveIndicator(def.name);
    assert.ok(r.ok && r.data.indicator.id === def.id, def.name);
  }
});

test('el motor del navegador (catálogo estático + distribuciones) responde igual que el motor de compilación', async () => {
  for (const [q] of reference) {
    const local = ask(q);
    const remote = await askBrowser(q);
    assert.deepEqual(remote, local, q);
  }
  for (const q of ['gasto por habitante en Vila-real', 'gasto en deuda pública en Castelló', 'compraventas en Castelló', 'ingresos liquidados en Morella']) {
    assert.deepEqual(await askBrowser(q), ask(q), q);
  }
});

test('las observaciones convertidas desde los ficheros publicados coinciden con las del catálogo en memoria', async () => {
  const codes = ['12040', '12080', '12037', '12135', '12084'];
  await browser.ensure(catalogIndicators.map(d => d.id), codes);
  for (const def of catalogIndicators) {
    for (const code of codes) {
      assert.deepEqual(browser.statistics.series(def.id, code, { includeUnpublished: true }).data.observations,
        s.series(def.id, code, { includeUnpublished: true }).data.observations, `${def.id} ${code}`);
    }
  }
});

test('la carga es selectiva y reutiliza los ficheros ya descargados', async () => {
  const fresh = createBrowserStatistics(catalog, fetchJson);
  await fresh.ensure(['poblacion'], ['12080']);
  assert.deepEqual(fresh.loadedFiles(), ['/municipios/12080/observatorio/series.json']);
  await fresh.ensure(['renta-media', 'paro-registrado'], ['12080']); // misma distribución M17
  assert.equal(fresh.fileCount.requested, 1);
  assert.equal(fresh.fileCount.reused, 2);
  await fresh.ensure(['contratos'], ['12080']);
  assert.equal(fresh.fileCount.requested, 2);
  assert.throws(() => fresh.statistics.latest('poblacion', '12040'), /sin cargar/);
});

test('un municipio sin liquidación publicada no se presenta como cero', async () => {
  const bare = s.municipalities.find(m => s.series('gastos-liquidados', m.code, { includeUnpublished: true }).data.observations.every(o => o.availability === 'sin_fila'));
  assert.ok(bare, 'se esperaba algún municipio sin liquidación');
  const a = await askBrowser('gastos liquidados en ' + bare.name.split('/')[0]);
  assert.ok(a);
  assert.ok(!/^0/.test(a.headline ?? ''));
  assert.match(a.headline, /no figura|Sin dato/);
});

test('la interfaz mantiene el buscador administrativo y añade la respuesta estadística', async () => {
  const page = await readFile(new URL('buscar/index.html', dist), 'utf8');
  for (const marker of ['id="search-catalog"', 'id="search-results"', 'id="search-municipalities"', 'id="stat-answer"', 'id="stat-examples"', 'type="search"']) {
    assert.ok(page.includes(marker), marker);
  }
  assert.ok((page.match(/href="\/buscar\/\?q=/g) ?? []).length >= 7);
  const scripts = [...page.matchAll(/<script type="module" src="(\/_astro\/[^"]+)"/g)].map(m => m[1]);
  assert.ok(scripts.length >= 2);
  let bundles = await Promise.all(scripts.map(src => readFile(new URL(src.slice(1), dist), 'utf8')));
  // TRUST-01 mueve el motor a un fragmento compartido por buscador, Atlas y Comparador: se sigue su importación estática.
  const imported = bundles.flatMap(code => [...code.matchAll(/from"([^"]+\.js)"/g)].map(m => m[1])).filter(src => !scripts.includes(src));
  bundles = bundles.concat(await Promise.all(imported.map(src => readFile(new URL(src.replace(/^\//, ''), new URL('_astro/', dist)), 'utf8'))));
  assert.ok(bundles.some(code => code.includes('/catalogo/indicadores.json')));
  assert.ok(bundles.every(code => code.length < 120_000), 'el JavaScript inicial no debe incluir las series');
  assert.ok(!bundles.some(code => code.includes('"12040":')), 'sin datos municipales embebidos');
  assert.ok(!(await readFile(new URL('../src/scripts/statQuery.ts', import.meta.url), 'utf8')).match(/innerHTML|outerHTML|insertAdjacentHTML/));
  assert.ok((await readFile(new URL('../src/scripts/search.ts', import.meta.url), 'utf8')).includes('getPagefind'));
});

test('los enlaces generados apuntan a páginas y datos existentes', async () => {
  const exists = path => access(new URL(path.replace(/^\//, '') + (path.endsWith('/') ? 'index.html' : ''), dist));
  for (const q of ['Comparar renta de Onda y Nules', 'Población de Benicarló desde 2015', 'Paro de Castell de Cabres en noviembre de 2026']) {
    const a = ask(q);
    for (const { href } of a.links) {
      const url = new URL(href, 'https://x.test');
      await exists(url.pathname);
      const id = url.searchParams.get('indicador');
      if (id) {
        assert.ok(s.getIndicator(id).distributions.some(d => d.id === 'atlas'));
        const periods = (await fetchJson(`/atlas/datos/${id}.json`)).periods;
        const period = url.searchParams.get('periodo');
        if (period) assert.ok(periods.includes(period), `${id} ${period}`);
      }
    }
    for (const alt of a.alternatives) assert.ok(isStatisticalQuery(interpret(s, alt.q)), alt.q);
  }
  // Las alternativas ofrecidas son consultas completas que vuelven a interpretarse sin ambigüedad.
  for (const q of ['Afiliados en Onda', 'Paro de hombres en Vila-real', 'paro en Vila']) {
    for (const alt of ask(q).alternatives) {
      const next = ask(alt.q);
      assert.ok(next && ['value', 'change', 'series', 'compare'].includes(next.kind), `${q} → ${alt.q} (${next?.kind})`);
    }
  }
});

test('el catálogo estático incluye la lista municipal necesaria para el navegador', () => {
  const built = JSON.parse(JSON.stringify(staticCatalog()));
  assert.equal(built.municipalities.list.length, 135);
  assert.deepEqual(catalog, built);
});

test('comparar evoluciones se explica y no se sustituye por un periodo concreto', () => {
  for (const q of ['Comparar renta de Onda y Nules entre 2020 y 2024', 'evolución de la población de Onda y Nules', 'población de Onda y Nules desde 2015']) {
    const a = ask(q);
    assert.equal(a.kind, 'clarify', q);
    assert.equal(a.headline, null, q);
    assert.match(a.message, /solo compara los valores de un periodo concreto/);
    assert.ok(a.alternatives.some(x => /^Comparar /.test(x.q)), q);
    assert.ok(a.alternatives.every(x => ask(x.q)), x => x.q);
  }
  const a = ask('Comparar renta de Onda y Nules entre 2020 y 2024');
  assert.deepEqual(a.alternatives.slice(0, 2).map(x => x.label), ['Comparar en 2020', 'Comparar en 2024']);
  assert.equal(ask(a.alternatives[1].q).kind, 'compare');
  assert.equal(ask('Comparar renta de Onda y Nules en 2022').kind, 'compare');
});

test('una descarga fallida no se cachea y la siguiente consulta se recupera', async () => {
  let failing = true;
  const flaky = createBrowserStatistics(catalog, async url => { if (failing && url.includes('12080')) throw new Error('red'); return fetchJson(url); });
  await assert.rejects(flaky.ensure(['poblacion'], ['12080']), /red/);
  assert.deepEqual(flaky.loadedFiles(), []);
  failing = false;
  await flaky.ensure(['poblacion'], ['12080']);
  assert.equal(flaky.statistics.latest('poblacion', '12080').data.latest.value, 2501);
});

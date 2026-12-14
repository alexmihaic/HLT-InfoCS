// PRODUCT-01: node --test scripts/home.test.mjs (tras npm run build).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { installViteImports } from './ts-loader.mjs';

installViteImports();
const { catalogIndicators } = await import('../src/lib/catalog/index.ts');
const { categorySummaries, catalogOrganizations } = await import('../src/lib/presentation/home.ts');
const { municipalities } = await import('../src/lib/data/municipalities.ts');

const dist = new URL('../dist/', import.meta.url);
const page = path => readFile(new URL(path + 'index.html', dist), 'utf8');

test('las categorías de la portada se derivan del catálogo y no inventan agregados', () => {
  const categories = categorySummaries(catalogIndicators);
  assert.deepEqual(categories.map(category => category.category), ['Demografía', 'Renta', 'Actividad y empleo', 'Vivienda', 'Dinero público']);
  assert.equal(categories.reduce((total, category) => total + category.indicators, 0), catalogIndicators.length);
  for (const category of categories) {
    assert.ok(category.organizations.length >= 1, category.category);
    assert.ok(category.examples.length >= 1 && category.examples.length <= 3, category.category);
    for (const example of category.examples) {
      const indicator = catalogIndicators.find(item => item.id === example.id);
      assert.ok(indicator && indicator.name === example.name && indicator.breakdownOf === null, example.id);
    }
    if (category.atlasId) {
      assert.ok(catalogIndicators.find(item => item.id === category.atlasId).distributions.some(distribution => distribution.id === 'atlas'));
    }
    if (category.latestPeriod) assert.match(category.latestPeriod, /^\d{4}(-T[1-4]|-\d{2})?$/);
  }
  assert.deepEqual(catalogOrganizations(catalogIndicators), ['INE', 'SEPE', 'TGSS', 'IVE', 'MIVAU', 'Ministerio de Hacienda']);
});

test('la portada presenta la cobertura publicada y enlaza a las herramientas', async () => {
  const html = await page('');
  assert.ok(html.includes(`${municipalities.length} municipios`));
  assert.ok(html.includes(`${catalogIndicators.length} indicadores oficiales`));
  for (const href of ['/buscar/?q=', '/atlas/?indicador=', '/comparador/?municipios=', '/registros/', '/fuentes/', '/metodologia/', '/catalogo/indicadores.json']) {
    assert.ok(html.includes(`href="${href}`), href);
  }
  const examples = [...html.matchAll(/href="\/buscar\/\?q=([^"]+)"/g)].map(match => decodeURIComponent(match[1].replace(/\+/g, ' ')));
  for (const example of ['¿Cuántos habitantes tiene Morella?', 'Paro registrado en Vila-real', 'Comparar renta de Onda y Nules']) {
    assert.ok(examples.includes(example), example);
  }
  assert.equal((html.match(/<figure class="town-map" data-town-map>/g) ?? []).length, 1);
  assert.equal((html.match(/data-name="/g) ?? []).length, municipalities.length);
});

test('el mapa de portada comparte periodo, límites y geometría con el Atlas', async () => {
  const { atlasClass } = await import('../src/lib/presentation/atlas.ts');
  const geography = JSON.parse(await readFile(new URL('../src/data/atlas-municipal.json', import.meta.url), 'utf8'));
  const atlas = JSON.parse(await readFile(new URL('atlas/datos/poblacion.json', dist), 'utf8'));
  const html = await page('');
  assert.ok(html.includes('Población · ' + atlas.periods.at(-1)));
  const shapes = [...html.matchAll(/<a href="([^"]+)"[^>]*data-code="(\d{5})"[^>]*>\s*<path class="([^"]+)" d="([^"]+)"/g)];
  assert.deepEqual(shapes.map(match => match[2]).sort(), Object.keys(geography.features).sort());
  for (const [, href, code, band, d] of shapes) {
    assert.equal(href, `/municipios/${code}/`);
    assert.equal(band, atlasClass(atlas.rows[code].at(-1), atlas.limits));
    assert.equal(d, geography.features[code].d);
  }
});

test('la navegación global marca la sección activa y ofrece el buscador en todas las páginas', async () => {
  const home = await page('');
  assert.match(home, /href="\/" aria-current="page">Inicio/);
  assert.match(home, /<form class="header-search" action="\/buscar\/" method="get" role="search">/);
  const atlas = await page('atlas/');
  assert.match(atlas, /href="\/atlas\/" aria-current="page">/);
  assert.match(atlas, /<summary aria-current="true">/);
  const comparator = await page('comparador/');
  assert.match(comparator, /href="\/comparador\/" aria-current="page">/);
  const sheet = await page('municipios/12040/');
  assert.match(sheet, /href="\/municipios\/" aria-current="page" data-my-municipality(="")?>Mi municipio/);
  // En /buscar/ el buscador de la cabecera no se duplica.
  assert.doesNotMatch(await page('buscar/'), /class="header-search"/);
});

test('la ficha municipal usa los componentes compartidos y no presenta una supresión como cifra', async () => {
  const big = await page('municipios/12040/');
  const small = await page('municipios/12037/');
  for (const html of [big, small]) {
    assert.match(html, /class="obs-nav"/);
    assert.match(html, /<details class="ind" id="indicator-poblacion"/);
    assert.match(html, /aria-labelledby="observatorio-dinero-publico"/);
    assert.match(html, /class="essential-grid"/);
    assert.ok(html.includes('href="/comparador/?municipios='));
    assert.ok(html.includes('href="/atlas/?municipio='));
  }
  // Una marca suprimida («<5») se muestra sin unidad junto a ella y con su estado.
  assert.match(small, /<strong class="missing">&lt;5<\/strong><\/p>/);
  assert.match(small, /<span class="reading-state">Suprimido<\/span>/);
  assert.match(big, /<strong>188\.045<\/strong><span class="reading-unit">habitantes<\/span>/);
});

test('la gráfica municipal separa el Excel de 2025 del informe de deuda redondeado', async () => {
  const html = await page('municipios/12040/');
  const debt = html.match(/<details class="ind" id="indicator-deuda-viva"[^>]*>([\s\S]*?)<div class="ind-provenance"/)?.[1];
  assert.ok(debt);
  const chart = debt.slice(debt.indexOf('data-series-chart'));
  const trends = [...chart.matchAll(/<polyline class="trend" points="([^"]+)"/g)];
  assert.deepEqual(trends.map(line => line[1].trim().split(/\s+/).length), [3]);
  assert.match(chart, /31 de diciembre de 2025/);
  assert.match(chart, /La línea se interrumpe cuando falta un valor o cambia la comparabilidad/);
  assert.doesNotMatch(debt, /class="reading-unit">euros</);
});

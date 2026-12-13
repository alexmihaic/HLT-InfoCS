/**
 * QUERY-01 · Respuesta estadística en /buscar/. Es independiente del buscador administrativo (search.ts):
 * lee la misma URL (?q=…&municipio=…) y muestra, si la pregunta es interpretable, una tarjeta de respuesta
 * encima de los resultados de Pagefind. Solo usa textContent: nunca inserta HTML.
 */
import { answer, dataNeeds, isStatisticalQuery, type Answer } from '../lib/query/answer';
import { catalogUrl, createBrowserStatistics, type StaticCatalog } from '../lib/query/browser';
import { interpret } from '../lib/query/interpret';
import { INE_MUNICIPALITY } from '../lib/presentation/municipalityIdentity';

const root = document.querySelector<HTMLElement>('#stat-answer');
const examples = document.querySelector<HTMLDetailsElement>('#stat-examples');

type Engine = ReturnType<typeof createBrowserStatistics>;
let enginePromise: Promise<Engine> | undefined;
let requestNumber = 0;

async function fetchJson(url: string): Promise<unknown | null> {
  const response = await fetch(url);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return response.json();
}

function engine(): Promise<Engine> {
  enginePromise ??= fetchJson(catalogUrl).then(catalog => {
    if (!catalog) throw new Error('Catálogo estadístico no disponible');
    return createBrowserStatistics(catalog as StaticCatalog, fetchJson);
  }).catch(error => { enginePromise = undefined; throw error; });
  return enginePromise;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '', parent?: HTMLElement): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  parent?.append(node);
  return node;
}

function searchHref(q: string, municipality: string | null): string {
  const params = new URLSearchParams({ q });
  if (municipality) params.set('municipio', municipality);
  return '/buscar/?' + params;
}

function pairs(parent: HTMLElement, items: readonly { label: string; value: string }[], className: string): void {
  if (!items.length) return;
  const list = el('dl', className, '', parent);
  for (const item of items) {
    const row = el('div', '', '', list);
    el('dt', '', item.label, row);
    el('dd', '', item.value, row);
  }
}

function dateText(iso: string | null): string | null {
  const match = iso && /^\d{4}-\d{2}-\d{2}/.exec(iso);
  return match ? match[0] : null;
}

function render(result: Answer, municipality: string | null): void {
  if (!root) return;
  root.replaceChildren();
  const card = el('article', `stat-card stat-${result.kind}`, '', root);
  card.setAttribute('aria-labelledby', 'stat-title');
  const kicker = { value: 'Dato estadístico', series: 'Evolución', change: 'Variación', compare: 'Comparación', ambiguous: 'Consulta ambigua',
    clarify: 'Consulta por aclarar', incomplete: 'Falta información', refusal: 'Sin respuesta calculable' }[result.kind];
  el('p', 'stat-kicker', kicker, card);
  const title = el('h2', '', result.title, card);
  title.id = 'stat-title';
  if (result.headline) {
    const line = el('p', 'stat-headline', result.headline, card);
    if (result.availability && result.availability.state !== 'directo' && result.availability.state !== 'cero_oficial') line.dataset.state = result.availability.state;
  }
  if (result.availability) {
    const direct = result.availability.state === 'directo' || result.availability.state === 'cero_oficial';
    el('p', 'stat-availability', '', card).append(el('span', direct ? 'status-badge' : 'status-badge pending', result.availability.label));
  }
  if (result.message) el('p', 'stat-message', result.message, card);

  const interpreted = result.interpreted;
  const understood = [
    { label: 'Municipio', value: interpreted.municipalities.map(name => name.split('/')[0]).join(' · ') },
    { label: 'Indicador', value: interpreted.indicator ?? '' },
    { label: 'Periodo', value: interpreted.period ?? '' },
    { label: 'Unidad', value: interpreted.unit ?? '' },
  ].filter(item => item.value);
  if (understood.length) {
    const box = el('div', 'stat-interpreted', '', card);
    el('h3', '', 'Cómo se ha interpretado', box);
    pairs(box, understood, 'stat-facts');
  }
  pairs(card, result.details, 'stat-facts stat-details');

  for (const table of result.tables) {
    const wrap = el('div', 'stat-table-wrap', '', card);
    const node = el('table', 'stat-table', '', wrap);
    el('caption', '', table.caption, node);
    const head = el('tr', '', '', el('thead', '', '', node));
    for (const column of table.columns) el('th', '', column, head).setAttribute('scope', 'col');
    const body = el('tbody', '', '', node);
    for (const row of table.rows) {
      const tr = el('tr', row.tone ? 'stat-row-' + row.tone : '', '', body);
      if (row.tone === 'break') { const cell = el('td', '', row.cells.join(': '), tr); cell.colSpan = table.columns.length; }
      else row.cells.forEach(text => el('td', '', text, tr));
    }
  }

  if (result.notes.length) {
    const notes = el('ul', 'stat-notes', '', card);
    for (const note of result.notes) el('li', '', note, notes);
  }

  if (result.sources.length) {
    const box = el('div', 'stat-sources', '', card);
    el('h3', '', result.sources.length > 1 ? 'Fuentes' : 'Fuente', box);
    const list = el('ul', '', '', box);
    for (const source of result.sources) {
      const item = el('li', '', '', list);
      const href = source.documentation ?? source.url;
      if (href && /^https:\/\//.test(href)) {
        const link = el('a', 'text-link', source.organization, item);
        link.href = href; link.rel = 'noopener noreferrer';
      } else item.append(document.createTextNode(source.organization));
      const consulted = dateText(source.consultedAt);
      const preserved = dateText(source.preservedAt);
      el('span', 'fact-note', [`Periodo ${source.period}`, source.edition,
        consulted ? `consultada el ${consulted}` : preserved ? `consulta no acreditada; fichero conservado el ${preserved}` : 'fecha de consulta no acreditada',
      ].join(' · '), item);
      if (source.url && /^https:\/\//.test(source.url) && source.url !== href) {
        const file = el('a', 'text-link fact-note', 'Fichero original', item);
        file.href = source.url; file.rel = 'noopener noreferrer';
      }
    }
  }

  if (result.alternatives.length) {
    const box = el('div', 'stat-alternatives', '', card);
    el('h3', '', result.kind === 'ambiguous' || result.kind === 'clarify' ? 'Elige una opción' : 'Alternativas', box);
    const list = el('ul', '', '', box);
    for (const alternative of result.alternatives) {
      const item = el('li', '', '', list);
      const link = el('a', 'text-link', alternative.label, item);
      link.href = searchHref(alternative.q, municipality);
      if (alternative.detail) el('span', 'fact-note', alternative.detail, item);
    }
  }

  if (result.links.length) {
    const nav = el('nav', 'stat-links municipal-actions', '', card);
    nav.setAttribute('aria-label', 'Consultar en InfoCs');
    for (const item of result.links) {
      if (!item.href.startsWith('/')) continue;
      const link = el('a', 'text-link', item.label, nav);
      link.href = item.href;
    }
  }
}

function hide(): void {
  root?.replaceChildren();
  if (root) root.hidden = true;
}

async function run(): Promise<void> {
  if (!root) return;
  const current = ++requestNumber;
  const params = new URLSearchParams(window.location.search);
  const query = params.get('q')?.trim() ?? '';
  const contextCode = params.getAll('municipio').length === 1 ? params.get('municipio') : null;
  const municipality = contextCode && INE_MUNICIPALITY.test(contextCode) ? contextCode : null;
  if (examples) examples.open = !query;
  if (!query) { hide(); return; }
  try {
    const { statistics, ensure } = await engine();
    if (current !== requestNumber) return;
    const interpretation = interpret(statistics, query, municipality ? { municipality } : {});
    if (!isStatisticalQuery(interpretation)) { hide(); return; }
    root.hidden = false;
    root.setAttribute('aria-busy', 'true');
    const needs = dataNeeds(statistics, interpretation);
    // Ambiguo con municipio: también se cargan los candidatos para mostrar su último valor.
    await ensure(needs.indicators, needs.municipalities);
    if (current !== requestNumber) return;
    const result = answer(statistics, interpretation);
    if (!result) { hide(); return; }
    render(result, municipality);
  } catch {
    if (current !== requestNumber || !root) return;
    root.hidden = false;
    root.replaceChildren();
    const card = el('article', 'stat-card stat-refusal', '', root);
    el('h2', '', 'No se pudieron cargar los datos estadísticos', card);
    el('p', 'stat-message', 'La búsqueda de publicaciones sigue disponible. Vuelve a intentarlo más tarde.', card);
  } finally {
    if (current === requestNumber) root.removeAttribute('aria-busy');
  }
}

if (root) {
  window.addEventListener('popstate', () => void run());
  window.addEventListener('pageshow', event => { if (event.persisted) void run(); });
  void run();
}

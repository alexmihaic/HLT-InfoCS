/**
 * QUERY-01 · Respuesta estadística en /buscar/. Es independiente del buscador administrativo (search.ts):
 * lee la misma URL (?q=…&municipio=…) y muestra, si la pregunta es interpretable, una respuesta
 * encima de los resultados de Pagefind. Solo usa textContent: nunca inserta HTML.
 */
import { answer, dataNeeds, isStatisticalQuery, type Answer } from '../lib/query/answer';
import { catalogUrl, createBrowserStatistics, type StaticCatalog } from '../lib/query/browser';
import { renderCheck } from '../lib/trust/client';
import { checkChange, checkDifference, checkValue } from '../lib/trust/model';
import { interpret } from '../lib/query/interpret';
import { INE_MUNICIPALITY } from '../lib/presentation/municipalityIdentity';

const root = document.querySelector<HTMLElement>('#stat-answer');
const examples = document.querySelector<HTMLElement>('#stat-examples');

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

/** Etiqueta de disponibilidad: el estado se marca con una forma además del color. */
function tag(state: string, label: string, parent: HTMLElement): HTMLElement {
  const node = el('span', 'tag', label, parent);
  node.dataset.state = state;
  return node;
}

function dateText(iso: string | null): string | null {
  const match = iso && /^\d{4}-\d{2}-\d{2}/.exec(iso);
  return match ? match[0] : null;
}

const kickers: Record<Answer['kind'], string> = {
  value: 'Dato estadístico', series: 'Evolución', change: 'Variación', compare: 'Comparación', ambiguous: 'Consulta ambigua',
  clarify: 'Consulta por aclarar', incomplete: 'Falta información', refusal: 'Sin respuesta calculable',
};

function render(result: Answer, municipality: string | null, statistics: Engine['statistics']): void {
  if (!root) return;
  root.replaceChildren();
  const card = el('article', `stat stat-${result.kind}`, '', root);
  card.setAttribute('aria-labelledby', 'stat-title');
  const head = el('header', 'stat-head', '', card);
  el('p', 'kicker', kickers[result.kind], head);
  const title = el('h2', '', result.title.replaceAll('/', ' / '), head);
  title.id = 'stat-title';

  const body = el('div', 'stat-body', '', card);
  const main = el('div', 'stat-main', '', body);
  const aside = el('aside', 'stat-aside', '', body);

  // ---- Respuesta principal: cifra, unidad, periodo y estado ----
  if (result.figure) {
    const figure = el('figure', result.figure.exact ? 'figure' : 'figure figure--missing', '', main);
    if (result.figure.label) el('p', 'figure-label', result.figure.label, figure);
    const value = el('p', 'figure-value', '', figure);
    el('span', 'figure-num', result.figure.text, value);
    if (result.figure.unit) el('span', 'figure-unit', result.figure.unit, value);
    if (result.percent) el('span', 'figure-percent', result.percent, value);
    const meta = el('figcaption', 'figure-meta', '', figure);
    if (result.figure.period) el('span', 'figure-period', result.figure.period, meta);
    if (result.availability) tag(result.availability.state, result.availability.label, meta);
  } else {
    if (result.headline) el('p', 'stat-headline', result.headline, main);
    if (result.availability) tag(result.availability.state, result.availability.label, el('p', 'stat-availability', '', main));
  }
  if (result.message) el('p', 'stat-message', result.message, main);
  if (result.check) {
    const wrap = el('div', 'stat-check', '', main);
    const button = el('button', 'stat-check-button', 'Comprobar esta cifra', wrap);
    button.type = 'button';
    button.setAttribute('aria-expanded', 'false');
    const slot = el('div', '', '', wrap);
    slot.dataset.checkSlot = '';
    button.addEventListener('click', () => void revealCheck(button, statistics, result));
    slot.hidden = true;
  }

  if (result.entries.length) {
    const list = el('ul', 'stat-entries', '', main);
    for (const entry of result.entries) {
      const item = el('li', entry.exact ? '' : 'is-missing', '', list);
      el('span', 'stat-entry-name', entry.label.replaceAll('/', ' / '), item);
      const track = el('span', 'stat-entry-track', '', item);
      if (entry.share !== null) el('span', '', '', track).style.setProperty('--share', (entry.share * 100).toFixed(2) + '%');
      el('strong', 'stat-entry-value', entry.value, item);
    }
  }

  pairs(main, result.details, 'stat-facts stat-details');

  for (const table of result.tables) {
    const wrap = el('div', 'stat-table-wrap', '', main);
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
    const box = el('div', 'stat-caveats', '', main);
    el('p', 'stat-caveats-title', 'Ten en cuenta', box);
    const notes = el('ul', 'stat-notes', '', box);
    for (const note of result.notes) el('li', '', note, notes);
  }

  if (result.alternatives.length) {
    const box = el('div', 'stat-alternatives', '', main);
    el('h3', '', result.kind === 'ambiguous' || result.kind === 'clarify' ? 'Elige una opción' : 'Alternativas', box);
    const list = el('ul', '', '', box);
    for (const alternative of result.alternatives) {
      const item = el('li', '', '', list);
      const link = el('a', 'stat-alternative', alternative.label, item);
      link.href = searchHref(alternative.q, municipality);
      if (alternative.detail) el('span', 'fact-note', alternative.detail, item);
    }
  }

  // ---- Evidencia: interpretación, procedencia y acciones ----
  const interpreted = result.interpreted;
  const understood = [
    { label: 'Municipio', value: interpreted.municipalities.map(name => name.replaceAll('/', ' / ')).join(' · ') },
    { label: 'Indicador', value: interpreted.indicator ?? '' },
    { label: 'Periodo', value: interpreted.period ?? '' },
    { label: 'Unidad', value: interpreted.unit ?? '' },
  ].filter(item => item.value);
  if (understood.length) {
    const box = el('details', 'stat-interpreted', '', aside);
    el('summary', '', 'Cómo se ha interpretado', box);
    pairs(box, understood, 'stat-facts');
  }

  if (result.sources.length) {
    const box = el('div', 'stat-sources', '', aside);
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

  const interpretation = aside.querySelector('.stat-interpreted');
  if (interpretation) aside.append(interpretation);

  if (result.links.length) {
    const nav = el('nav', 'stat-links', '', main);
    nav.setAttribute('aria-label', 'Consultar en InfoCs');
    for (const item of result.links) {
      if (!item.href.startsWith('/')) continue;
      const link = el('a', 'stat-link', item.label, nav);
      link.href = item.href;
    }
  }
}

/** TRUST-01 · Abre la comprobación bajo la cifra con el mismo motor ya cargado; no repite descargas. */
async function revealCheck(button: HTMLButtonElement, statistics: Engine['statistics'], result: Answer): Promise<void> {
  const ref = result.check;
  if (!ref) return;
  button.hidden = true;
  const slot = button.parentElement!.querySelector<HTMLElement>('[data-check-slot]')!;
  const show = (check: Parameters<typeof renderCheck>[1]) => renderCheck(el('div', '', '', slot), check);
  try {
    const [code] = ref.municipalities;
    if (result.kind === 'change' && ref.change) show(checkChange(statistics, ref.indicator, code, ...ref.change));
    else if (result.kind === 'compare' && ref.municipalities.length === 2) show(checkDifference(statistics, ref.indicator, ...ref.municipalities as [string, string], ref.period ?? undefined));
    else for (const municipality of ref.municipalities) show(checkValue(statistics, ref.indicator, municipality, ref.period));
    if (!slot.childElementCount) show(null);
  } catch {
    show(null);
  }
  slot.hidden = false;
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
  if (examples) examples.hidden = !!query;
  if (!query) { hide(); return; }
  try {
    const { statistics, ensure } = await engine();
    if (current !== requestNumber) return;
    const interpretation = interpret(statistics, query, municipality ? { municipality } : {});
    if (!isStatisticalQuery(interpretation)) { hide(); return; }
    root.hidden = false;
    root.setAttribute('aria-busy', 'true');
    root.replaceChildren(el('p', 'stat-loading', 'Consultando los datos estadísticos…'));
    const needs = dataNeeds(statistics, interpretation);
    // Ambiguo con municipio: también se cargan los candidatos para mostrar su último valor.
    await ensure(needs.indicators, needs.municipalities);
    if (current !== requestNumber) return;
    const result = answer(statistics, interpretation);
    if (!result) { hide(); return; }
    render(result, municipality, statistics);
  } catch {
    if (current !== requestNumber || !root) return;
    root.hidden = false;
    root.replaceChildren();
    const card = el('article', 'stat stat-refusal', '', root);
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

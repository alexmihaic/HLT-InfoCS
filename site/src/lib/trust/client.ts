/**
 * TRUST-01 · «Comprobar esta cifra» en el navegador (buscador, Atlas, Comparador). Pinta el mismo modelo que
 * CheckFigure.astro usando solo textContent: nunca inserta HTML. El motor es el de DATA-01 en el navegador.
 */
import { createBrowserStatistics, catalogUrl, type FetchJson, type StaticCatalog } from '../query/browser.ts';
import type { Statistics } from '../catalog/engine.ts';
import { bindCopy } from './copy.ts';
import { short } from '../query/answer.ts';
import type { FigureCheck, TrustFact } from './model.ts';

export interface TrustEngine { statistics: Statistics; ensure: (indicator: string, code: string) => Promise<void> }
let enginePromise: Promise<TrustEngine> | undefined;
/** El catálogo (136 KB) y las distribuciones solo se descargan cuando el usuario abre una comprobación. */
export function trustEngine(fetchJson: FetchJson): Promise<TrustEngine> {
  enginePromise ??= fetchJson(catalogUrl).then(catalog => {
    if (!catalog) throw new Error('Catálogo estadístico no disponible');
    const browser = createBrowserStatistics(catalog as StaticCatalog, fetchJson);
    return { statistics: browser.statistics, ensure: (id: string, code: string) => browser.ensure([id], [code]) };
  }).catch(error => { enginePromise = undefined; throw error; });
  return enginePromise;
}

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '', parent?: HTMLElement): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  parent?.append(node);
  return node;
};
const hrefOf = (f: TrustFact) => f.href ?? '';
const link = (f: TrustFact, parent: HTMLElement) => {
  const a = h('a', '', f.value, parent);
  a.href = hrefOf(f);
  if (/^https?:\/\//.test(a.href)) a.rel = 'noopener noreferrer';
};

function facts(parent: HTMLElement, items: readonly TrustFact[]): void {
  const list = h('dl', 'check-facts', '', parent);
  for (const f of items) {
    h('dt', '', f.label, list);
    const dd = h('dd', '', '', list);
    if (f.href) link(f, dd); else dd.textContent = f.value;
    if (f.note) h('span', 'check-note', f.note, dd);
  }
}

/** Estado no definitivo del bloque de comprobación (carga o fallo), sin mostrar ninguna cifra. */
export function renderCheckStatus(container: HTMLElement, message: string): void {
  container.replaceChildren();
  h('p', 'check-status', message, container);
}

/** Sustituye el contenido de `container` por la comprobación. */
export function renderCheck(container: HTMLElement, check: FigureCheck | null): void {
  container.replaceChildren();
  if (!check) {
    h('p', 'check-status', 'InfoCs no conserva una observación de este indicador para ese municipio y periodo.', container);
    return;
  }
  const details = h('details', 'check', '', container);
  details.open = true;
  const summary = h('summary', '', '', details);
  h('span', '', 'Comprobar esta cifra', summary);
  h('span', 'check-summary-meta', check.subjects.map(s => [s.role, s.value, s.period, s.availability.label].filter(Boolean).join(' · ')).join(' | '), summary);
  const body = h('div', 'check-body', '', details);
  const def = h('p', 'check-def', '', body);
  h('strong', '', check.indicator.name + '. ', def);
  def.append(check.indicator.definition);
  for (const s of check.subjects) {
    const section = h('section', '', '', body);
    section.setAttribute('aria-label', s.role ?? 'Origen del dato');
    h('h4', '', s.role ?? 'Origen del dato', section);
    // El resumen ya muestra valor y periodo: en una comprobación de un solo dato no se repiten en la lista.
    const single = check.subjects.length === 1;
    facts(section, [
      { label: 'Municipio', value: `${short(s.municipality.name)} (${s.municipality.code})` },
      { label: 'Periodo', value: single ? '' : s.period },
      { label: 'Valor', value: single ? '' : s.value },
      { label: 'Marca original de la fuente', value: s.raw ?? '' },
      ...s.essential,
    ].filter(f => f.value));
    if (s.missing.length) h('p', 'check-missing', 'Procedencia incompleta: no consta ' + s.missing.join(', ') + '.', section);
    if (s.warnings.length) { const ul = h('ul', 'check-warn', '', section); for (const w of s.warnings) h('li', '', w, ul); }
  }
  for (const w of check.warnings) { const p = h('p', 'check-def', '', body); h('strong', '', w.label + '. ', p); p.append(w.text); }
  if (check.derivation) {
    const box = h('section', 'check-derived', '', body);
    box.setAttribute('aria-label', 'Cálculo de InfoCs');
    h('h4', '', 'Cálculo de InfoCs', box);
    h('p', '', check.derivation.summary, box);
    const formula = h('p', '', 'Fórmula: ', box); formula.append(check.derivation.formula);
    const list = h('ul', '', '', box);
    for (const i of check.derivation.inputs) { const li = h('li', '', i.label + ': ', list); h('strong', '', i.value, li); li.append(' (' + i.organization + ')'); }
    h('p', '', 'Limitaciones:', box);
    const limits = h('ul', '', '', box);
    for (const l of check.derivation.limitations) h('li', '', l, limits);
  }
  const tech = h('details', 'check-tech', '', body);
  h('summary', '', 'Detalles técnicos', tech);
  for (const s of check.subjects) facts(tech, s.technical);
  const nav = h('nav', 'check-links', '', body);
  nav.setAttribute('aria-label', 'Consultas relacionadas');
  for (const l of check.links) { const a = h('a', '', l.label, nav); a.href = l.href; }
  const label = h('label', 'check-reference', 'Referencia de la cifra', body);
  const area = h('textarea', '', check.reference, label);
  area.readOnly = true;
  area.rows = Math.min(6, check.subjects.length + 1);
  h('button', '', 'Copiar referencia', body).dataset.checkCopy = '';
  bindCopy(details);
}

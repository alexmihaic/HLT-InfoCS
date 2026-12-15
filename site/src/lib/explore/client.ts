/**
 * EXPLORE-01 · Controlador del explorador. Descarga solo los indicadores de la consulta (una vez cada uno, con caché),
 * ignora respuestas obsoletas y evalúa con el motor de DATA-01. Todo el texto dinámico se inserta con textContent.
 */
import { createStatistics } from '../catalog/engine.ts';
import type { IndicatorDef } from '../catalog/types.ts';
import { catalogUrl, type StaticCatalog } from '../query/browser.ts';
import { comparisonUrl } from '../presentation/comparison.ts';
import { statisticsPeriod } from '../presentation/statistics.ts';
import { renderCheck, renderCheckStatus, trustEngine } from '../trust/client.ts';
import { checkChange, checkValue } from '../trust/model.ts';
import { createGuard, createLoader } from './async.ts';
import { bulkProvider, bulkUrl, type BulkFile } from './bulk.ts';
import {
  evaluateQuery, exportCsv, exportJson, formatNumber, horizons, maxConditions, mixesPeriods, metricLabels, metrics, operatorLabels, operators,
  parseNumber, parseQuery, queryParams, sortResults, startPeriod, summarize, switchIndicator, switchMetric, validateCondition, verdictLabels, effectivePeriods,
  type Condition, type Metric, type Operator, type Sort, type TownResult, type Verdict,
} from './model.ts';
import { presets } from './presets.ts';

const root = document.querySelector<HTMLElement>('[data-explore]')!;
const $ = <T extends HTMLElement | SVGElement = HTMLElement>(key: string) => root.querySelector<T>('[data-' + key + ']')!;
const h = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = '', parent?: Element): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  parent?.append(node);
  return node;
};
const fetchJson = async (url: string) => { const r = await fetch(url); return r.status === 404 ? null : r.ok ? r.json() : null; };
const comparable = new Set<string>(JSON.parse(document.getElementById('explore-initial')!.textContent!).comparable);

let catalog: StaticCatalog;
let defs = new Map<string, IndicatorDef>();
const files = new Map<string, BulkFile>();
let engine: ReturnType<typeof createStatistics>;

let conditions: Condition[] = [];
let sort: Sort = { key: 'name', direction: 'asc' };
let filter: Verdict | 'all' = 'all';
let results: TownResult[] = [];
let evaluated: Condition[] = [];
const selected = new Set<string>();
/** Avisos por condición (p. ej. valor reiniciado al cambiar de unidad). */
const notes = new WeakMap<Condition, string>();
let timer: number | undefined;

const loader = createLoader(async (id: string) => {
  const response = await fetch(bulkUrl(id));
  if (!response.ok) throw new Error('No se pudo cargar ' + id);
  const file = await response.json() as BulkFile;
  files.set(id, file);
  return file;
});
const load = loader.load;
const guard = createGuard();

const frequencyLabel = (def: IndicatorDef) => ({ mensual: 'mensual', trimestral: 'trimestral', semestral: 'semestral', anual: 'anual', puntual: 'puntual' })[def.frequency];
const unitOf = (c: Condition) => c.metric === 'change_pct' ? '%' : defs.get(c.indicator)?.unit ?? '';
const newCondition = (indicator: string): Condition => {
  const def = defs.get(indicator)!;
  return { indicator, metric: 'value', horizon: 1, period: def.coverage.latestPeriod ?? def.periods.at(-1)!, op: 'gte', a: 0, b: null };
};

// ---- Constructor ----

function indicatorSelect(current: string) {
  const select = h('select');
  const groups = new Map<string, IndicatorDef[]>();
  for (const def of catalog.indicators) (groups.get(def.category) ?? groups.set(def.category, []).get(def.category)!).push(def);
  for (const [category, list] of groups) {
    const group = h('optgroup', '', '', select);
    group.label = category;
    for (const def of list) { const option = new Option(def.name, def.id, false, def.id === current); group.append(option); }
  }
  return select;
}

function field(label: string, control: HTMLElement, parent: Element) {
  const wrapper = h('label', 'explore-field', '', parent);
  h('span', '', label, wrapper);
  wrapper.append(control);
  return wrapper;
}

function renderConditions() {
  const list = $('conditions');
  list.replaceChildren();
  conditions.forEach((c, index) => {
    const def = defs.get(c.indicator)!;
    const card = h('li', 'explore-condition', '', list);
    card.dataset.index = String(index);
    const head = h('div', 'explore-condition-head', '', card);
    h('strong', '', 'Condición ' + (index + 1), head);
    const remove = h('button', 'explore-link', 'Eliminar', head);
    remove.type = 'button';
    remove.setAttribute('aria-label', 'Eliminar la condición ' + (index + 1));
    remove.addEventListener('click', () => { conditions.splice(index, 1); selected.clear(); renderConditions(); schedule(); });
    const grid = h('div', 'explore-condition-grid', '', card);

    const indicator = indicatorSelect(c.indicator);
    indicator.addEventListener('change', () => {
      const next = defs.get(indicator.value)!;
      const { condition, reset } = switchIndicator(c, def, next, next.coverage.latestPeriod ?? next.periods.at(-1)!);
      Object.assign(c, condition);
      notes.set(c, reset ? `Se ha reiniciado el valor porque la unidad cambió a ${unitOf(c) || 'sin unidad'}. Introduce un valor para ${next.name}.` : '');
      renderConditions(); schedule();
    });
    field('Indicador', indicator, grid);

    const metric = h('select');
    for (const m of metrics) {
      const disabled = m !== 'value' && def.periods.length < 2;
      const option = new Option(metricLabels[m], m, false, c.metric === m);
      option.disabled = disabled;
      metric.append(option);
    }
    metric.addEventListener('change', () => {
      const { condition, reset } = switchMetric(c, def, metric.value as Metric);
      Object.assign(c, condition);
      notes.set(c, reset ? `Se ha reiniciado el valor porque ahora se mide en ${unitOf(c) || 'sin unidad'}. Introduce un valor.` : '');
      renderConditions(); schedule();
    });
    field('Medida', metric, grid);

    if (c.metric !== 'value') {
      const horizon = h('select');
      for (const n of horizons) horizon.append(new Option(n + (n === 1 ? ' año' : ' años'), String(n), false, c.horizon === n));
      horizon.addEventListener('change', () => { c.horizon = Number(horizon.value); renderConditions(); schedule(); });
      field('Horizonte', horizon, grid);
    }

    const period = h('select');
    for (const p of [...def.periods].reverse()) period.append(new Option(statisticsPeriod(p) + (p === def.coverage.latestPeriod ? ' · último publicado' : ''), p, false, p === c.period));
    period.addEventListener('change', () => { c.period = period.value; renderConditions(); schedule(); });
    field(c.metric === 'value' ? 'Periodo' : 'Periodo final', period, grid);

    const op = h('select');
    for (const o of operators) op.append(new Option(operatorLabels[o], o, false, c.op === o));
    op.addEventListener('change', () => { c.op = op.value as Operator; if (c.op !== 'between') c.b = null; else c.b ??= c.a; renderConditions(); schedule(); });
    field('Operador', op, grid);

    const values = h('div', 'explore-values');
    const input = (value: number | null, label: string, onChange: (n: number | null) => void) => {
      const el = h('input', '', '', values);
      el.type = 'text';
      el.inputMode = 'decimal';
      el.value = value === null || Number.isNaN(value) ? '' : String(value).replace('.', ',');
      el.setAttribute('aria-label', label + ' de la condición ' + (index + 1));
      el.addEventListener('input', () => { const n = parseNumber(el.value); el.setAttribute('aria-invalid', String(n === null)); onChange(n); schedule(); });
      return el;
    };
    input(c.a, c.op === 'between' ? 'Límite inferior' : 'Valor', n => { c.a = n ?? NaN; });
    if (c.op === 'between') { h('span', '', 'y', values); input(c.b, 'Límite superior', n => { c.b = n ?? NaN; }); }
    h('span', 'explore-unit', unitOf(c), values);
    field('Valor', values, grid);

    const info = h('p', 'explore-condition-info', '', card);
    info.textContent = [
      'Periodo efectivo: ' + (c.metric === 'value' ? c.period : `${startPeriod(c.period, c.horizon)} → ${c.period}`),
      'Unidad: ' + unitOf(c), 'Frecuencia ' + frequencyLabel(def),
      def.discontinuities.length ? 'Serie con rupturas: no se comparan periodos separados por ellas.' : '',
    ].filter(Boolean).join(' · ');
    const note = notes.get(c);
    if (note) { const el = h('p', 'explore-condition-info explore-reset', note, card); el.setAttribute('role', 'status'); }
    const error = h('p', 'explore-error', '', card);
    error.dataset.conditionError = '';
    error.hidden = true;
  });
  $<HTMLButtonElement>('add').disabled = conditions.length >= maxConditions;
  $('add-note').textContent = conditions.length >= maxConditions ? `Máximo ${maxConditions} condiciones.` : '';
  $('empty-builder').hidden = conditions.length > 0;
}

// ---- Evaluación ----

function schedule() {
  clearTimeout(timer);
  timer = window.setTimeout(() => void run(), 140);
}

async function run() {
  const token = guard.next();
  const errors = conditions.map((c, i) => [i, validateCondition(defs.get(c.indicator), c)] as const);
  for (const [i, message] of errors) {
    const el = $('conditions').querySelectorAll<HTMLElement>('[data-condition-error]')[i];
    if (el) { el.hidden = !message; el.textContent = message ?? ''; }
  }
  writeUrl();
  if (!conditions.length || errors.some(([, message]) => message)) {
    results = []; evaluated = [];
    $('results').hidden = true;
    $('status').textContent = conditions.length ? 'Corrige las condiciones marcadas para ver resultados.' : 'Añade una condición o elige un ejemplo para empezar.';
    root.removeAttribute('aria-busy');
    return;
  }
  root.setAttribute('aria-busy', 'true');
  $('status').textContent = 'Cargando los datos de la consulta…';
  const ids = [...new Set(conditions.map(c => c.indicator))];
  try {
    await Promise.all(ids.map(load));
  } catch {
    if (!guard.isCurrent(token)) return;
    root.removeAttribute('aria-busy');
    $('status').textContent = 'No se han podido cargar los datos. Inténtalo de nuevo.';
    return;
  }
  if (!guard.isCurrent(token)) return; // cambió la consulta mientras se descargaba
  evaluated = conditions.map(c => ({ ...c }));
  results = evaluateQuery(engine, evaluated, catalog.municipalities.list);
  root.removeAttribute('aria-busy');
  $('status').textContent = '';
  renderResults();
}

// ---- Resultados ----

const verdictClass: Record<Verdict, string> = { pass: 'pass', fail: 'fail', unknown: 'unknown' };
const mapSwatch: Record<Verdict, string> = { pass: 'pass', fail: 'fail', unknown: 'suppressed' };
const verdictMark: Record<Verdict, string> = { pass: '✓', fail: '✕', unknown: '?' };

function badge(verdict: Verdict, parent: Element) {
  const el = h('span', 'explore-badge ' + verdictClass[verdict], '', parent);
  h('span', '', verdictMark[verdict], el).setAttribute('aria-hidden', 'true');
  el.append(verdictLabels[verdict]);
  return el;
}

function renderResults() {
  $('results').hidden = false;
  const { counts, reasons } = summarize(results);
  const total = results.length;
  for (const verdict of ['pass', 'fail', 'unknown'] as Verdict[]) {
    $('count-' + verdict).textContent = String(counts[verdict]);
  }
  $('coverage').textContent = `${counts.pass + counts.fail} de ${total} municipios con resultado acreditado · ${counts.unknown} indeterminados por falta de datos o de regla aplicable.`;
  $('periods').hidden = !(mixesPeriods(evaluated) || effectivePeriods(evaluated).length > 1);
  $('periods').textContent = 'Periodos efectivos: ' + effectivePeriods(evaluated).join(' · ') +
    (mixesPeriods(evaluated) ? '. La consulta combina ejercicios distintos: no es una fotografía de un único periodo.' : '.');
  const reasonList = $('reasons');
  reasonList.replaceChildren();
  for (const [reason, n] of reasons.slice(0, 6)) h('li', '', `${n} ${n === 1 ? 'municipio' : 'municipios'}: ${reason}`, reasonList);
  $('reasons-box').hidden = reasons.length === 0;
  drawMap();
  drawTable();
  updateCompare();
}

function drawMap() {
  const byCode = new Map(results.map(r => [r.code, r]));
  for (const shape of root.querySelectorAll<SVGPathElement>('[data-shape]')) {
    const r = byCode.get(shape.dataset.shape!);
    if (!r) continue;
    shape.dataset.swatch = mapSwatch[r.verdict];
    shape.querySelector('title')!.textContent = `${r.name} · ${verdictLabels[r.verdict]}`;
  }
}

function conditionHeader(c: Condition, i: number) {
  const def = defs.get(c.indicator)!;
  return `${i + 1}. ${c.metric === 'value' ? '' : metricLabels[c.metric] + ' ' + c.horizon + ' a. · '}${def.name}`;
}

function drawTable() {
  const table = $<HTMLTableElement>('table');
  const visible = sortResults(results, sort).filter(r => filter === 'all' || r.verdict === filter);
  const head = table.tHead!.rows[0];
  head.replaceChildren();
  const column = (label: string, key: Sort['key'] | null, sub = '') => {
    const th = h('th', '', '', head);
    th.scope = 'col';
    if (key) {
      th.setAttribute('aria-sort', sort.key === key ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none');
      const button = h('button', 'explore-sort', label, th);
      button.type = 'button';
      button.addEventListener('click', () => {
        sort = { key, direction: sort.key === key && sort.direction === 'asc' ? 'desc' : 'asc' };
        writeUrl(); drawTable();
      });
    } else th.textContent = label;
    if (sub) h('small', '', sub, th);
  };
  column('Municipio', 'name');
  evaluated.forEach((c, i) => column(conditionHeader(c, i), `c${i}`, `${c.metric === 'value' ? c.period : startPeriod(c.period, c.horizon) + ' → ' + c.period} · ${operatorLabels[c.op]} ${c.op === 'between' ? formatNumber(c.a) + ' y ' + formatNumber(c.b!) : formatNumber(c.a)} ${unitOf(c)}`));
  column('Resultado', null);
  column('Comparar', null);
  const body = table.tBodies[0];
  body.replaceChildren();
  for (const r of visible) {
    const tr = h('tr', '', '', body);
    tr.dataset.code = r.code;
    const name = h('th', '', '', tr);
    name.scope = 'row';
    const link = h('a', '', r.name.split('/')[0], name);
    link.href = `/municipios/${r.code}/`;
    r.outcomes.forEach((o, i) => {
      const td = h('div', 'explore-cell ' + verdictClass[o.verdict], '', h('td', '', '', tr));
      h('strong', '', o.shown, td);
      badge(o.verdict, td);
      if (o.reason) h('small', '', o.reason, td);
      if (o.availability && o.availability !== 'directo') h('small', 'explore-state', o.viaBound ? 'Cota oficial' : o.availability === 'calculado' ? 'Cálculo de InfoCs' : '', td);
      const check = h('button', 'explore-link', 'Comprobar', td);
      check.type = 'button';
      check.setAttribute('aria-label', `Comprobar la cifra de ${r.name.split('/')[0]} para la condición ${i + 1}`);
      check.addEventListener('click', () => void openCheck(r.code, i));
    });
    badge(r.verdict, h('td', 'explore-result', '', tr));
    const pick = h('td', '', '', tr);
    const box = h('input', '', '', pick);
    box.type = 'checkbox';
    box.checked = selected.has(r.code);
    box.setAttribute('aria-label', 'Seleccionar ' + r.name.split('/')[0] + ' para comparar');
    box.addEventListener('change', () => {
      if (box.checked && selected.size >= 4) { box.checked = false; $('compare-note').textContent = 'Puedes comparar hasta cuatro municipios.'; return; }
      if (box.checked) selected.add(r.code); else selected.delete(r.code);
      updateCompare();
    });
  }
  $('shown').textContent = `${visible.length} de ${results.length} municipios`;
  $('empty').hidden = visible.length > 0;
  $('empty').textContent = results.some(r => r.verdict === 'pass') || filter !== 'pass' ? 'Ningún municipio coincide con este filtro.' :
    'Ningún municipio cumple todas las condiciones con datos acreditados. Revisa los indeterminados: pueden cumplirlas si se publican más datos.';
}

function updateCompare() {
  const link = $<HTMLAnchorElement>('compare');
  const n = selected.size;
  $('compare-note').textContent = n < 2 ? 'Marca de dos a cuatro municipios de la tabla para abrirlos en el Comparador.' : `${n} municipios seleccionados.`;
  link.toggleAttribute('hidden', n < 2);
  if (n < 2) return;
  const first = evaluated.find(c => comparable.has(c.indicator));
  const codes = [...selected];
  link.href = first ? comparisonUrl(first.indicator, first.period, codes) : '/comparador/?municipios=' + codes.join(',');
}

async function openCheck(code: string, index: number) {
  const panel = $('check');
  panel.hidden = false;
  renderCheckStatus(panel, 'Comprobando la procedencia de esta cifra…');
  const c = evaluated[index];
  try {
    const trust = await trustEngine(fetchJson);
    await trust.ensure(c.indicator, code);
    const check = c.metric === 'value' ? checkValue(trust.statistics, c.indicator, code, c.period)
      : checkChange(trust.statistics, c.indicator, code, startPeriod(c.period, c.horizon), c.period);
    renderCheck(panel, check);
  } catch {
    renderCheckStatus(panel, 'No se ha podido cargar la comprobación. Inténtalo de nuevo.');
  }
  panel.focus();
  panel.scrollIntoView({ block: 'nearest' });
}

// ---- URL y exportación ----

function writeUrl() {
  const url = new URL(location.href);
  url.search = queryParams(conditions, sort, filter).toString();
  history.replaceState(history.state, '', url.href);
}

function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type: type + ';charset=utf-8' }));
  const a = h('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
for (const button of root.querySelectorAll<HTMLButtonElement>('[data-export]')) {
  button.addEventListener('click', () => {
    if (!results.length) return;
    const stamp = 'infocs-explorador';
    if (button.dataset.export === 'csv') download(stamp + '.csv', exportCsv(evaluated, results, defs), 'text/csv');
    else download(stamp + '.json', JSON.stringify(exportJson(evaluated, results, defs), null, 2) + '\n', 'application/json');
  });
}

// ---- Arranque ----

function applyPreset(id: string) {
  const preset = presets.find(p => p.id === id);
  if (!preset) return;
  conditions = preset.conditions.map(p => ({ ...newCondition(p.indicator), ...p, period: defs.get(p.indicator)!.coverage.latestPeriod! }));
  selected.clear();
  renderConditions();
  schedule();
}

async function start() {
  try {
    const response = await fetch(catalogUrl);
    if (!response.ok) throw new Error();
    catalog = await response.json() as StaticCatalog;
  } catch {
    $('status').textContent = 'No se ha podido cargar el catálogo estadístico. Recarga la página.';
    return;
  }
  defs = new Map(catalog.indicators.map(def => [def.id, def]));
  engine = createStatistics({ municipalities: catalog.municipalities.list, indicators: catalog.indicators, provider: bulkProvider(defs, files) });
  const restored = parseQuery(location.search, defs);
  conditions = restored.conditions; sort = restored.sort; filter = restored.filter;
  if (restored.dropped.length) $('status').textContent = `Se han ignorado ${restored.dropped.length} condiciones no válidas de la dirección.`;

  const presetBox = $('presets');
  for (const preset of presets) {
    const li = h('li', '', '', presetBox);
    const b = h('button', 'explore-preset', '', li);
    b.type = 'button';
    h('strong', '', preset.label, b);
    h('small', '', preset.description, b);
    b.addEventListener('click', () => applyPreset(preset.id));
  }
  $('add').addEventListener('click', () => {
    if (conditions.length >= maxConditions) return;
    conditions.push(newCondition(catalog.indicators[0].id));
    renderConditions(); schedule();
    $('conditions').querySelector<HTMLSelectElement>('li:last-child select')?.focus();
  });
  $('reset').addEventListener('click', () => { conditions = []; selected.clear(); sort = { key: 'name', direction: 'asc' }; filter = 'all'; renderConditions(); void run(); });
  for (const radio of root.querySelectorAll<HTMLInputElement>('[data-filter]')) {
    radio.checked = radio.value === filter;
    radio.addEventListener('change', () => { if (radio.checked) { filter = radio.value as Verdict | 'all'; writeUrl(); if (results.length) drawTable(); } });
  }
  $('app').hidden = false;
  renderConditions();
  void run();
}
void start();

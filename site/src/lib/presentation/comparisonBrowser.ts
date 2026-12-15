import { type AtlasDataset } from './atlas';
import {
  chartValue, comparisonCsv, comparisonRows, comparisonParams, comparisonValue, firstFreeTone, maxTowns, selectionCodes, selectionTones, townSearchKey,
  type ComparisonIndicator, type ComparisonTown, type SelectedComparisonTown,
} from './comparison';
import { drawComparisonHistory, lineSample, node } from './comparisonChart';
import { statisticsPeriod } from './statistics';
import { renderCheck, renderCheckStatus, trustEngine } from '../trust/client';
import { checkValue as check } from '../trust/model';

/** TRUST-01 · Comprobación de un valor individual. El motor de DATA-01 se carga solo al pedirse y la respuesta
 * se descarta si el indicador, el periodo o los municipios cambian mientras se descarga. */
const fetchJson = async (url: string) => { const r = await fetch(url); return r.status === 404 ? null : r.ok ? r.json() : null; };
const checkPanel = document.querySelector<HTMLElement>('[data-check-panel]')!;
const checkPending = 'Comprobando la procedencia de esta cifra…';
let checkRequest = 0;       // invalida respuestas obsoletas
let checkedCode: string | null = null; // municipio cuya comprobación sigue el usuario
let checkLoading = false;   // el indicador o su periodo se están cargando

function hideCheck(): void {
  checkPanel.hidden = true;
  checkPanel.replaceChildren();
  checkPanel.removeAttribute('aria-busy');
}

async function runCheck(code: string): Promise<void> {
  const id = data.id;
  const period = activePeriod;
  const ticket = ++checkRequest;
  checkedCode = code;
  checkPanel.hidden = false;
  checkPanel.setAttribute('aria-busy', 'true');
  renderCheckStatus(checkPanel, checkPending);
  try {
    const engine = await trustEngine(fetchJson);
    await engine.ensure(id, code);
    // Si cambió la selección durante la descarga, no se muestra nada de la anterior.
    if (ticket !== checkRequest || checkLoading || data.id !== id || activePeriod !== period || !codes.includes(code)) return;
    renderCheck(checkPanel, check(engine.statistics, id, code, period));
  } catch {
    if (ticket === checkRequest) renderCheckStatus(checkPanel, 'No se ha podido comprobar la procedencia de esta cifra.');
  } finally {
    if (ticket === checkRequest) checkPanel.removeAttribute('aria-busy');
  }
}

/** La selección activa cambió: se descarta lo obsoleto y se recarga si el municipio comprobado sigue en la
 * comparación. Con `loading` se deja el estado de carga y la recarga la completa quien termina la carga. */
function syncCheck(loading = checkLoading): void {
  checkRequest++;
  if (!checkedCode) { hideCheck(); return; }
  if (!codes.includes(checkedCode)) { checkedCode = null; hideCheck(); return; }
  if (loading) {
    checkPanel.hidden = false;
    checkPanel.setAttribute('aria-busy', 'true');
    renderCheckStatus(checkPanel, checkPending);
    return;
  }
  void runCheck(checkedCode);
}
const root = document.querySelector<HTMLElement>('[data-comparison]')!;
const field = <T extends HTMLElement = HTMLElement>(key: string) => root.querySelector<T>('[data-' + key + ']')!;
const category = field<HTMLSelectElement>('category');
const indicator = field<HTMLSelectElement>('indicator');
const period = field<HTMLSelectElement>('period');
const chart = field('chart');
const form = field<HTMLFormElement>('search');
const input = form.querySelector('input')!;
const choices = form.querySelector('datalist')!;
const initial = JSON.parse(document.getElementById('comparison-initial')!.textContent!) as {
  data: AtlasDataset; specs: ComparisonIndicator[]; municipalities: ComparisonTown[];
};
const specs = new Map(initial.specs.map(spec => [spec.id, spec]));
const municipalities = new Map(initial.municipalities.map(town => [town.code, town]));
const cache = new Map([[initial.data.id, initial.data]]);
const params = new URLSearchParams(location.search);
let codes = selectionCodes(params.get('municipios'), new Set(municipalities.keys()));
const tones = selectionTones(codes, params.get('colores'));
let data = initial.data;
let activePeriod = data.periods.at(-1)!;
let request = 0;
let ready = false;
let chartWidth = 0;

const towns = (): SelectedComparisonTown[] => codes.map(code => ({ ...municipalities.get(code)!, tone: tones.get(code)! }));
const rule = () => specs.get(data.id)!;
const set = (key: string, value: string) => { field(key).textContent = value; };

function shareSelection() {
  const local = new URL(location.href);
  local.search = comparisonParams(data.id, activePeriod, codes, tones).toString();
  history.replaceState(history.state, '', local.href);
}

function tone<T extends HTMLElement>(element: T, index: number) {
  element.dataset.tone = String(index);
  return element;
}

function renderSelection() {
  const list = towns().map(town => {
    const item = tone(node('li'), town.tone);
    const remove = node('button', '×');
    remove.type = 'button';
    remove.dataset.remove = town.code;
    remove.setAttribute('aria-label', 'Quitar ' + town.name);
    item.append(lineSample(), node('span', town.name.replaceAll('/', ' / ')), remove);
    return item;
  });
  field('towns').replaceChildren(...list);
  choices.replaceChildren(...initial.municipalities.filter(town => !codes.includes(town.code))
    .map(town => new Option(town.name, town.name)));
  input.disabled = codes.length >= maxTowns;
  form.querySelector('button')!.disabled = input.disabled;
  set('message', input.disabled ? 'Has seleccionado cuatro municipios. Quita uno para añadir otro.' :
    'Puedes seleccionar hasta cuatro municipios.');
}

function townCell(town: SelectedComparisonTown) {
  const item = tone(node('th', undefined, 'comparison-town'), town.tone);
  item.scope = 'row';
  const link = node('a', town.name.replaceAll('/', ' / '));
  link.href = '/municipios/' + town.code + '/';
  item.append(lineSample(), link);
  return item;
}

function drawCurrent(index: number, selected: SelectedComparisonTown[]) {
  const cells = selected.map(town => data.rows[town.code][index]);
  const values = cells.flatMap(cell => {
    const value = chartValue(cell);
    return value === null ? [] : [value];
  });
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const scale = max - min || 1;
  const zero = -min / scale * 100;
  const currentRows: HTMLTableRowElement[] = [];

  const bars = selected.map((town, i) => {
    const cell = cells[i];
    const value = chartValue(cell);
    const readout = comparisonValue(cell, data);
    const row = node('tr');
    const action = node('td');
    const button = node('button', 'Comprobar esta cifra', 'stat-check-button');
    button.type = 'button';
    button.addEventListener('click', () => void runCheck(town.code));
    action.append(button);
    row.append(townCell(town), node('td', readout), node('td', cell[1]), action);
    currentRows.push(row);

    const bar = tone(node('div', undefined, 'comparison-bar'), town.tone);
    const header = node('div', undefined, 'comparison-bar-head');
    const name = node('span', undefined, 'comparison-town');
    name.append(lineSample(), node('span', town.name.replaceAll('/', ' / ')));
    header.append(name, node('strong', value === null && !cell[2] ? cell[1] : readout));
    bar.append(header);
    if (value !== null) {
      const track = node('div', undefined, 'comparison-track');
      const fill = node('span', undefined, value === 0 ? 'comparison-zero' : 'comparison-fill');
      track.style.setProperty('--zero', zero + '%');
      fill.style.insetInlineStart = (Math.min(0, value) - min) / scale * 100 + '%';
      fill.style.width = value === 0 ? '3px' : Math.abs(value) / scale * 100 + '%';
      track.append(fill);
      bar.append(track);
    } else {
      bar.append(node('p', cell[2] ? cell[1] : ' ', 'comparison-bar-state'));
    }
    return bar;
  });
  field('bars').replaceChildren(...bars);
  field('current').replaceChildren(...currentRows);
}

function drawHistoricalTable() {
  if (!field<HTMLDetailsElement>('history-details').open) return;
  const rows = data.periods.slice().reverse().flatMap((key, reversedIndex) => towns().map(town => {
    const cell = data.rows[town.code][data.periods.length - reversedIndex - 1];
    const row = node('tr');
    row.append(node('td', statisticsPeriod(key)), townCell(town), node('td', comparisonValue(cell, data)), node('td', cell[1]));
    return row;
  }));
  field('history').replaceChildren(...rows);
}

function drawHistory() {
  if (!ready || codes.length < 2) return;
  chartWidth = chart.clientWidth;
  drawComparisonHistory(chart, data, rule(), towns(), activePeriod);
}

function draw() {
  field('results').hidden = codes.length < 2;
  field('empty').hidden = codes.length >= 2;
  if (codes.length < 2) return;
  const selected = towns();
  const label = rule().label;
  const date = statisticsPeriod(activePeriod);
  set('result-period', date);
  set('result-indicator', label);
  set('caption', label + ' · ' + date + ' · ' + data.unit);
  set('history-caption', 'Serie histórica · ' + label + ' · ' + data.unit);
  set('history-note', data.unit + '. La línea vertical marca el periodo seleccionado.' +
    (rule().breaks?.length ? ' Los trazos verticales señalan cambios de metodología o precisión.' : ''));
  const source = field<HTMLAnchorElement>('source');
  source.href = data.sourceUrl;
  source.textContent = data.source;
  set('note', data.note ?? '');
  field('note').hidden = !data.note;
  field('assigned').hidden = !data.id.startsWith('renta-');
  field('legend').replaceChildren(...selected.map(town => {
    const item = tone(node('li'), town.tone);
    item.append(lineSample(), node('span', town.name.replaceAll('/', ' / ')));
    return item;
  }));
  drawCurrent(data.periods.indexOf(activePeriod), selected);
  drawHistory();
  drawHistoricalTable();
}

function showIndicators(id?: string) {
  indicator.replaceChildren(...initial.specs.filter(spec => spec.category === category.value)
    .map(spec => new Option(spec.label, spec.id)));
  if (id) indicator.value = id;
}

function showPeriods(preferred: string) {
  activePeriod = data.periods.includes(preferred) ? preferred : data.periods.at(-1)!;
  period.replaceChildren(...data.periods.slice().reverse().map(key => new Option(statisticsPeriod(key), key)));
  period.value = activePeriod;
  period.disabled = data.periods.length < 2;
}

async function changeIndicator(preferred = activePeriod, share = true) {
  const id = indicator.value;
  const ticket = ++request;
  // Mientras carga no se puede comprobar el indicador anterior.
  checkLoading = true;
  checkRequest++;
  if (checkedCode) {
    checkPanel.hidden = false;
    checkPanel.setAttribute('aria-busy', 'true');
    renderCheckStatus(checkPanel, checkPending);
  }
  field('load-error').hidden = true;
  field('results').setAttribute('aria-busy', 'true');
  try {
    let next = cache.get(id);
    if (!next) {
      const response = await fetch(specs.get(id)?.url ?? '/atlas/datos/' + encodeURIComponent(id) + '.json');
      if (!response.ok) throw new Error('Indicador no disponible');
      next = await response.json() as AtlasDataset;
      cache.set(id, next);
    }
    if (ticket !== request) return;
    data = next;
    showPeriods(preferred);
    if (share) shareSelection();
    draw();
  } catch {
    if (ticket !== request) return;
    category.value = rule().category;
    showIndicators(data.id);
    field('load-error').hidden = false;
    set('load-error', 'No se ha podido cargar el indicador. Se mantiene la comparación anterior.');
  } finally {
    if (ticket === request) {
      checkLoading = false;
      field('results').removeAttribute('aria-busy');
      syncCheck(false);
    }
  }
}

/** MONEY-01: el bloque de gasto por áreas comparte esta selección. */
function announceTowns() {
  document.dispatchEvent(new CustomEvent('comparison:towns', { detail: towns() }));
}

function updateTowns() {
  renderSelection();
  draw();
  shareSelection();
  syncCheck();
  announceTowns();
}

form.addEventListener('submit', event => {
  event.preventDefault();
  if (codes.length >= maxTowns) return;
  const query = townSearchKey(input.value);
  if (!query) return;
  const names = (town: ComparisonTown) => [town.name, ...town.variants].map(townSearchKey);
  const exact = initial.municipalities.find(town => town.code === query || names(town).includes(query));
  const matches = exact ? [exact] : initial.municipalities.filter(town => names(town).some(name => name.includes(query)));
  if (matches.length !== 1) {
    set('message', matches.length ? 'Hay ' + matches.length + ' coincidencias. Escribe más letras o el código INE.' :
      'No se ha encontrado ese municipio.');
    return;
  }
  const [town] = matches;
  if (codes.includes(town.code)) {
    set('message', town.name + ' ya está en la selección.');
    return;
  }
  const slot = firstFreeTone(tones);
  if (slot === undefined) return;
  tones.set(town.code, slot);
  codes.push(town.code);
  input.value = '';
  updateTowns();
  if (input.disabled) field('towns').querySelector<HTMLButtonElement>('li:last-child button')?.focus();
  else input.focus();
});

field('towns').addEventListener('click', event => {
  if (!(event.target instanceof HTMLElement)) return;
  const code = event.target.closest('button')?.dataset.remove;
  if (!code) return;
  tones.delete(code);
  codes = codes.filter(value => value !== code);
  updateTowns();
  input.focus();
});

category.addEventListener('change', () => { showIndicators(); void changeIndicator(); });
indicator.addEventListener('change', () => { void changeIndicator(); });
period.addEventListener('change', () => {
  activePeriod = period.value;
  shareSelection();
  draw();
  syncCheck();
});

field('history-details').addEventListener('toggle', drawHistoricalTable);
new ResizeObserver(() => { if (chart.clientWidth !== chartWidth) drawHistory(); }).observe(chart);

for (const button of root.querySelectorAll<HTMLButtonElement>('[data-download]')) {
  button.addEventListener('click', () => {
    const format = button.dataset.download;
    const rows = comparisonRows(data, towns(), rule(), activePeriod);
    if (codes.length < 2 || !rows.length) return;
    const content = format === 'csv' ? comparisonCsv(data, rows) : JSON.stringify({
      indicador: data.id, denominacion: rule().label, periodo_seleccionado: activePeriod,
      fuente: data.source, url_fuente: data.sourceUrl, metodologia: data.note ?? null,
      rupturas: rule().breaks ?? [], observaciones: rows,
    }, null, 2);
    const url = URL.createObjectURL(new Blob([content], { type: (format === 'csv' ? 'text/csv' : 'application/json') + ';charset=utf-8' }));
    const anchor = node('a');
    anchor.href = url;
    anchor.download = 'infocs-' + data.id + '-' + codes.join('-') + '.' + format;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}

const sharedSpec = specs.get(params.get('indicador') ?? '') ?? rule();
category.value = sharedSpec.category;
showIndicators(sharedSpec.id);
showPeriods(params.get('periodo') ?? '');
renderSelection();
field('interface').hidden = false;
ready = true;
draw();
announceTowns();
if (sharedSpec.id !== data.id) void changeIndicator(params.get('periodo') ?? '', false);

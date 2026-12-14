import { comparisonUrl, defaultTowns } from './comparison';
import { atlasBands, atlasClass, atlasValue, type AtlasDataset } from './atlas';
import { statisticsPeriod } from './statistics';
import { renderCheck, renderCheckStatus, trustEngine } from '../trust/client';
import { checkValue as check } from '../trust/model';

/** TRUST-01 · Comprobación del municipio seleccionado. El motor de DATA-01 solo se carga al pedirse y la
 * respuesta se descarta si la selección (indicador, periodo o municipio) cambia mientras se descarga. */
const checkButton = document.querySelector<HTMLButtonElement>('[data-check-open]')!;
const checkSlot = document.querySelector<HTMLElement>('[data-check-slot]')!;
const fetchJson = async (url: string) => { const r = await fetch(url); return r.status === 404 ? null : r.ok ? r.json() : null; };
const checkPending = 'Comprobando la procedencia de esta cifra…';
let checkRequest = 0;      // invalida respuestas obsoletas
let checkShown = false;    // la comprobación sigue desplegada y debe corresponder a la selección activa
let datasetLoading = false; // el indicador o su periodo se están cargando

function hideCheck(): void {
  checkSlot.hidden = true;
  checkSlot.replaceChildren();
  checkSlot.removeAttribute('aria-busy');
  checkButton.setAttribute('aria-expanded', 'false');
}

async function runCheck(): Promise<void> {
  const code = selected;
  if (!code || datasetLoading) return;
  const id = dataset.id;
  const period = dataset.periods[currentPeriod];
  const ticket = ++checkRequest;
  checkShown = true;
  checkButton.setAttribute('aria-expanded', 'true');
  checkSlot.hidden = false;
  checkSlot.setAttribute('aria-busy', 'true');
  renderCheckStatus(checkSlot, checkPending);
  try {
    const engine = await trustEngine(fetchJson);
    await engine.ensure(id, code);
    // Si cambió la selección durante la descarga, no se muestra nada de la anterior.
    if (ticket !== checkRequest || datasetLoading || dataset.id !== id || dataset.periods[currentPeriod] !== period || selected !== code) return;
    renderCheck(checkSlot, check(engine.statistics, id, code, period));
  } catch {
    if (ticket === checkRequest) renderCheckStatus(checkSlot, 'No se ha podido comprobar la procedencia de esta cifra.');
  } finally {
    if (ticket === checkRequest) checkSlot.removeAttribute('aria-busy');
  }
}

/** La selección activa cambió: se invalida lo mostrado. Con `loading` se deja el estado de carga y la recarga
 * la completa quien termina la carga; sin él, se recarga aquí mismo si sigue desplegada. */
function checkSelectionChanged(loading: boolean): void {
  checkRequest++;
  if (!checkShown) { hideCheck(); return; }
  if (loading) {
    checkSlot.hidden = false;
    checkSlot.setAttribute('aria-busy', 'true');
    renderCheckStatus(checkSlot, checkPending);
  } else void runCheck();
}

checkButton.addEventListener('click', () => {
  if (checkShown) { checkShown = false; checkRequest++; hideCheck(); return; }
  void runCheck();
});

const root = document.querySelector<HTMLElement>('[data-atlas]')!;
const select = <T extends HTMLElement | SVGElement = HTMLElement>(key: string) => root.querySelector<T>('[data-' + key + ']')!;
const category = select<HTMLSelectElement>('category');
const indicator = select<HTMLSelectElement>('indicator');
const period = select<HTMLSelectElement>('period');
const svg = select<SVGSVGElement>('map');
const mapPanel = select('map-panel');
const tooltip = select('tooltip');
const table = select<HTMLDetailsElement>('atlas-table');
const search = select<HTMLFormElement>('search');
const searchInput = search.querySelector('input')!;
const initial = JSON.parse(document.getElementById('atlas-initial')!.textContent!) as {
  data: AtlasDataset; indicators: { id: string; label: string; category: string }[];
};
const specs = new Map(initial.indicators.map(spec => [spec.id, spec]));
const datasets = new Map([[initial.data.id, initial.data]]);
const municipalities = [...root.querySelectorAll<HTMLTableRowElement>('[data-row]')].map(row => {
  const code = row.dataset.row!;
  const shape = root.querySelector<SVGPathElement>('[data-shape="' + code + '"]')!;
  return {
    code, name: row.dataset.name!, variants: JSON.parse(row.dataset.variants!) as string[], row, shape,
    link: row.querySelector<HTMLAnchorElement>('a')!,
    valueCell: row.querySelector<HTMLElement>('[data-value]')!,
    stateCell: row.querySelector<HTMLElement>('[data-state]')!,
  };
});
const towns = new Map(municipalities.map(town => [town.code, town]));
let dataset = initial.data;
let currentPeriod = dataset.periods.length - 1;
let selected: string | null = null;
let request = 0;

const set = (key: string, value: string) => { select(key).textContent = value; };

function updateUrl() {
  const url = new URL(location.href);
  url.searchParams.set('indicador', dataset.id);
  url.searchParams.set('periodo', dataset.periods[currentPeriod]);
  if (selected) url.searchParams.set('municipio', selected);
  else url.searchParams.delete('municipio');
  history.replaceState(history.state, '', url.href);
}

function showTooltip(code: string | undefined, event: PointerEvent) {
  const town = code ? towns.get(code) : undefined;
  if (!town) {
    tooltip.hidden = true;
    return;
  }
  const cell = dataset.rows[town.code][currentPeriod];
  set('tooltip-name', town.name.replaceAll('/', ' / '));
  set('tooltip-value', atlasValue(cell, dataset.digits) + ' ' + dataset.unit);
  set('tooltip-state', cell[1]);
  tooltip.hidden = false;
  const panel = mapPanel.getBoundingClientRect();
  const x = event.clientX - panel.left;
  const y = event.clientY - panel.top;
  const above = y - tooltip.offsetHeight - 12;
  const top = above >= 8 ? above : y + 14;
  tooltip.style.left = Math.max(8, Math.min(x + 14, panel.width - tooltip.offsetWidth - 8)) + 'px';
  tooltip.style.top = Math.max(8, Math.min(top, panel.height - tooltip.offsetHeight - 8)) + 'px';
}

function updateSelection() {
  select<HTMLAnchorElement>('compare').href = comparisonUrl(dataset.id, dataset.periods[currentPeriod], selected ? [selected] : defaultTowns);
  const town = selected ? towns.get(selected) : undefined;
  if (!town) return;
  const [value, state, marker] = dataset.rows[town.code][currentPeriod];
  set('selected-name', town.name.replaceAll('/', ' / '));
  set('selected-value', value !== null || marker ? atlasValue(dataset.rows[town.code][currentPeriod], dataset.digits) : state);
  set('selected-unit', value !== null || marker ? dataset.unit : '');
  set('selected-state', value !== null || marker ? state + ' · ' : '');
  set('selected-period', statisticsPeriod(dataset.periods[currentPeriod]));
  const link = select<HTMLAnchorElement>('selected-link');
  link.href = town.link.href;
  link.hidden = false;
  select('selected-prompt').hidden = true;
  select('selected-data').hidden = false;
  checkButton.hidden = false;
  checkButton.disabled = datasetLoading;
  select<SVGUseElement>('outline').setAttribute('href', '#atlas-ine-' + town.code);
}

function showPeriod() {
  tooltip.hidden = true;
  const label = specs.get(dataset.id)!.label;
  const date = statisticsPeriod(dataset.periods[currentPeriod]);
  let numeric = 0;
  for (const town of municipalities) {
    const cell = dataset.rows[town.code][currentPeriod];
    const value = atlasValue(cell, dataset.digits);
    const exact = cell[0] !== null;
    if (exact) numeric++;
    town.shape.dataset.swatch = atlasClass(cell, dataset.limits);
    town.shape.querySelector('title')?.remove();
    town.valueCell.textContent = value;
    town.stateCell.textContent = cell[1];
  }
  set('map-title', label);
  set('map-period', date);
  set('legend-period', date);
  set('legend-unit', dataset.unit);
  set('coverage', numeric + ' de ' + municipalities.length + ' municipios con cifra');
  set('table-caption', label + ' · ' + date + ' · ' + dataset.unit);
  updateSelection();
}

function showDataset() {
  period.replaceChildren(...dataset.periods.slice().reverse().map(key => new Option(statisticsPeriod(key), key)));
  period.value = dataset.periods[currentPeriod];
  period.disabled = dataset.periods.length < 2;
  const legend = atlasBands(dataset.limits, dataset.digits).map(({ label, key }) => {
    const item = document.createElement('li');
    const swatch = document.createElement('span');
    swatch.className = 'atlas-swatch';
    swatch.dataset.swatch = key;
    item.append(swatch, label);
    return item;
  });
  select('legend-bands').replaceChildren(...legend);
  const source = select<HTMLAnchorElement>('source');
  source.href = dataset.sourceUrl;
  source.textContent = dataset.source;
  set('note', dataset.note ?? '');
  select('note').hidden = !dataset.note;
  showPeriod();
}

function showIndicators(id?: string) {
  indicator.replaceChildren(...initial.indicators.filter(spec => spec.category === category.value)
    .map(spec => new Option(spec.label, spec.id)));
  if (id) indicator.value = id;
}

async function changeIndicator(preferredPeriod = dataset.periods[currentPeriod], share = true) {
  const id = indicator.value;
  const token = ++request;
  // Mientras carga no se puede comprobar el indicador anterior.
  datasetLoading = true;
  checkButton.disabled = true;
  checkSelectionChanged(true);
  select('load-error').hidden = true;
  select('legend-bands').setAttribute('aria-busy', 'true');
  try {
    let next = datasets.get(id);
    if (!next) {
      const response = await fetch('/atlas/datos/' + encodeURIComponent(id) + '.json');
      if (!response.ok) throw new Error('No se pudo cargar el indicador.');
      next = await response.json() as AtlasDataset;
      datasets.set(id, next);
    }
    if (token !== request) return;
    dataset = next;
    const index = dataset.periods.indexOf(preferredPeriod);
    currentPeriod = index === -1 ? dataset.periods.length - 1 : index;
    showDataset();
    if (share) updateUrl();
  } catch {
    if (token !== request) return;
    category.value = specs.get(dataset.id)!.category;
    showIndicators(dataset.id);
    select('load-error').hidden = false;
    set('load-error', 'No se ha podido cargar el indicador. Se mantiene la vista anterior.');
  } finally {
    if (token === request) {
      datasetLoading = false;
      checkButton.disabled = false;
      select('legend-bands').removeAttribute('aria-busy');
      if (checkShown) void runCheck();
    }
  }
}

category.addEventListener('change', () => { showIndicators(); void changeIndicator(); });
indicator.addEventListener('change', () => { void changeIndicator(); });
period.addEventListener('change', () => {
  currentPeriod = dataset.periods.indexOf(period.value);
  showPeriod();
  updateUrl();
  checkSelectionChanged(datasetLoading);
});

const width = Number(svg.dataset.width);
const height = Number(svg.dataset.height);
let zoom = 1;
let x = 0;
let y = 0;
const zoomIn = root.querySelector<HTMLButtonElement>('[data-zoom="in"]')!;
const zoomOut = root.querySelector<HTMLButtonElement>('[data-zoom="out"]')!;

function redraw() {
  tooltip.hidden = true;
  x = Math.min(width - width / zoom, Math.max(0, x));
  y = Math.min(height - height / zoom, Math.max(0, y));
  svg.setAttribute('viewBox', [x, y, width / zoom, height / zoom].join(' '));
  svg.classList.toggle('atlas-zoomed', zoom > 1);
  zoomIn.disabled = zoom >= 7;
  zoomOut.disabled = zoom <= 1;
}

function adjustZoom(next: number, centerX = x + width / (2 * zoom), centerY = y + height / (2 * zoom)) {
  zoom = Math.min(7, Math.max(1, next));
  x = centerX - width / (2 * zoom);
  y = centerY - height / (2 * zoom);
  redraw();
}

for (const button of root.querySelectorAll<HTMLButtonElement>('[data-zoom]')) {
  button.addEventListener('click', () => {
    const step = button.dataset.zoom;
    adjustZoom(step === 'reset' ? 1 : step === 'in' ? zoom * 1.45 : zoom / 1.45);
  });
}

function locate(code: string, center: boolean, share = true) {
  const town = towns.get(code);
  if (!town) return;
  if (selected) towns.get(selected)?.shape.classList.remove('atlas-selected');
  selected = code;
  town.shape.classList.add('atlas-selected');
  updateSelection();
  if (center) {
    const [centerX, centerY] = town.shape.dataset.center!.split(',').map(Number);
    adjustZoom(Math.max(zoom, 2.4), centerX, centerY);
  }
  if (share) updateUrl();
  checkSelectionChanged(datasetLoading);
}

const normalize = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
search.addEventListener('input', () => { select('search-status').hidden = true; });
search.addEventListener('submit', event => {
  event.preventDefault();
  const query = normalize(searchInput.value);
  if (!query) return;
  const exact = municipalities.find(town => town.code === query ||
    [town.name, ...town.variants].some(name => normalize(name) === query));
  const matches = exact ? [exact] : municipalities.filter(town =>
    [town.name, ...town.variants].some(name => normalize(name).includes(query)));
  const status = select('search-status');
  status.hidden = matches.length === 1;
  if (matches.length !== 1) {
    set('search-status', matches.length ? 'Hay ' + matches.length + ' coincidencias. Escribe más letras o el código INE.' :
      'No se ha encontrado ese municipio.');
    return;
  }
  searchInput.value = matches[0].name;
  locate(matches[0].code, true);
});

root.querySelector('[href="#atlas-tabla"]')?.addEventListener('click', () => { table.open = true; });
for (const action of table.querySelectorAll<HTMLElement>('[data-table-action]')) action.hidden = false;
table.addEventListener('click', event => {
  if (!(event.target instanceof HTMLElement)) return;
  const code = event.target.closest<HTMLElement>('[data-locate]')?.dataset.locate;
  if (!code) return;
  locate(code, true);
  svg.focus();
});

type Drag = { id: number; left: number; top: number; x: number; y: number; shape?: string; moved: boolean };
let drag: Drag | undefined;
const shapeAt = (event: PointerEvent) => (event.target as Element).closest<SVGPathElement>('[data-shape]')?.dataset.shape;
svg.addEventListener('pointerover', event => {
  if (!drag && event.pointerType !== 'touch') showTooltip(shapeAt(event), event);
});
svg.addEventListener('pointerleave', () => { tooltip.hidden = true; });
svg.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || drag) return;
  const shape = shapeAt(event);
  drag = { id: event.pointerId, left: event.clientX, top: event.clientY, x, y, shape, moved: false };
  svg.setPointerCapture(event.pointerId);
});
svg.addEventListener('pointermove', event => {
  if (!drag) {
    if (event.pointerType !== 'touch') showTooltip(shapeAt(event), event);
    return;
  }
  if (drag.id !== event.pointerId) return;
  const dx = event.clientX - drag.left;
  const dy = event.clientY - drag.top;
  if (!drag.moved && Math.hypot(dx, dy) < 5) return;
  drag.moved = true;
  const ratio = Math.min(svg.clientWidth / width, svg.clientHeight / height) * zoom;
  if (!ratio) return;
  x = drag.x - dx / ratio;
  y = drag.y - dy / ratio;
  redraw();
});
svg.addEventListener('pointerup', event => {
  if (drag?.id === event.pointerId && !drag.moved && drag.shape) {
    locate(drag.shape, false);
    showTooltip(drag.shape, event);
  }
  if (drag?.id === event.pointerId) drag = undefined;
});
svg.addEventListener('lostpointercapture', event => { if (drag?.id === event.pointerId) drag = undefined; });
svg.addEventListener('keydown', event => {
  if (event.key === 'Escape') tooltip.hidden = true;
  const movement: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const direction = movement[event.key];
  if (!direction || zoom === 1) return;
  event.preventDefault();
  x += direction[0] * width / (zoom * 8);
  y += direction[1] * height / (zoom * 8);
  redraw();
});

showDataset();
redraw();

const shared = new URLSearchParams(location.search);
const sharedIndicator = specs.get(shared.get('indicador') ?? initial.data.id);
if (sharedIndicator) {
  category.value = sharedIndicator.category;
  showIndicators(sharedIndicator.id);
  void changeIndicator(shared.get('periodo') ?? '', false);
}
const sharedTown = shared.get('municipio');
if (sharedTown && towns.has(sharedTown)) {
  searchInput.value = towns.get(sharedTown)!.name;
  locate(sharedTown, true, false);
}

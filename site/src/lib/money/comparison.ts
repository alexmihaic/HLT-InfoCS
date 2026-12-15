/** MONEY-01 · Comparación del gasto por áreas entre dos y cuatro municipios, integrada en el Comparador. */
import { compareAreas, formatCents, formatEuros, formatPercent, formatSpread, pointDifference, unavailable,
  buildSpendingYear, type ComparisonRow } from './spending';
import { townSearchKey } from '../presentation/comparison';

interface Dataset {
  classification: string;
  labels: Record<string, string>;
  years: Record<string, { file: string; sha256: string; source: string;
    towns: Record<string, { total: number | null; population: number | null; areas: Record<string, number> }> }>;
}
type Town = { code: string; name: string; tone: number };
type Basis = 'amount' | 'capita' | 'percent';
const basisLabels: Record<Basis, string> = { amount: 'Importe total', capita: 'Euros por habitante', percent: 'Porcentaje del gasto total' };
const sentence = (label: string) => label[0] + label.slice(1).toLocaleLowerCase('es');

const root = document.querySelector<HTMLElement>('[data-spending-compare]');
if (root) {
  const names = new Map((JSON.parse(document.getElementById('comparison-initial')!.textContent!) as { municipalities: { code: string; name: string }[] })
    .municipalities.map(town => [town.code, town.name]));
  void townSearchKey;
  const yearSelect = root.querySelector<HTMLSelectElement>('[data-spending-year]')!;
  const basisSelect = root.querySelector<HTMLSelectElement>('[data-spending-basis]')!;
  const message = root.querySelector<HTMLElement>('[data-spending-message]')!;
  const table = root.querySelector<HTMLElement>('[data-spending-table]')!;
  const source = root.querySelector<HTMLElement>('[data-spending-source]')!;
  let dataset: Dataset | null = null;
  let towns: Town[] = [];

  const load = (async () => {
    try {
      const response = await fetch('/comparador/gasto-funcional.json');
      dataset = response.ok ? await response.json() as Dataset : null;
    } catch { dataset = null; }
    if (!dataset) { message.textContent = 'No se han podido cargar los datos de gasto. Inténtalo de nuevo más tarde.'; return; }
    for (const year of Object.keys(dataset.years).sort().reverse()) yearSelect.append(new Option(year, year));
    root.hidden = false;
  })();

  const cell = (text: string, classes = '') => { const td = document.createElement('td'); td.textContent = text; if (classes) td.className = classes; return td; };

  function draw() {
    if (!dataset) return;
    table.replaceChildren(); source.replaceChildren();
    if (towns.length < 2) { message.textContent = 'Añade al menos dos municipios arriba para comparar su gasto.'; return; }
    const year = dataset.years[yearSelect.value];
    const basis = basisSelect.value as Basis;
    const views = towns.map(town => {
      const entry = year.towns[town.code];
      return { town, entry, view: entry ? buildSpendingYear({ year: yearSelect.value, totalCents: entry.total, population: entry.population,
        items: Object.entries(entry.areas).map(([code, cents]) => ({ code, label: dataset!.labels[code], cents })) }) : null };
    });
    const missing = views.filter(item => !item.view).map(item => item.town.name.split('/')[0]);
    message.textContent = missing.length ? `CONPREL no publica un desglose de ${missing.join(', ')} para ${yearSelect.value}; se muestra como «Sin desglose».` :
      `${basisLabels[basis]} · ${yearSelect.value} · mismo ejercicio, clasificación y perímetro (presupuesto del ayuntamiento).`;
    const rows: ComparisonRow[] = compareAreas(views.map(({ town, view }) => ({ code: town.code, name: town.name, year: view })));
    const el = document.createElement('table');
    const head = el.createTHead().insertRow();
    head.append(Object.assign(document.createElement('th'), { scope: 'col', textContent: 'Área de gasto' }));
    for (const { town } of views) {
      const th = Object.assign(document.createElement('th'), { scope: 'col' });
      th.dataset.tone = String(town.tone);
      th.textContent = town.name.split('/')[0];
      head.append(th);
    }
    if (basis === 'percent') head.append(Object.assign(document.createElement('th'), { scope: 'col', textContent: 'Diferencia máxima' }));
    const body = el.createTBody();
    const text = (town: string, row: ComparisonRow) => {
      const value = row.cells.get(town)!;
      const view = views.find(item => item.town.code === town)!.view;
      if (!view) return 'Sin desglose';
      if (value.cents === null) return unavailable.absent;
      if (basis === 'amount') return formatCents(value.cents);
      if (basis === 'capita') return value.perCapita === null ? unavailable.capita : formatEuros(value.perCapita);
      return value.share === null ? unavailable.share : formatPercent(value.share);
    };
    for (const row of rows) {
      const tr = body.insertRow();
      const th = document.createElement('th');
      th.scope = 'row'; th.textContent = row.code === '0' ? 'Gasto en deuda pública' : sentence(row.label);
      tr.append(th);
      for (const { town } of views) tr.append(cell(text(town.code, row)));
      if (basis === 'percent') {
        const shares = views.map(({ town }) => row.cells.get(town.code)!.share).filter((value): value is number => value !== null);
        tr.append(cell(shares.length === views.length && shares.length > 1 ? formatSpread(pointDifference(Math.max(...shares), Math.min(...shares))!) : '—'));
      }
    }
    table.append(el);
    const link = Object.assign(document.createElement('a'), { href: year.source, textContent: 'Ministerio de Hacienda · ' + year.file });
    const classification = Object.assign(document.createElement('a'), { href: dataset.classification, textContent: 'Clasificación oficial' });
    source.append('Fuente: ', link, ' · ', classification, '. No se comparan políticas ni grupos de programas: solo las áreas, que comparten código y denominación oficial.');
  }

  document.addEventListener('comparison:towns', event => {
    towns = (event as CustomEvent<Town[]>).detail.map(town => ({ ...town, name: names.get(town.code) ?? town.name }));
    void load.then(draw);
  });
  yearSelect.addEventListener('change', draw);
  basisSelect.addEventListener('change', draw);
}

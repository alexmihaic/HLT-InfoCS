/** MONEY-01 · Interacción del explorador de gasto: lectura, ejercicio, evolución de una categoría y «Comprobar el gasto». */
import { renderCheck } from '../trust/client';
import { spendingCheck } from './check';
import { spendingModes, type SpendingMode } from './spending';

interface Embedded {
  code: string; name: string; classification: string; consulted: string; exports: { label: string; href: string }[];
  years: Record<string, { year: string; totalCents: number | null; population: number | null; populationSource: string | null;
    file: string; sha256: string; source: string; items: [string, string, number | null][] }>;
}

for (const section of document.querySelectorAll<HTMLElement>('[data-functional-spending]')) {
  const raw = section.querySelector('[data-spending-data]')?.textContent;
  if (!raw) continue;
  const embedded = JSON.parse(raw) as Embedded;
  const controls = section.querySelector<HTMLElement>('[data-functional-controls]')!;
  const yearSelect = section.querySelector<HTMLSelectElement>('[data-functional-year-select]')!;
  const panels = section.querySelectorAll<HTMLElement>('[data-functional-year]');
  const note = section.querySelector<HTMLElement>('[data-functional-note]')!;
  const historyDetails = section.querySelector<HTMLDetailsElement>('[data-functional-history]')!;
  const historySelect = section.querySelector<HTMLSelectElement>('[data-functional-history-select]')!;
  const checkPanel = section.querySelector<HTMLElement>('[data-spending-check]')!;

  const showYear = () => { for (const panel of panels) panel.hidden = panel.dataset.functionalYear !== yearSelect.value; };
  const showMode = (mode: SpendingMode) => { section.dataset.mode = mode; };
  const showHistory = () => {
    const value = historySelect.value;
    for (const row of section.querySelectorAll<HTMLElement>('[data-history-row]')) {
      const id = row.dataset.historyRow!;
      row.hidden = id === 'total' ? false : value === 'areas' ? row.dataset.level !== '0' : id !== value;
    }
  };
  const history = section.querySelector<HTMLElement>('[data-functional-history-picker]')!;

  showYear(); showHistory();
  controls.hidden = false;
  history.hidden = false;
  for (const button of section.querySelectorAll<HTMLElement>('[data-spend-history], [data-spend-check]')) button.hidden = false;
  yearSelect.addEventListener('change', showYear);
  historySelect.addEventListener('change', showHistory);
  for (const input of section.querySelectorAll<HTMLInputElement>('[data-functional-mode]')) {
    input.addEventListener('change', () => { if (input.checked && spendingModes.includes(input.value as SpendingMode)) showMode(input.value as SpendingMode); });
  }
  void note;

  section.addEventListener('click', event => {
    const target = (event.target as HTMLElement).closest<HTMLElement>('[data-spend-history], [data-spend-check]');
    if (!target) return;
    if (target.dataset.spendHistory) {
      historySelect.value = target.dataset.spendHistory;
      showHistory();
      historyDetails.open = true;
      historySelect.focus();
      historyDetails.scrollIntoView({ block: 'nearest' });
      return;
    }
    const code = target.dataset.spendCheck!;
    const year = embedded.years[target.dataset.year!];
    const item = year?.items.find(([id]) => id === code);
    if (!year || !item) return;
    const parentCode = code.length > 1 ? code.slice(0, -1) : null;
    const parent = parentCode ? year.items.find(([id]) => id === parentCode) : undefined;
    renderCheck(checkPanel, spendingCheck({
      code: embedded.code, name: embedded.name, classification: embedded.classification, consulted: embedded.consulted, exports: embedded.exports,
      year: { year: year.year, totalCents: year.totalCents, population: year.population, populationSource: year.populationSource,
        file: year.file, sha256: year.sha256, source: year.source },
      item: { code, label: item[1], cents: item[2], parentCode, parentLabel: parent?.[1] ?? null, parentCents: parent?.[2] ?? null },
    }));
    checkPanel.focus();
    checkPanel.scrollIntoView({ block: 'nearest' });
  });
}

/**
 * MONEY-01 · Modelo del gasto funcional de un ayuntamiento. Opera sobre los céntimos originales de CONPREL y
 * sobre el gasto total liquidado como único denominador: no renormaliza los porcentajes para que sumen 100 y
 * conserva, como diferencias explícitas, lo que los niveles de la clasificación no explican. Sin HTML.
 */
export const spendingModes = ['per100', 'amount', 'percent', 'capita'] as const;
export type SpendingMode = (typeof spendingModes)[number];
export const spendingModeLabels: Record<SpendingMode, string> = {
  per100: 'Por cada 100 €', amount: 'Importe', percent: 'Porcentaje', capita: 'Por habitante',
};
export const levelNames = ['Área', 'Política', 'Grupo de programas'] as const;

export interface SpendingInput {
  year: string;
  totalCents: number | null;
  population: number | null;
  /** Categorías con importe publicado en el fichero. Una categoría ausente no aparece aquí. */
  items: readonly { code: string; label: string; cents: number }[];
}
export interface SpendingNode {
  code: string;
  level: 0 | 1 | 2;
  label: string;
  /** Null si el fichero no publica importe para esta categoría pero sí para alguna descendiente. */
  cents: number | null;
  parent: string | null;
  /** 100 × importe / gasto total liquidado. Null sin denominador válido. */
  share: number | null;
  /** Porcentaje respecto a su categoría superior. Null si la superior no tiene un importe positivo mayor o igual. */
  parentShare: number | null;
  /** Euros por habitante. Null sin padrón compatible. */
  perCapita: number | null;
  children: SpendingNode[];
}
export interface SpendingYear {
  year: string;
  totalCents: number | null;
  population: number | null;
  areas: SpendingNode[];
  nodes: Map<string, SpendingNode>;
  /** Total liquidado menos la suma de cada nivel. Null cuando falta el total o el nivel. */
  levelGaps: (number | null)[];
  proportional: { ok: true; remainderCents: number } | { ok: false; reason: string };
  perCapitaTotal: number | null;
}

const validDenominator = (total: number | null): total is number => total !== null && Number.isSafeInteger(total) && total > 0;
const validPopulation = (population: number | null): population is number =>
  population !== null && Number.isSafeInteger(population) && population > 0;

export function buildSpendingYear({ year, totalCents, population, items }: SpendingInput): SpendingYear {
  const denominator = validDenominator(totalCents) ? totalCents : null;
  const residents = validPopulation(population) ? population : null;
  const nodes = new Map<string, SpendingNode>();
  const published = new Map(items.map(item => [item.code, item]));
  const ensure = (code: string): SpendingNode => {
    const existing = nodes.get(code);
    if (existing) return existing;
    const item = published.get(code);
    const level = (code.length - 1) as 0 | 1 | 2;
    const cents = item?.cents ?? null;
    const node: SpendingNode = {
      code, level, label: item?.label ?? code, cents, parent: code.length > 1 ? code.slice(0, -1) : null,
      share: cents !== null && denominator !== null ? 100 * cents / denominator : null,
      parentShare: null,
      perCapita: cents !== null && residents !== null ? cents / 100 / residents : null,
      children: [],
    };
    nodes.set(code, node);
    return node;
  };
  const sorted = [...items].sort((a, b) => a.code.localeCompare(b.code, 'es'));
  for (const item of sorted) if (/^\d{1,3}$/.test(item.code)) ensure(item.code);
  // Una descendiente sin su superior publicada conserva su lugar en el árbol con un contenedor sin importe.
  const queue = [...nodes.values()];
  for (const node of queue) {
    if (!node.parent) continue;
    const known = nodes.has(node.parent);
    const parent = ensure(node.parent);
    if (!known) queue.push(parent);
    parent.children.push(node);
  }
  for (const node of nodes.values()) {
    const parent = node.parent ? nodes.get(node.parent) : null;
    if (parent?.cents != null && parent.cents > 0 && node.cents !== null && node.cents >= 0 && node.cents <= parent.cents) {
      node.parentShare = 100 * node.cents / parent.cents;
    }
  }
  const byAmount = (a: SpendingNode, b: SpendingNode) => (b.cents ?? -1) - (a.cents ?? -1) || a.code.localeCompare(b.code, 'es');
  for (const node of nodes.values()) node.children.sort(byAmount);
  const areas = [...nodes.values()].filter(node => node.level === 0).sort(byAmount);

  const levelSums = [0, 1, 2].map(level => {
    const rows = items.filter(item => item.code.length === level + 1);
    return rows.length ? rows.reduce((sum, item) => sum + item.cents, 0) : null;
  });
  const levelGaps = levelSums.map(sum => totalCents === null || sum === null ? null : totalCents - sum);
  const areaItems = items.filter(item => item.code.length === 1);
  let proportional: SpendingYear['proportional'];
  if (denominator === null) proportional = { ok: false, reason: 'No hay un gasto total liquidado válido que sirva de denominador.' };
  else if (!areaItems.length) proportional = { ok: false, reason: 'El fichero no publica áreas de gasto para este ejercicio.' };
  else if (areaItems.some(item => item.cents < 0)) proportional = { ok: false, reason: 'Hay importes negativos, que una barra proporcional no puede representar.' };
  else if ((levelSums[0] ?? 0) > denominator) proportional = { ok: false, reason: 'La suma de las áreas supera el gasto total liquidado.' };
  else proportional = { ok: true, remainderCents: denominator - (levelSums[0] ?? 0) };
  return { year, totalCents, population: residents, areas, nodes, levelGaps, proportional,
    perCapitaTotal: totalCents !== null && residents !== null ? totalCents / 100 / residents : null };
}

const euro2 = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' });
const decimal1 = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1 });
const NBSP = ' ';

/** Importe en euros con céntimos. */
export const formatCents = (cents: number) => euro2.format(cents / 100) + NBSP + '€';
/** Euros con dos decimales; un valor positivo que se redondearía a cero se muestra como «<0,01 €». */
export const formatEuros = (value: number) => value > 0 && Math.round(value * 100) === 0 ? '<0,01' + NBSP + '€' : euro2.format(value) + NBSP + '€';
/** Porcentaje con un decimal; un valor positivo que se redondearía a cero se muestra como «<0,1 %». */
export const formatPercent = (value: number) => value > 0 && Math.round(value * 10) === 0 ? '<0,1' + NBSP + '%' : decimal1.format(value) + NBSP + '%';

export const unavailable = {
  absent: 'Sin importe publicado',
  share: 'Sin gasto total válido',
  capita: 'Sin padrón compatible',
} as const;

/** Texto de cada modo para una categoría. Un cero oficial se distingue de una categoría ausente. */
export function modeTexts(node: Pick<SpendingNode, 'cents' | 'share' | 'perCapita'>): Record<SpendingMode, string> {
  if (node.cents === null) return { per100: unavailable.absent, amount: unavailable.absent, percent: unavailable.absent, capita: unavailable.absent };
  return {
    amount: formatCents(node.cents) + (node.cents === 0 ? ' · cero oficial' : ''),
    per100: node.share === null ? unavailable.share : formatEuros(node.share),
    percent: node.share === null ? unavailable.share : formatPercent(node.share),
    capita: node.perCapita === null ? unavailable.capita : formatEuros(node.perCapita),
  };
}

/** Las áreas oficiales se publican en mayúsculas; en pantalla se muestran en minúscula con inicial mayúscula. */
export const displayLabel = (label: string) =>
  label === label.toLocaleUpperCase('es') ? label[0] + label.slice(1).toLocaleLowerCase('es') : label;

/** Texto de la parte de una categoría en su superior, o null si no es válida. */
export const parentShareText = (node: SpendingNode, parent: SpendingNode | undefined) =>
  node.parentShare === null || !parent ? null : formatPercent(node.parentShare) + ' de «' + displayLabel(parent.label) + '»';

/** Ancho real de un segmento de barra, en porcentaje del gasto total. Nunca se amplía artificialmente. */
export const segmentWidth = (cents: number, total: number) => cents > 0 ? 100 * cents / total : 0;
/** Por debajo de este porcentaje un segmento no se distingue en la barra: se indica aparte, sin dibujarlo con otro ancho. */
export const tinyShare = 0.5;
export const isTiny = (share: number | null) => share !== null && share > 0 && share < tinyShare;

// ---- Comparación municipal (solo áreas: mismo ejercicio, mismo clasificador y mismo perímetro) ----
export interface ComparisonTownInput { code: string; name: string; year: SpendingYear | null }
export interface ComparisonCell { cents: number | null; share: number | null; perCapita: number | null }
export interface ComparisonRow { code: string; label: string; cells: Map<string, ComparisonCell> }

export function compareAreas(towns: readonly ComparisonTownInput[]): ComparisonRow[] {
  const labels = new Map<string, string>();
  for (const { year } of towns) for (const area of year?.areas ?? []) if (!labels.has(area.code)) labels.set(area.code, area.label);
  return [...labels].sort(([a], [b]) => a.localeCompare(b, 'es')).map(([code, label]) => ({
    code, label,
    cells: new Map(towns.map(({ code: town, year }) => {
      const node = year?.nodes.get(code);
      return [town, { cents: node?.cents ?? null, share: node?.share ?? null, perCapita: node?.perCapita ?? null }];
    })),
  }));
}

/** Diferencia entre dos porcentajes, en puntos porcentuales. */
export const pointDifference = (a: number | null, b: number | null) => a === null || b === null ? null : a - b;
const points = new Intl.NumberFormat('es-ES', { signDisplay: 'exceptZero', maximumFractionDigits: 1 });
export const formatPoints = (value: number) => Math.round(value * 10) === 0 ? '0,0 p. p.' : points.format(value) + NBSP + 'p.' + NBSP + 'p.';
/** Diferencia máxima entre municipios: es una amplitud, no tiene signo. */
export const formatSpread = (value: number) => Math.round(Math.abs(value) * 10) === 0 ? '0,0 p. p.' : decimal1.format(Math.abs(value)) + NBSP + 'p.' + NBSP + 'p.';

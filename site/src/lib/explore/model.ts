/**
 * EXPLORE-01 · Consultas multicriterio sobre los 135 municipios. Solo contiene lo propio del explorador (condiciones,
 * evaluación con tres resultados, URL, ordenación y exportación). Los valores, las disponibilidades, las rupturas y las
 * variaciones los resuelve el motor de DATA-01 (`Statistics`), sin reglas paralelas.
 */
import type { Statistics } from '../catalog/engine.ts';
import { availabilityLabels, directAvailabilities, type Availability, type IndicatorDef, type Observation } from '../catalog/types.ts';

export const maxConditions = 5;
export const horizons = [1, 5, 10] as const;
export const operators = ['gt', 'gte', 'lt', 'lte', 'eq', 'between'] as const;
export type Operator = (typeof operators)[number];
export const operatorLabels: Record<Operator, string> = {
  gt: 'mayor que', gte: 'mayor o igual que', lt: 'menor que', lte: 'menor o igual que', eq: 'igual a', between: 'entre',
};
export const operatorSymbols: Record<Operator, string> = { gt: '>', gte: '≥', lt: '<', lte: '≤', eq: '=', between: 'entre' };
export const metrics = ['value', 'change_pct', 'change_abs'] as const;
export type Metric = (typeof metrics)[number];
export const metricLabels: Record<Metric, string> = { value: 'Valor', change_pct: 'Variación porcentual', change_abs: 'Variación absoluta' };

export interface Condition {
  indicator: string;
  metric: Metric;
  /** Años hacia atrás desde el periodo final; solo en variaciones. */
  horizon: number;
  /** Periodo final (o único). Siempre explícito: el último publicado se propone, no se sustituye en silencio. */
  period: string;
  op: Operator;
  a: number;
  b: number | null;
}

export type Verdict = 'pass' | 'fail' | 'unknown';
export const verdictLabels: Record<Verdict, string> = { pass: 'Cumple', fail: 'No cumple', unknown: 'Indeterminado' };
export interface Outcome {
  verdict: Verdict;
  /** Valor tal como se muestra (con su marca original si es una cota o supresión). */
  shown: string;
  /** Número usado para ordenar; null si no hay valor exacto. */
  sort: number | null;
  period: string;
  /** Periodo inicial de una variación. */
  from: string | null;
  availability: Availability | null;
  /** La conclusión se deduce de una cota oficial (supresión o mínimo), no de un valor exacto. */
  viaBound: boolean;
  reason: string | null;
}
export interface TownResult { code: string; name: string; verdict: Verdict; outcomes: Outcome[] }

// ---- Validación ----

export function startPeriod(end: string, horizon: number): string {
  return String(Number(end.slice(0, 4)) - horizon) + end.slice(4);
}

export function validateCondition(def: IndicatorDef | undefined, c: Condition): string | null {
  if (!def) return 'Indicador desconocido.';
  if (!metrics.includes(c.metric) || !operators.includes(c.op)) return 'Medida u operador no válidos.';
  if (!def.periods.includes(c.period)) return 'El periodo no consta entre los publicados.';
  if (!Number.isFinite(c.a) || (c.op === 'between' && (c.b === null || !Number.isFinite(c.b)))) return 'Introduce un número válido.';
  if (c.op === 'between' && c.b! < c.a) return 'El límite inferior debe ser menor o igual que el superior.';
  if (c.metric !== 'value' && !horizons.includes(c.horizon as 1 | 5 | 10)) return 'El horizonte debe ser de 1, 5 o 10 años.';
  if (c.metric !== 'value' && !def.operations.includes('change_abs')) return 'El indicador no admite variaciones.';
  return null;
}

/** Acepta «1.234,5», «1234,5» y «1234.5». Devuelve null si no es un número. */
export function parseNumber(text: string): number | null {
  const t = text.trim().replace(/\s/g, '');
  if (!t) return null;
  const normalized = /^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t) ? t.replaceAll('.', '').replace(',', '.') : t.replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(normalized)) return null;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

/**
 * El umbral conserva su significado si la medida es la misma y la unidad coincide (un porcentaje es siempre «%»).
 * Valor, variación porcentual y variación absoluta son magnitudes distintas aunque compartan unidad.
 */
export function thresholdCompatible(before: { metric: Metric; unit: string }, after: { metric: Metric; unit: string }): boolean {
  if (before.metric !== after.metric) return false;
  return before.metric === 'change_pct' || before.unit === after.unit;
}
const unitFor = (def: IndicatorDef, metric: Metric) => metric === 'change_pct' ? '%' : def.unit;

/** Cambia el indicador. Devuelve la condición nueva y si se han reiniciado el valor o valores por cambiar su significado. */
export function switchIndicator(c: Condition, from: IndicatorDef, to: IndicatorDef, period: string): { condition: Condition; reset: boolean } {
  const keep = thresholdCompatible({ metric: c.metric, unit: unitFor(from, c.metric) }, { metric: c.metric, unit: unitFor(to, c.metric) });
  return { reset: !keep, condition: { ...c, indicator: to.id, period, a: keep ? c.a : NaN, b: keep ? c.b : (c.op === 'between' ? NaN : null) } };
}

/** Cambia la medida. Si cambia, el significado del umbral cambia y se reinicia. */
export function switchMetric(c: Condition, def: IndicatorDef, metric: Metric): { condition: Condition; reset: boolean } {
  const keep = thresholdCompatible({ metric: c.metric, unit: unitFor(def, c.metric) }, { metric, unit: unitFor(def, metric) });
  const op = metric === 'change_pct' && c.op === 'eq' ? 'gte' : c.op;
  return { reset: !keep, condition: { ...c, metric, op, a: keep ? c.a : NaN, b: keep ? c.b : (op === 'between' ? NaN : null) } };
}

// ---- Evaluación ----

/** Conjunto en el que se sabe que está el valor: exacto o una cota oficial. */
interface Interval { lo: number; loClosed: boolean; hi: number; hiClosed: boolean }
const exact = (v: number): Interval => ({ lo: v, loClosed: true, hi: v, hiClosed: true });

function holds(iv: Interval, op: Exclude<Operator, 'between'>, x: number): Verdict {
  const aboveX = iv.lo > x || (iv.lo === x && !iv.loClosed);      // todo el conjunto es > x
  const atLeastX = iv.lo >= x;                                       // todo es >= x
  const belowX = iv.hi < x || (iv.hi === x && !iv.hiClosed);       // todo es < x
  const atMostX = iv.hi <= x;                                        // todo es <= x
  switch (op) {
    case 'gt': return aboveX ? 'pass' : atMostX ? 'fail' : 'unknown';
    case 'gte': return atLeastX ? 'pass' : belowX ? 'fail' : 'unknown';
    case 'lt': return belowX ? 'pass' : atLeastX ? 'fail' : 'unknown';
    case 'lte': return atMostX ? 'pass' : aboveX ? 'fail' : 'unknown';
    case 'eq': {
      if (iv.lo === x && iv.hi === x && iv.loClosed && iv.hiClosed) return 'pass';
      return aboveX || belowX ? 'fail' : 'unknown';
    }
  }
}

export function decide(iv: Interval, c: Pick<Condition, 'op' | 'a' | 'b'>): Verdict {
  if (c.op !== 'between') return holds(iv, c.op, c.a);
  const low = holds(iv, 'gte', c.a), high = holds(iv, 'lte', c.b!);
  return low === 'fail' || high === 'fail' ? 'fail' : low === 'pass' && high === 'pass' ? 'pass' : 'unknown';
}

const none = (c: Condition, from: string | null, reason: string, availability: Availability | null = null, shown = 'Sin valor'): Outcome =>
  ({ verdict: 'unknown', shown, sort: null, period: c.period, from, availability, viaBound: false, reason });

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;

const decimals = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2, useGrouping: 'always' });
export const formatNumber = (value: number) => decimals.format(value);
const signed = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2, signDisplay: 'exceptZero', useGrouping: 'always' });

function evaluateValue(stats: Statistics, def: IndicatorDef, c: Condition, code: string): Outcome {
  const found = stats.observation(c.indicator, code, c.period);
  if (!found.ok) return none(c, null, found.issue.message, null, 'Sin fila');
  const o: Observation = found.data;
  const label = availabilityLabels[o.availability];
  const unit = def.unit ? ' ' + def.unit : '';
  if (o.availability === 'asignado') {
    return { ...none(c, null, 'Valor asignado por el INE: no es una medición municipal independiente y no se evalúa.', o.availability),
      shown: o.value === null ? 'Sin valor' : formatNumber(o.value) + unit + ' (asignado)' };
  }
  if (o.availability === 'estimacion' || o.availability === 'provisional') {
    return { ...none(c, null, `${label}: queda fuera de la evaluación estricta.`, o.availability),
      shown: o.value === null ? 'Sin valor' : formatNumber(o.value) + unit + (o.availability === 'provisional' ? ' (provisional)' : ' (estimación)') };
  }
  if (o.value !== null && (directAvailabilities.has(o.availability) || o.availability === 'calculado')) {
    const verdict = decide(exact(o.value), c);
    return { verdict, shown: formatNumber(o.value) + unit, sort: o.value, period: c.period, from: null, availability: o.availability, viaBound: false, reason: null };
  }
  if (o.bound && (o.availability === 'suprimido' || o.availability === 'minimo')) {
    const iv: Interval = o.bound.op === '<'
      ? { lo: -Infinity, loClosed: false, hi: o.bound.n, hiClosed: false } : { lo: o.bound.n, loClosed: true, hi: Infinity, hiClosed: false };
    const verdict = decide(iv, c);
    const mark = o.raw ?? (o.bound.op === '<' ? '<' : '≥') + o.bound.n;
    return { verdict, shown: mark + unit, sort: null, period: c.period, from: null, availability: o.availability, viaBound: true,
      reason: verdict === 'unknown' ? `${label} (${mark}): la cota no basta para decidir la condición.`
        : `Se decide por la cota oficial publicada (${mark}), no por un valor exacto.` };
  }
  const where = o.availability === 'sin_fila' ? ` (${def.organization})` : '';
  return none(c, null, `${label}${where}. No se interpreta como cero ni se sustituye por otro periodo.`, o.availability, 'Sin valor');
}

function evaluateChange(stats: Statistics, def: IndicatorDef, c: Condition, code: string): Outcome {
  const from = startPeriod(c.period, c.horizon);
  if (!def.periods.includes(from)) {
    return none(c, from, `El periodo inicial ${from} no consta entre los publicados: no se sustituye por otro.`, null, 'Sin periodo inicial');
  }
  const result = stats.change(c.indicator, code, from, c.period);
  if (!result.ok) return none(c, from, result.issue.message, null, 'No calculable');
  const { absolute, percent } = result.data;
  let value: number | null;
  let shown: string;
  if (c.metric === 'change_pct') {
    if (percent === null) return none(c, from, 'El valor inicial es cero: la variación porcentual no está definida.', result.data.from.availability, 'No definida');
    value = round(percent, 2);
    shown = signed.format(value) + ' %';
  } else {
    value = round(absolute, 6);
    shown = signed.format(value) + (def.unit ? ' ' + def.unit : '');
  }
  return { verdict: decide(exact(value), c), shown, sort: value, period: c.period, from, availability: result.data.to.availability, viaBound: false, reason: null };
}

export function evaluateCondition(stats: Statistics, c: Condition, code: string): Outcome {
  const def = stats.getIndicator(c.indicator);
  if (!def) return none(c, null, 'Indicador desconocido.');
  return c.metric === 'value' ? evaluateValue(stats, def, c, code) : evaluateChange(stats, def, c, code);
}

/** Una condición incumplida de manera acreditada descarta el municipio aunque otras sean indeterminadas. */
export const combine = (verdicts: readonly Verdict[]): Verdict =>
  verdicts.includes('fail') ? 'fail' : verdicts.every(v => v === 'pass') && verdicts.length > 0 ? 'pass' : 'unknown';

export function evaluateQuery(stats: Statistics, conditions: readonly Condition[], towns: readonly { code: string; name: string }[]): TownResult[] {
  return towns.map(({ code, name }) => {
    const outcomes = conditions.map(c => evaluateCondition(stats, c, code));
    return { code, name, verdict: combine(outcomes.map(o => o.verdict)), outcomes };
  });
}

export function summarize(results: readonly TownResult[]) {
  const counts: Record<Verdict, number> = { pass: 0, fail: 0, unknown: 0 };
  const reasons = new Map<string, number>();
  for (const result of results) {
    counts[result.verdict]++;
    if (result.verdict !== 'unknown') continue;
    // Motivo de la indeterminación: el de cada condición indeterminada (sin repetir por municipio).
    for (const reason of new Set(result.outcomes.filter(o => o.verdict === 'unknown' && o.reason).map(o => o.reason!))) {
      reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
    }
  }
  return { counts, reasons: [...reasons].sort((x, y) => y[1] - x[1]) };
}

/** Periodos efectivos distintos entre condiciones: la consulta no es una fotografía de un único ejercicio. */
export function effectivePeriods(conditions: readonly Condition[]) {
  return [...new Set(conditions.map(c => c.metric === 'value' ? c.period : `${startPeriod(c.period, c.horizon)} → ${c.period}`))];
}
export const mixesPeriods = (conditions: readonly Condition[]) => new Set(conditions.map(c => c.period)).size > 1;

// ---- Ordenación (sin puntuaciones: solo por una columna concreta) ----

export type SortKey = 'name' | `c${number}`;
export interface Sort { key: SortKey; direction: 'asc' | 'desc' }
export function sortResults(results: readonly TownResult[], sort: Sort): TownResult[] {
  const sign = sort.direction === 'asc' ? 1 : -1;
  const byName = (a: TownResult, b: TownResult) => a.name.localeCompare(b.name, 'es');
  const index = sort.key === 'name' ? -1 : Number(sort.key.slice(1));
  return [...results].sort((a, b) => {
    if (index < 0) return sign * byName(a, b);
    const [x, y] = [a.outcomes[index]?.sort ?? null, b.outcomes[index]?.sort ?? null];
    if (x === null || y === null) return x === y ? byName(a, b) : x === null ? 1 : -1; // sin valor exacto, siempre al final
    return x === y ? byName(a, b) : sign * (x - y);
  });
}

// ---- URL ----

const metricCode: Record<Metric, string> = { value: 'v', change_pct: 'p', change_abs: 'a' };
const metricFromCode = new Map(Object.entries(metricCode).map(([metric, code]) => [code, metric as Metric]));

export function encodeCondition(c: Condition): string {
  const num = (n: number | null) => n !== null && Number.isFinite(n) ? n : ''; // un valor reiniciado no se escribe como «NaN»
  return [c.indicator, metricCode[c.metric], c.period, c.metric === 'value' ? 0 : c.horizon, c.op, num(c.a), ...(c.op === 'between' ? [num(c.b)] : [])].join('~');
}
export function decodeCondition(text: string): Condition | null {
  const [indicator, metric, period, horizon, op, a, b] = text.split('~');
  const m = metricFromCode.get(metric);
  if (!indicator || !m || !period || !operators.includes(op as Operator) || a === undefined) return null;
  if (a === '' || (op === 'between' && (b === undefined || b === ''))) return null;
  const parsed: Condition = { indicator, metric: m, period, horizon: Number(horizon), op: op as Operator, a: Number(a), b: b === undefined ? null : Number(b) };
  return Number.isFinite(parsed.a) && Number.isFinite(parsed.horizon) ? parsed : null;
}
export function queryParams(conditions: readonly Condition[], sort: Sort, filter: Verdict | 'all'): URLSearchParams {
  const params = new URLSearchParams();
  for (const c of conditions) params.append('c', encodeCondition(c));
  if (sort.key !== 'name' || sort.direction !== 'asc') params.set('orden', sort.key + ':' + sort.direction);
  if (filter !== 'all') params.set('ver', filter);
  return params;
}
/** Restaura una consulta. Descarta lo no válido sin lanzar errores; la validación semántica es de `validateCondition`. */
export function parseQuery(search: string | URLSearchParams, defs: ReadonlyMap<string, IndicatorDef>) {
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  const conditions: Condition[] = [];
  const dropped: string[] = [];
  for (const text of params.getAll('c')) {
    const c = decodeCondition(text);
    if (!c || conditions.length >= maxConditions || validateCondition(defs.get(c.indicator), c)) dropped.push(text);
    else conditions.push(c);
  }
  const [key, direction] = (params.get('orden') ?? '').split(':');
  const keyOk = key === 'name' || (/^c\d+$/.test(key ?? '') && Number(key.slice(1)) < conditions.length);
  const sort: Sort = keyOk && (direction === 'asc' || direction === 'desc') ? { key: key as SortKey, direction } : { key: 'name', direction: 'asc' };
  const view = params.get('ver');
  const filter: Verdict | 'all' = view === 'pass' || view === 'fail' || view === 'unknown' ? view : 'all';
  return { conditions, sort, filter, dropped };
}

// ---- Exportación ----

export function conditionLabel(def: IndicatorDef | undefined, c: Condition) {
  const base = metricLabels[c.metric] + (c.metric === 'value' ? '' : ` a ${c.horizon} ${c.horizon === 1 ? 'año' : 'años'}`) + ' de ' + (def?.name ?? c.indicator);
  const unit = c.metric === 'change_pct' ? '%' : def?.unit ?? '';
  const range = c.op === 'between' ? `${formatNumber(c.a)} y ${formatNumber(c.b!)}` : formatNumber(c.a);
  return `${base} (${c.period}) ${operatorLabels[c.op]} ${range}${unit ? ' ' + unit : ''}`;
}

export function exportJson(conditions: readonly Condition[], results: readonly TownResult[], defs: ReadonlyMap<string, IndicatorDef>) {
  const counts = summarize(results).counts;
  return {
    consulta: 'EXPLORE-01 · explorador estadístico multicriterio de InfoCs',
    operador: 'Todas las condiciones deben cumplirse (AND)',
    reglas: 'Una condición incumplida de manera acreditada descarta el municipio. Las ausencias, supresiones y mínimos no se convierten en valores exactos. Las rentas asignadas, estimaciones y datos provisionales no se evalúan.',
    condiciones: conditions.map((c, i) => ({
      numero: i + 1, indicador: c.indicator, denominacion: defs.get(c.indicator)?.name ?? c.indicator, medida: c.metric,
      periodo: c.period, periodo_inicial: c.metric === 'value' ? null : startPeriod(c.period, c.horizon),
      horizonte_anios: c.metric === 'value' ? null : c.horizon, operador: c.op, valor: c.a, valor_superior: c.b,
      unidad: c.metric === 'change_pct' ? '%' : defs.get(c.indicator)?.unit ?? null, descripcion: conditionLabel(defs.get(c.indicator), c),
    })),
    resumen: { cumple: counts.pass, no_cumple: counts.fail, indeterminado: counts.unknown, municipios: results.length },
    municipios: results.map(r => ({
      ine: r.code, municipio: r.name, resultado: r.verdict,
      condiciones: r.outcomes.map((o, i) => ({ numero: i + 1, resultado: o.verdict, valor_mostrado: o.shown, valor_numerico: o.sort,
        periodo: o.period, periodo_inicial: o.from, disponibilidad: o.availability, por_cota_oficial: o.viaBound, motivo: o.reason })),
    })),
  };
}

export function exportCsv(conditions: readonly Condition[], results: readonly TownResult[], defs: ReadonlyMap<string, IndicatorDef>) {
  const cell = (value: unknown) => {
    const text = String(value ?? '');
    return /[;"\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
  };
  const head = ['ine', 'municipio', 'resultado', ...conditions.flatMap((_c, i) => {
    const n = i + 1;
    return [`c${n}_condicion`, `c${n}_resultado`, `c${n}_valor`, `c${n}_periodo`, `c${n}_periodo_inicial`, `c${n}_disponibilidad`, `c${n}_por_cota`, `c${n}_motivo`];
  })];
  const rows = results.map(r => [r.code, r.name, r.verdict, ...r.outcomes.flatMap((o, i) => [conditionLabel(defs.get(conditions[i].indicator), conditions[i]),
    o.verdict, o.shown, o.period, o.from, o.availability, o.viaBound ? 'sí' : 'no', o.reason])]);
  return '﻿' + [head, ...rows].map(row => row.map(cell).join(';')).join('\n') + '\n';
}

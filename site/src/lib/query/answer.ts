/**
 * QUERY-01 · Respuestas verificables. Convierte una interpretación en un modelo de respuesta neutro
 * (sin HTML) ejecutando únicamente las operaciones del motor de DATA-01. No contiene reglas estadísticas.
 */
import type { Statistics } from '../catalog/engine.ts';
import { availabilityLabels, valueAvailabilities, type Availability, type IndicatorDef, type Issue, type Observation } from '../catalog/types.ts';
import { statisticsPeriod } from '../presentation/statistics.ts';
import type { Interpretation, PeriodSpec } from './interpret.ts';

export interface AnswerSource {
  organization: string; url: string | null; documentation: string | null; edition: string;
  sha256: string | null; consultedAt: string | null; preservedAt: string | null; period: string;
}
export interface AnswerTable { caption: string; columns: string[]; rows: { cells: string[]; tone?: 'break' | 'missing' | 'derived' }[] }
/** Cifra protagonista de la respuesta, separada de su unidad y de su periodo para poder jerarquizarla. */
export interface AnswerFigure { label?: string; text: string; unit: string | null; period: string | null; exact: boolean }
/** Valor de cada municipio en una comparación. `share` es la proporción sobre el mayor valor (solo para dibujar la barra). */
export interface AnswerEntry { label: string; value: string; exact: boolean; share: number | null }
export interface Answer {
  kind: 'value' | 'series' | 'change' | 'compare' | 'ambiguous' | 'clarify' | 'incomplete' | 'refusal';
  title: string;
  headline: string | null;
  figure: AnswerFigure | null;
  /** Variación porcentual cuando la respuesta es un cambio entre dos periodos. */
  percent: string | null;
  entries: AnswerEntry[];
  availability: { state: Availability; label: string } | null;
  interpreted: { municipalities: string[]; indicator: string | null; period: string | null; unit: string | null };
  details: { label: string; value: string }[];
  tables: AnswerTable[];
  notes: string[];
  message: string | null;
  sources: AnswerSource[];
  links: { label: string; href: string }[];
  /** Consultas completas que el usuario puede lanzar para continuar. */
  alternatives: { label: string; detail?: string; q: string }[];
  /** Identificadores de la cifra respondida, para «Comprobar esta cifra» (TRUST-01). Null cuando no hay dato que comprobar. */
  check: { indicator: string; municipalities: string[]; period: string | null; change?: [from: string, to: string] } | null;
}

const number = new Intl.NumberFormat('es-ES', { useGrouping: 'always', maximumFractionDigits: 2 });
const fixed = (digits: number) => new Intl.NumberFormat('es-ES', { useGrouping: 'always', minimumFractionDigits: digits, maximumFractionDigits: digits });
export const unitLabel = (unit: string) => unit.replace(/^EUR/, '€');
/** Nombre para mostrar: primera variante y artículo antepuesto («Vilavella, la» → «la Vilavella»). */
export const short = (name: string) => {
  const [first] = name.split('/');
  const m = /^(.+), (l'|el|la|els|les|los|las)$/i.exec(first);
  return m ? m[2] + (m[2].endsWith("'") ? '' : ' ') + m[1] : first;
};

export function formatValue(value: number, def: IndicatorDef, unit = def.unit): string {
  const text = fixed(def.digits).format(value);
  const label = unitLabel(unit);
  return label === '€' ? text + ' €' : text + ' ' + label;
}
const signed = (value: number, def: IndicatorDef, unit = def.unit) => (value > 0 ? '+' : value < 0 ? '−' : '') + formatValue(Math.abs(value), def, unit);
const signedNumber = (value: number, def: IndicatorDef) => (value > 0 ? '+' : value < 0 ? '−' : '') + fixed(def.digits).format(Math.abs(value));
const signedPercent = (value: number) => (value > 0 ? '+' : value < 0 ? '−' : '') + number.format(Math.abs(value)) + ' %';
const periodLabel = (period: string) => statisticsPeriod(period);
/** Etiquetas breves para las tablas de series, donde el estado se repite en cada fila. */
const shortAvailability: Readonly<Record<Availability, string>> = {
  directo: 'Directo', cero_oficial: 'Cero oficial', asignado: 'Asignado INE', estimacion: 'Estimación', provisional: 'Provisional',
  calculado: 'Cálculo InfoCs', suprimido: 'Suprimido', minimo: 'Mínimo', ausente: 'Sin dato', sin_fila: 'Sin fila',
  fuera_de_archivo: 'Fuera del archivo', pendiente: 'Pendiente',
};
const isNumeric = (o: Observation) => o.value !== null && valueAvailabilities.has(o.availability);

/** Texto de la cifra de una observación, sin convertir ausencias o supresiones en números. */
export function describeObservation(o: Observation, def: IndicatorDef): { text: string; exact: boolean } {
  if (o.value !== null && valueAvailabilities.has(o.availability)) return { text: formatValue(o.value, def, o.unit), exact: true };
  switch (o.availability) {
    case 'suprimido': return { text: `Suprimido por la fuente${o.raw ? ' («' + o.raw + '»)' : ''}`, exact: false };
    case 'minimo': return { text: o.bound ? `Mínimo publicado: ${number.format(o.bound.n)} o más` : 'Mínimo publicado', exact: false };
    case 'sin_fila': return { text: 'El municipio no figura en la fuente', exact: false };
    case 'fuera_de_archivo': return { text: 'Periodo fuera del archivo', exact: false };
    default: return { text: 'Sin dato publicado', exact: false };
  }
}

const caveat = (o: Observation): string | null => ({
  asignado: 'Valor asignado por el INE: no es una estimación municipal independiente.',
  provisional: 'Dato provisional de la fuente.',
  estimacion: 'Estimación oficial, no un recuento.',
  calculado: 'Cálculo de InfoCs a partir de otros datos oficiales.',
  suprimido: 'La fuente suprime la cifra por secreto estadístico: no equivale a cero.',
  minimo: 'La fuente solo publica una cota inferior: no es la cifra exacta.',
  ausente: 'La fuente no publica este dato: no equivale a cero.',
}[o.availability as string] ?? null);

function figureOf(o: Observation, def: IndicatorDef): AnswerFigure {
  return isNumeric(o)
    ? { text: fixed(def.digits).format(o.value!), unit: unitLabel(o.unit), period: periodLabel(o.period), exact: true }
    : { text: describeObservation(o, def).text, unit: null, period: periodLabel(o.period), exact: false };
}

function source(o: Observation, def: IndicatorDef): AnswerSource {
  const p = o.provenance;
  return {
    organization: def.organization, url: p.url, documentation: p.documentation ?? def.sourceUrl, edition: p.edition, sha256: p.sha256,
    consultedAt: p.consultedAt, preservedAt: p.preservedAt ?? null, period: o.period,
  };
}
const uniqueSources = (items: AnswerSource[]) => [...new Map(items.map(item => [(item.url ?? item.documentation) + '|' + item.period, item])).values()];

const empty = (kind: Answer['kind'], title: string): Answer => ({
  kind, title, headline: null, figure: null, percent: null, entries: [], availability: null, interpreted: { municipalities: [], indicator: null, period: null, unit: null },
  details: [], tables: [], notes: [], message: null, sources: [], links: [], alternatives: [], check: null,
});

/** Indicadores y municipios cuyas distribuciones hay que cargar antes de responder. */
/** ¿Debe mostrarse una respuesta estadística? Las consultas sin indicador reconocido se dejan al buscador administrativo. */
export function isStatisticalQuery(it: Interpretation): boolean {
  if (it.indicator.status === 'none') return false;
  const hint = Object.values(it.flags).some(Boolean) || it.periods.length > 0 || it.periodIssue !== null;
  // Un indicador suelto («población») sin municipio ni señal de pregunta es una búsqueda administrativa.
  if (!hint && !it.municipalities.length && !it.municipalityAmbiguity) return false;
  return !(it.leftovers.length && !hint);
}

/** Indicadores y municipios cuyas distribuciones hay que cargar antes de responder. */
export function dataNeeds(stats: Statistics, it: Interpretation) {
  const ids: string[] = it.indicator.status === 'resolved' ? [it.indicator.id]
    : it.indicator.status === 'ambiguous' ? it.indicator.candidates.slice(0, 4) : [];
  if (it.flags.perCapita) for (const id of [...ids]) { const target = stats.getIndicator(id)?.perCapita; if (target) ids.push(target); }
  for (const id of [...ids]) for (const input of stats.getIndicator(id)?.formula?.inputs ?? []) ids.push(input.indicator);
  return { indicators: [...new Set(ids)], municipalities: it.municipalities.map(item => item.code) };
}

// ---- Construcción de consultas canónicas (enlaces de continuación) ----
const periodText = (spec: PeriodSpec | undefined): string => {
  if (!spec) return '';
  if (spec.kind === 'year') return ` en ${spec.year}`;
  if (spec.kind === 'month') return ` en ${['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'][spec.month - 1]} de ${spec.year}`;
  if (spec.kind === 'quarter') return ` en ${spec.quarter}T ${spec.year}`;
  return spec.to === null ? ` desde ${spec.from}` : ` entre ${spec.from} y ${spec.to}`;
};
const townsText = (names: string[]) => names.length > 1 ? names.slice(0, -1).join(', ') + ' y ' + names.at(-1) : names[0] ?? '';
const question = (def: IndicatorDef, towns: string[], spec?: PeriodSpec, prefix = '') =>
  `${prefix}${def.name}${towns.length ? ' en ' + townsText(towns) : ''}${periodText(spec)}`.replace(/^./, c => c.toUpperCase());

// ---- Resolución de periodos del usuario a periodos del indicador ----
type Resolved = { ok: true; period: string } | { ok: false; issue: Issue };
function pointPeriod(def: IndicatorDef, spec: PeriodSpec): Resolved {
  const bad = (message: string): Resolved => ({ ok: false, issue: { code: 'unknown_period', message, details: { available: def.periods.slice(-6) } } });
  if (spec.kind === 'range') return bad('Se esperaba un periodo concreto.');
  const p = spec.kind === 'year' ? String(spec.year)
    : spec.kind === 'month' ? `${spec.year}-${String(spec.month).padStart(2, '0')}` : `${spec.year}-T${spec.quarter}`;
  if (def.periods.includes(p)) return { ok: true, period: p };
  const sameYear = def.periods.filter(item => item.startsWith(String(spec.year)));
  if (spec.kind === 'year' && sameYear.length) {
    return { ok: false, issue: { code: 'ambiguous_period', message: `${def.name} se publica con periodicidad ${def.frequency}: indica uno de los periodos de ${spec.year} (${sameYear.map(periodLabel).join(', ')}).`, details: sameYear } };
  }
  return bad(`${def.name} no tiene datos publicados para ${periodLabel(p)}. Periodicidad: ${def.frequency}. Último periodo publicado: ${def.periods.at(-1) ? periodLabel(def.periods.at(-1)!) : 'ninguno'}.`);
}
const rangeEnds = (def: IndicatorDef, spec: Extract<PeriodSpec, { kind: 'range' }>) => ({
  from: def.periods.find(p => p >= String(spec.from)),
  to: spec.to === null ? def.periods.at(-1) : [...def.periods].reverse().find(p => p < String(spec.to! + 1)),
});

export function answer(stats: Statistics, it: Interpretation): Answer | null {
  const result = build(stats, it);
  if (result) {
    for (const m of it.municipalities) if (m.match === 'parcial') result.notes.unshift(`He interpretado «${m.text}» como ${short(m.name)}.`);
  }
  return result;
}

function build(stats: Statistics, it: Interpretation): Answer | null {
  if (!isStatisticalQuery(it) || it.indicator.status === 'none') return null;
  const towns = it.municipalities;
  const townNames = towns.map(t => short(t.name));
  const interpreted = (def: IndicatorDef | null, period: string | null = null): Answer['interpreted'] =>
    ({ municipalities: towns.map(t => t.name), indicator: def?.name ?? null, period, unit: def ? unitLabel(def.unit) : null });
  const defOf = (id: string) => stats.getIndicator(id)!;

  // ---- Interpretaciones incompletas o con palabras sin reconocer ----
  if (it.indicator.status === 'multiple') {
    const a = empty('clarify', 'Pregunta por un indicador cada vez');
    a.message = 'La consulta menciona varios indicadores. InfoCs responde a uno por consulta para no mezclar magnitudes distintas.';
    a.alternatives = it.indicator.mentions.map(m => ({ label: defOf(m.id).name, q: question(defOf(m.id), townNames) }));
    return a;
  }
  if (it.leftovers.length) {
    const a = empty('clarify', 'No he podido interpretar toda la consulta');
    const def = it.indicator.status === 'resolved' ? defOf(it.indicator.id) : null;
    a.interpreted = interpreted(def);
    a.message = `No reconozco: «${it.leftovers.join(' ')}». En lugar de ignorar esas palabras y arriesgar una respuesta equivocada, no calculo nada.`;
    if (def) a.alternatives.push({ label: 'Consultar sin esos términos', q: question(def, townNames, it.periods[0]) });
    else if (it.indicator.status === 'ambiguous') a.alternatives = it.indicator.candidates.slice(0, 4).map(id => ({ label: defOf(id).name, q: question(defOf(id), townNames) }));
    return a;
  }
  if (it.periodIssue) {
    const a = empty('clarify', 'Falta el año');
    a.message = it.periodIssue;
    return a;
  }
  if (it.municipalityAmbiguity) {
    const a = empty('ambiguous', `«${it.municipalityAmbiguity.text}» puede referirse a varios municipios`);
    const def = it.indicator.status === 'resolved' ? defOf(it.indicator.id) : null;
    a.interpreted = interpreted(def);
    a.alternatives = it.municipalityAmbiguity.candidates.slice(0, 8).map(c => ({
      label: short(c.name), q: def ? question(def, [...townNames, short(c.name)], it.periods[0]) : short(c.name),
    }));
    return a;
  }
  if (!towns.length) {
    const a = empty('incomplete', '¿De qué municipio?');
    const def = it.indicator.status === 'resolved' ? defOf(it.indicator.id) : null;
    a.interpreted = interpreted(def);
    a.message = 'Indica el municipio de Castellón sobre el que quieres consultar el dato. InfoCs no calcula agregados provinciales.';
    if (def) {
      a.notes.push(...def.discontinuities.map(d => 'Ruptura a partir de ' + periodLabel(d.before) + ': ' + d.reason));
      a.alternatives = ['Castelló de la Plana', 'Vila-real', 'Onda'].map(name => ({ label: name, q: question(def, [name], it.periods[0]) }));
    }
    return a;
  }

  // ---- Indicador ambiguo: se muestran las magnitudes sin elegir una ----
  if (it.indicator.status === 'ambiguous') {
    const a = empty('ambiguous', `«${it.indicator.text}» puede referirse a magnitudes distintas`);
    a.interpreted = interpreted(null);
    a.message = 'Estas magnitudes no deben mezclarse ni sumarse. Elige la que te interesa:';
    for (const id of it.indicator.candidates.slice(0, 4)) {
      const def = defOf(id);
      const last = stats.latest(id, towns[0].code);
      const detail = last.ok ? `${describeObservation(last.data.latest, def).text} · ${periodLabel(last.data.latest.period)}` : undefined;
      a.alternatives.push({ label: def.name, detail, q: question(def, townNames, it.periods[0]) });
    }
    return a;
  }

  let def = defOf(it.indicator.id);
  if (it.flags.perCapita && def.kind !== 'derivado') {
    if (!def.perCapita) {
      const result = stats.perCapita(def.id, towns[0].code);
      return (() => { const a = empty('refusal', 'No es posible calcular esta respuesta'); a.interpreted = interpreted(def);
        a.message = result.ok ? null : result.issue.message; a.alternatives = [{ label: 'Valor total publicado', q: question(def, townNames, it.periods[0]) }]; return a; })();
    }
    def = defOf(def.perCapita);
  }
  const refuse = (issue: Issue, extra: Partial<Answer> = {}): Answer => {
    const a = empty('refusal', 'No es posible calcular esta respuesta');
    a.interpreted = interpreted(def);
    a.message = issue.message;
    a.notes = [`Código: ${issue.code}`];
    a.links = linksFor(def, towns);
    a.alternatives = [{ label: 'Último dato publicado', q: question(def, townNames) }];
    return Object.assign(a, extra);
  };
  const base = (kind: Answer['kind'], title: string, observations: Observation[], period: string | null): Answer => {
    const a = empty(kind, title);
    a.interpreted = interpreted(def, period ? periodLabel(period) : null);
    if (observations[0]) a.interpreted.unit = unitLabel(observations[0].unit);
    a.sources = uniqueSources(observations.map(o => source(o, def)));
    a.check = { indicator: def.id, municipalities: [...new Set(observations.map(o => o.municipality))], period: period ?? observations[0]?.period ?? null };
    a.links = linksFor(def, towns, period);
    a.notes.push(...new Set(observations.map(caveat).filter((n): n is string => !!n)));
    return a;
  };
  const extraNotes = it.indicator.alternatives.length
    ? ['También existen otras magnitudes con este nombre: ' + it.indicator.alternatives.map(id => defOf(id).name).join('; ') + '.'] : [];

  // ---- Varios municipios: comparar / diferencia ----
  if (towns.length >= 2) {
    const spec = it.periods.at(-1);
    // Comparar evoluciones no está admitido: se explica y se ofrece comparar un periodo concreto, sin sustituir la pregunta.
    if (it.periods.some(p => p.kind === 'range') || it.periods.length >= 2 || it.flags.series || it.flags.change) {
      const a = empty('clarify', 'La comparación de evoluciones todavía no está disponible');
      a.interpreted = interpreted(def);
      a.message = `Has pedido comparar ${townsText(townNames)} a lo largo del tiempo. Esta búsqueda solo compara los valores de un periodo concreto, y no sustituyo tu pregunta por esa otra. Puedes elegir un periodo o consultar la evolución de cada municipio por separado.`;
      const ends = spec?.kind === 'range' ? [spec.from, spec.to].filter((y): y is number => y !== null) : it.periods.flatMap(p => p.kind === 'year' ? [p.year] : []);
      for (const year of [...new Set(ends)]) a.alternatives.push({ label: `Comparar en ${year}`, q: question(def, townNames, { kind: 'year', year }, 'Comparar ') });
      a.alternatives.push({ label: 'Comparar en el último periodo publicado', q: question(def, townNames, undefined, 'Comparar ') });
      for (const t of towns) a.alternatives.push({ label: `Evolución en ${short(t.name)}`, q: question(def, [short(t.name)], spec?.kind === 'range' ? spec : undefined, 'Evolución de ') });
      a.links = linksFor(def, towns).filter(l => l.href.startsWith('/comparador/'));
      return a;
    }
    let period: string | undefined;
    if (spec) {
      const resolved = pointPeriod(def, spec);
      if (!resolved.ok) return refuse(resolved.issue);
      period = resolved.period;
    }
    const codes = towns.map(t => t.code);
    const result = towns.length === 2 ? stats.difference(def.id, codes[0], codes[1], period) : stats.compare(def.id, codes, period);
    if (!result.ok) return refuse(result.issue, { links: linksFor(def, towns) });
    const entries = 'entries' in result.data ? result.data.entries : [result.data.a, result.data.b];
    const a = base('compare', `${def.name}: ${townsText(townNames)}`, entries, result.data.period);
    a.headline = entries.map(o => `${short(towns.find(t => t.code === o.municipality)!.name)}: ${describeObservation(o, def).text}`).join(' · ');
    a.availability = { state: 'directo', label: 'Todos los valores son comparables en este periodo' };
    const top = Math.max(1, ...entries.map(o => Math.abs(o.value ?? 0)));
    a.entries = entries.map(o => ({
      label: short(towns.find(t => t.code === o.municipality)!.name), value: describeObservation(o, def).text,
      exact: isNumeric(o), share: isNumeric(o) ? Math.abs(o.value!) / top : null,
    }));
    if ('absolute' in result.data) {
      a.figure = { label: `Diferencia (${townNames[0]} − ${townNames[1]})`, text: signedNumber(result.data.absolute, def), unit: unitLabel(entries[0].unit), period: periodLabel(result.data.period), exact: true };
      a.details.push({ label: `Diferencia (${townNames[0]} − ${townNames[1]})`, value: signed(result.data.absolute, def, entries[0].unit) });
      if (result.data.ratio !== null) a.details.push({ label: 'Cociente', value: number.format(result.data.ratio) + ' veces' });
      a.details.push({ label: 'Fórmula', value: result.data.formula.absolute });
    } else {
      a.details.push({ label: 'Orden por valor (de mayor a menor)', value: result.data.ranking.map(code => short(towns.find(t => t.code === code)!.name)).join(' > ') });
    }
    a.notes.push(...result.notes, ...extraNotes);
    return a;
  }

  // ---- Un municipio ----
  const [town] = towns;
  const code = town.code;
  const flags = it.flags;
  const [first, second] = it.periods;
  const rangeSpec = it.periods.find((p): p is Extract<PeriodSpec, { kind: 'range' }> => p.kind === 'range');

  const wantsChange = flags.change || (rangeSpec && rangeSpec.to === null) || (it.periods.length >= 2 && !rangeSpec);
  const wantsSeries = flags.series || !!rangeSpec;

  if (wantsChange || wantsSeries) {
    let from: string | undefined;
    let to: string | undefined;
    if (rangeSpec) {
      const ends = rangeEnds(def, rangeSpec);
      from = ends.from; to = ends.to;
      if (!from || !to) return refuse({ code: 'unknown_period', message: `${def.name} no tiene periodos publicados en ese intervalo.` });
    } else if (it.periods.length >= 2 || (wantsChange && first)) {
      const a1 = pointPeriod(def, first); if (!a1.ok) return refuse(a1.issue);
      from = a1.period;
      if (second) { const b1 = pointPeriod(def, second); if (!b1.ok) return refuse(b1.issue); to = b1.period; }
    } else if (wantsChange) {
      const a = empty('incomplete', '¿Desde qué periodo?');
      a.interpreted = interpreted(def);
      a.message = 'Para calcular una variación indica el periodo inicial, por ejemplo «desde 2015».';
      a.alternatives = [{ label: 'Ver la evolución completa', q: question(def, townNames, undefined, 'Evolución de ') }];
      return a;
    }
    const series = stats.series(def.id, code, { from, to });
    if (!series.ok) return refuse(series.issue);
    const published = series.data.observations;
    if (!published.length) return refuse({ code: 'no_data', message: 'No hay observaciones en ese intervalo.' });
    const a = base(wantsChange ? 'change' : 'series', `${def.name}: ${short(town.name)}`, published, null);
    a.interpreted = interpreted(def, `${periodLabel(published[0].period)} – ${periodLabel(published.at(-1)!.period)}`);
    a.notes.push(...series.notes, ...extraNotes);
    const limited = published.slice(-24);
    const breaks = new Set(series.data.discontinuities.map(d => d.before));
    a.tables.push({
      caption: `${def.name} en ${short(town.name)}` + (limited.length < published.length ? ` (últimos ${limited.length} de ${published.length} periodos)` : ''),
      columns: ['Periodo', 'Valor', 'Estado'],
      rows: limited.flatMap(o => {
        const d = describeObservation(o, def);
        const row = { cells: [periodLabel(o.period), d.text, shortAvailability[o.availability]], tone: d.exact ? undefined : 'missing' as const };
        const split = [...breaks].find(b => o.period >= b && (limited.indexOf(o) === 0 || limited[limited.indexOf(o) - 1].period < b));
        return split ? [{ cells: ['Ruptura', series.data.discontinuities.find(x => x.before === split)!.reason, ''], tone: 'break' as const }, row] : [row];
      }),
    });
    let changeResult: ReturnType<typeof stats.change> | null = null;
    if (from) {
      changeResult = stats.change(def.id, code, from, to);
      if (changeResult.ok) {
        const c = changeResult.data;
        a.headline = `${signed(c.absolute, def, c.to.unit)}${c.percent === null ? '' : ` (${signedPercent(c.percent)})`}`;
        a.figure = { text: signedNumber(c.absolute, def), unit: unitLabel(c.to.unit), period: `${periodLabel(c.from.period)} → ${periodLabel(c.to.period)}`, exact: true };
        a.percent = c.percent === null ? null : signedPercent(c.percent);
        a.availability = { state: 'calculado', label: 'Cálculo de InfoCs entre dos datos publicados' };
        a.details.push(
          { label: `Valor inicial (${periodLabel(c.from.period)})`, value: describeObservation(c.from, def).text },
          { label: `Valor final (${periodLabel(c.to.period)})`, value: describeObservation(c.to, def).text },
          { label: 'Variación absoluta', value: c.formula.absolute }, { label: 'Variación porcentual', value: c.formula.percent },
        );
        a.notes.push(...changeResult.notes);
        a.kind = 'change';
        if (a.check) a.check.change = [c.from.period, c.to.period];
        a.sources = uniqueSources([c.from, c.to].map(o => source(o, def)));
      } else {
        a.kind = 'series';
        a.message = `No se calcula la variación: ${changeResult.issue.message}`;
        const after = series.data.discontinuities.at(-1);
        if (after) {
          const sinceBreak = published.find(o => o.period >= after.before);
          if (sinceBreak && sinceBreak.period < published.at(-1)!.period) {
            a.alternatives.push({ label: `Variación desde ${periodLabel(sinceBreak.period)} (tramo comparable)`, q: question(def, townNames, { kind: 'range', from: Number(sinceBreak.period.slice(0, 4)), to: null }, 'Variación de ') });
          }
        }
      }
    }
    if (!a.headline) a.headline = `${published.length} periodos publicados`;
    return a;
  }

  // Un periodo concreto
  if (first) {
    if (first.kind === 'range') return refuse({ code: 'unknown_period', message: 'Intervalo no admitido para un valor concreto.' });
    const p = pointPeriod(def, first);
    if (!p.ok) return refuse(p.issue);
    const obs = stats.observation(def.id, code, p.period);
    if (!obs.ok) return refuse(obs.issue);
    return valueAnswer(base('value', `${def.name}: ${short(town.name)}`, [obs.data], p.period), obs.data, def, stats, extraNotes);
  }

  // Último periodo publicado
  const latest = stats.latest(def.id, code);
  if (!latest.ok) return refuse(latest.issue);
  const { latest: current, latestWithValue, latestDirect } = latest.data;
  const a = base('value', `${def.name}: ${short(town.name)}`, [current, ...(latestWithValue ? [latestWithValue] : [])], current.period);
  valueAnswer(a, current, def, stats, extraNotes);
  const hasNumber = current.value !== null && valueAvailabilities.has(current.availability);
  const line = (label: string, o: Observation) => a.details.push({
    label, value: `${describeObservation(o, def).text} · ${periodLabel(o.period)} · ${availabilityLabels[o.availability].toLowerCase()}`,
  });
  if (!hasNumber && latestWithValue) line('Último valor numérico', latestWithValue);
  if (latestDirect && latestDirect.period !== (hasNumber ? current : latestWithValue ?? current).period) line('Último dato directo', latestDirect);
  if (!hasNumber && !latestWithValue) a.notes.push('No hay ningún periodo publicado con valor numérico para este municipio.');
  if (latestWithValue && latestWithValue.period !== current.period) {
    a.sources = uniqueSources([...a.sources, source(latestWithValue, def)]);
  }
  return a;
}

function valueAnswer(a: Answer, o: Observation, def: IndicatorDef, stats: Statistics, extra: string[]): Answer {
  const d = describeObservation(o, def);
  a.headline = d.text;
  a.figure = figureOf(o, def);
  a.availability = { state: o.availability, label: availabilityLabels[o.availability] };
  const derivation = stats.derivation(o);
  if (derivation) {
    a.details.push({ label: 'Fórmula', value: derivation.expression });
    for (const input of derivation.inputs) {
      const def2 = stats.getIndicator(input.indicator)!;
      if (input.observation) a.details.push({ label: `Dato de entrada: ${def2.name} (${periodLabel(input.observation.period)})`, value: describeObservation(input.observation, def2).text });
    }
  }
  if (def.discontinuities.length) {
    a.notes.push('Esta serie tiene rupturas: ' + def.discontinuities.map(x => `desde ${periodLabel(x.before)} (${x.reason})`).join(' '));
  }
  a.notes.push(...extra);
  return a;
}

function linksFor(def: IndicatorDef, towns: readonly { code: string; name: string }[], period: string | null = null): { label: string; href: string }[] {
  const codes = towns.map(town => town.code);
  const links = towns.map(town => ({ label: towns.length > 1 ? `Ficha municipal (${short(town.name)})` : 'Ficha municipal', href: `/municipios/${town.code}/` }));
  if (def.distributions.some(d => d.id === 'atlas')) {
    const usable = period && def.periods.includes(period) && !(def.id === 'empresas' && period < '2023');
    const atlas = new URLSearchParams({ indicador: def.id, ...(usable ? { periodo: period! } : {}), ...(codes.length === 1 ? { municipio: codes[0] } : {}) });
    links.push({ label: 'Ver en el Atlas', href: '/atlas/?' + atlas });
    if (codes.length >= 1) {
      const compare = new URLSearchParams({ indicador: def.id, ...(usable ? { periodo: period! } : {}), municipios: codes.join(',') });
      links.push({ label: 'Abrir en el Comparador', href: '/comparador/?' + compare });
    }
  }
  return links;
}

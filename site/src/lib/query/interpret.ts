/**
 * QUERY-01 · Intérprete determinista de consultas estadísticas.
 *
 * Solo reconoce menciones: municipios, indicadores, periodos e intención. Todas las reglas estadísticas
 * (compatibilidad, rupturas, disponibilidad…) permanecen en el motor y el catálogo de DATA-01. El intérprete
 * no descarta palabras significativas para forzar una coincidencia: lo que no entiende queda en `leftovers`.
 */
import { entityQuery } from '../presentation/municipalityIdentity.ts';
import type { Statistics } from '../catalog/engine.ts';

export type PeriodSpec =
  | { kind: 'year'; year: number }
  | { kind: 'month'; year: number; month: number }
  | { kind: 'quarter'; year: number; quarter: number }
  | { kind: 'range'; from: number; to: number | null };

export interface MunicipalityMention { code: string; name: string; text: string; match: 'codigo' | 'exacta' | 'parcial' }
export type IndicatorMention =
  | { status: 'none' }
  | { status: 'resolved'; id: string; text: string; alternatives: string[] }
  | { status: 'ambiguous'; candidates: string[]; text: string }
  | { status: 'multiple'; mentions: { id: string; text: string }[] };

export interface Interpretation {
  text: string;
  municipalities: MunicipalityMention[];
  /** Menciones parciales que podrían ser varios municipios. */
  municipalityAmbiguity: { text: string; candidates: { code: string; name: string }[] } | null;
  indicator: IndicatorMention;
  periods: PeriodSpec[];
  /** Mes sin año u otra expresión temporal que no se puede resolver. */
  periodIssue: string | null;
  flags: { latest: boolean; series: boolean; change: boolean; compare: boolean; difference: boolean; question: boolean; perCapita: boolean };
  leftovers: string[];
}

const months = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const monthAbbreviations = new Map<string, number>([['ene', 1], ['feb', 2], ['mar', 3], ['abr', 4], ['jun', 6], ['jul', 7], ['ago', 8],
  ['sep', 9], ['sept', 9], ['oct', 10], ['nov', 11], ['dic', 12]]);
const monthByName = new Map(months.map((name, index) => [name, index + 1]));
const ordinals = new Map<string, number>([['primer', 1], ['primero', 1], ['primera', 1], ['1er', 1], ['segundo', 2], ['segunda', 2],
  ['tercer', 3], ['tercero', 3], ['tercera', 3], ['3er', 3], ['cuarto', 4], ['cuarta', 4]]);

const words = (list: string) => new Set(list.split(' '));
const latestWords = words('ultimo ultima ultimos ultimas actual actualmente ahora reciente recientes hoy');
const seriesWords = words('evolucion evolucionado historico historica historia serie trayectoria');
const changeWords = words('variacion variado variaciones cambio cambiado cambios crecido crecimiento aumentado aumento subido bajado disminuido descenso incremento caido caida');
const compareWords = words('comparar compara comparacion comparativa comparado frente versus vs contra mas menos mayor menor');
const differenceWords = words('diferencia diferencias distancia');
const questionWords = words('cuanto cuanta cuantos cuantas cual cuales como cuando quien');
const stopWords = words('de del la el los las lo en a al y e o u que es son ser esta estan tiene tienen hay un una unos unas por con para se su sus ' +
  'ha han he desde hasta entre sobre segun me dime dame quiero saber ver mostrar muestrame datos dato cifra cifras ayuntamiento municipio ' +
  'localidad pueblo ciudad mes ano periodo trimestre vive viven fue fueron');

const key = (text: string) => entityQuery(text);

/** Convierte formatos compactos (2026-11, 2026-T2) en palabras antes de tokenizar. */
function prepare(text: string): string {
  return text
    .replace(/\b((?:19|20)\d{2})-(0[1-9]|1[0-2])\b/g, (_, y, m) => `${months[Number(m) - 1]} de ${y}`)
    .replace(/\b((?:19|20)\d{2})-?T([1-4])\b/gi, (_, y, q) => `t${q} de ${y}`)
    .replace(/\b([1-4])\s*[.]?\s*[ºª°]\s*(?=trimestre)/gi, (_, q) => `${['', 'primer', 'segundo', 'tercer', 'cuarto'][Number(q)]} `);
}

export function interpret(stats: Statistics, raw: string, context: { municipality?: string } = {}): Interpretation {
  const lexicon = stats.lexicon();
  const tokens = key(prepare(raw)).split(' ').filter(Boolean);
  const used = new Array<boolean>(tokens.length).fill(false);
  const free = (from: number, length: number) => from + length <= tokens.length && used.slice(from, from + length).every(flag => !flag);
  const take = (from: number, length: number) => used.fill(true, from, from + length);
  const isYear = (token?: string) => !!token && /^(?:19|20)\d{2}$/.test(token);

  // ---- Periodos ----
  const periods: PeriodSpec[] = [];
  let periodIssue: string | null = null;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const next = tokens[i + 1];
    const afterDe = tokens[i + 1] === 'de' ? tokens[i + 2] : tokens[i + 1];
    const yearAt = (n: number) => (tokens[n] === 'de' ? n + 1 : n);
    // «entre 2022 y 2025», «de 2015 a 2024», «desde 2015 hasta 2024»
    if (['entre', 'de', 'desde'].includes(t) && isYear(next) && ['y', 'a', 'hasta'].includes(tokens[i + 2]) && isYear(tokens[i + 3])) {
      periods.push({ kind: 'range', from: Number(next), to: Number(tokens[i + 3]) });
      take(i, 4); i += 3; continue;
    }
    if (t === 'desde' && isYear(next)) { periods.push({ kind: 'range', from: Number(next), to: null }); take(i, 2); i += 1; continue; }
    // «noviembre de 2026», «nov 2026»
    const month = monthByName.get(t) ?? (isYear(afterDe) ? monthAbbreviations.get(t) : undefined);
    if (month) {
      const y = yearAt(i + 1);
      if (isYear(tokens[y])) { periods.push({ kind: 'month', year: Number(tokens[y]), month }); take(i, y - i + 1); i = y; }
      else if (monthByName.has(t)) { periodIssue = `Indica el año de ${t}.`; take(i, 1); }
      continue;
    }
    // «segundo trimestre de 2026», «T2 2026», «2T 2026»
    const quarter = ordinals.get(t) !== undefined && next === 'trimestre' ? ordinals.get(t)!
      : /^t[1-4]$/.test(t) ? Number(t[1]) : /^[1-4]t$/.test(t) ? Number(t[0]) : undefined;
    if (quarter) {
      const start = next === 'trimestre' ? i + 1 : i;
      const y = yearAt(start + 1);
      if (isYear(tokens[y])) { periods.push({ kind: 'quarter', year: Number(tokens[y]), quarter }); take(i, y - i + 1); i = y; }
      else { periodIssue = 'Indica el año del trimestre.'; take(i, start - i + 1); }
      continue;
    }
    if (isYear(t) && free(i, 1)) { periods.push({ kind: 'year', year: Number(t) }); take(i, 1); }
  }

  // ---- Municipios: nombre o variante exactos (el más largo primero) y códigos INE ----
  const municipalities: MunicipalityMention[] = [];
  const mention = (code: string, text: string, match: MunicipalityMention['match']) => {
    if (municipalities.some(item => item.code === code)) return;
    municipalities.push({ code, name: stats.municipalities.find(m => m.code === code)!.name, text, match });
  };
  for (let length = 7; length >= 1; length--) {
    for (let i = 0; i + length <= tokens.length; i++) {
      if (!free(i, length)) continue;
      const phrase = tokens.slice(i, i + length).join(' ');
      const codes = lexicon.municipalities.get(phrase);
      if (/^12\d{3}$/.test(phrase) && stats.municipalities.some(m => m.code === phrase)) { mention(phrase, phrase, 'codigo'); take(i, 1); continue; }
      if (codes?.length === 1) { mention(codes[0], phrase, 'exacta'); take(i, length); }
    }
  }

  // ---- Indicadores: sinónimos exactos (el más largo primero) ----
  const found: { id: string[]; text: string; at: number }[] = [];
  for (let length = 16; length >= 1; length--) {
    for (let i = 0; i + length <= tokens.length; i++) {
      if (!free(i, length)) continue;
      const phrase = tokens.slice(i, i + length).join(' ');
      const ids = lexicon.indicators.get(phrase);
      if (ids && !(length === 1 && stopWords.has(phrase))) { found.push({ id: ids, text: phrase, at: i }); take(i, length); }
    }
  }
  found.sort((a, b) => a.at - b.at);
  let indicator: IndicatorMention = { status: 'none' };
  const resolved = found.map(item => {
    const result = stats.resolveIndicator(item.text);
    return result.ok ? { id: result.data.indicator.id, text: item.text, alternatives: result.data.alternatives, candidates: [] as string[] }
      : { id: '', text: item.text, alternatives: [], candidates: item.id };
  });
  const distinct = [...new Map(resolved.map(item => [item.id || item.candidates.join(), item])).values()];
  if (distinct.length === 1) {
    const [item] = distinct;
    indicator = item.id ? { status: 'resolved', id: item.id, text: item.text, alternatives: item.alternatives }
      : { status: 'ambiguous', candidates: item.candidates, text: item.text };
  } else if (distinct.length > 1) {
    indicator = { status: 'multiple', mentions: distinct.map(item => ({ id: item.id || item.candidates[0], text: item.text })) };
  }

  // ---- Intención y palabras funcionales ----
  const flags = { latest: false, series: false, change: false, compare: false, difference: false, question: raw.includes('?'), perCapita: false };
  tokens.forEach((token, i) => {
    if (used[i]) return;
    if (latestWords.has(token)) flags.latest = true;
    else if (seriesWords.has(token)) flags.series = true;
    else if (changeWords.has(token)) flags.change = true;
    else if (differenceWords.has(token)) flags.difference = true;
    else if (compareWords.has(token)) flags.compare = true;
    else if (questionWords.has(token)) flags.question = true;
    else if (token === 'habitante' || token === 'habitantes') flags.perCapita = true;
    else if (!stopWords.has(token)) return;
    used[i] = true;
  });

  // ---- Municipios parciales («Castelló») solo por prefijo, solo con palabras libres ----
  let municipalityAmbiguity: Interpretation['municipalityAmbiguity'] = null;
  if (!municipalities.length || municipalities.length < 2) {
    for (let length = 3; length >= 1 && !municipalityAmbiguity; length--) {
      for (let i = 0; i + length <= tokens.length; i++) {
        if (!free(i, length) || tokens.slice(i, i + length).some(token => token.length < 3 || /^\d+$/.test(token))) continue;
        const phrase = tokens.slice(i, i + length).join(' ');
        const result = stats.resolveMunicipality(phrase, { prefixOnly: true });
        if (result.ok) { mention(result.data.municipality.code, phrase, 'parcial'); take(i, length); }
        else if (result.issue.code === 'ambiguous_municipality') {
          municipalityAmbiguity = { text: phrase, candidates: result.issue.details as { code: string; name: string }[] };
          take(i, length); break;
        }
      }
    }
  }
  if (!municipalities.length && !municipalityAmbiguity && context.municipality) {
    const town = stats.municipalities.find(m => m.code === context.municipality);
    if (town) municipalities.push({ code: town.code, name: town.name, text: '', match: 'codigo' });
  }

  return {
    text: raw.trim(), municipalities, municipalityAmbiguity, indicator, periods, periodIssue, flags,
    leftovers: tokens.filter((_, i) => !used[i]),
  };
}

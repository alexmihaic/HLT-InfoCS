import { entityQuery, municipalityTerms } from '../presentation/municipalityIdentity.ts';
import {
  directAvailabilities, unpublishedAvailabilities, valueAvailabilities,
  type Availability, type DataProvider, type IndicatorDef, type Issue, type IssueCode, type Municipality,
  type Observation, type Result,
} from './types.ts';

export type IndicatorBase = Omit<IndicatorDef, 'periods' | 'coverage' | 'availabilityStates'>;

const availabilityOrder: Availability[] = ['directo', 'cero_oficial', 'asignado', 'estimacion', 'provisional', 'calculado',
  'suprimido', 'minimo', 'ausente', 'sin_fila', 'fuera_de_archivo', 'pendiente'];

const fail = (code: IssueCode, message: string, details?: unknown): Result<never> => ({ ok: false, issue: { code, message, details } });
const ok = <T>(data: T, notes: string[] = []): Result<T> => ({ ok: true, data, notes });
const hasValue = (o: Observation | undefined): o is Observation & { value: number } =>
  !!o && o.value !== null && valueAvailabilities.has(o.availability);
const subPeriod = (period: string) => period.split('-')[1] ?? '';
const key = (text: string) => entityQuery(text);
const compact = (text: string) => key(text).replaceAll(' ', '');

/** Completa las definiciones con periodos publicados, cobertura y estados observados a partir de los datos reales. */
export function describeCatalog(bases: readonly IndicatorBase[], municipalities: readonly Municipality[], provider: DataProvider): IndicatorDef[] {
  return bases.map(base => {
    const published = new Map<string, number>();
    const states = new Set<Availability>();
    const withValue = new Map<string, number>();
    const rows = municipalities.map(({ code }) => provider.read(base.id, code));
    for (const series of rows) {
      for (const o of series) {
        if (unpublishedAvailabilities.has(o.availability)) continue;
        published.set(o.period, (published.get(o.period) ?? 0) + 1);
        states.add(o.availability);
        if (hasValue(o)) withValue.set(o.period, (withValue.get(o.period) ?? 0) + 1);
      }
    }
    const periods = [...published.keys()].sort();
    const latestPeriod = periods.at(-1) ?? null;
    const byAvailability: Partial<Record<Availability, number>> = {};
    let direct = 0;
    let latestWithValue = 0;
    for (const series of rows) {
      const o = series.find(item => item.period === latestPeriod);
      if (!o) continue;
      byAvailability[o.availability] = (byAvailability[o.availability] ?? 0) + 1;
      if (hasValue(o)) latestWithValue++;
      if (directAvailabilities.has(o.availability)) direct++;
    }
    return {
      ...base, periods,
      operations: periods.length < 2 ? base.operations.filter(op => !op.startsWith('change')) : base.operations,
      availabilityStates: availabilityOrder.filter(state => states.has(state)),
      coverage: {
        municipalities: municipalities.length, latestPeriod,
        latest: { withValue: latestWithValue, direct, byAvailability },
        withValueByPeriod: periods.map(period => [period, withValue.get(period) ?? 0] as [string, number]),
      },
    };
  });
}

export function createStatistics(input: { municipalities: readonly Municipality[]; indicators: readonly IndicatorDef[]; provider: DataProvider }) {
  const { municipalities, indicators, provider } = input;
  const byCode = new Map(municipalities.map(m => [m.code, m]));
  const byId = new Map(indicators.map(d => [d.id, d]));

  const townIndex = new Map<string, Set<string>>();
  const townKeys: [string, string][] = [];
  for (const m of municipalities) {
    for (const term of municipalityTerms(m)) {
      for (const k of new Set([key(term), compact(term)])) {
        if (!k) continue;
        (townIndex.get(k) ?? townIndex.set(k, new Set()).get(k)!).add(m.code);
      }
      townKeys.push([m.code, key(term)]);
    }
  }
  const termIndex: [string, string][] = indicators.flatMap(d =>
    [d.id, d.name, ...d.synonyms].map(term => [key(term), d.id] as [string, string]));

  const cache = new Map<string, readonly Observation[]>();
  function rows(id: string, code: string) {
    const k = id + '|' + code;
    let hit = cache.get(k);
    if (!hit) cache.set(k, hit = provider.read(id, code));
    return hit;
  }

  function resolveMunicipality(text: string, options: { prefixOnly?: boolean } = {}): Result<{ municipality: Municipality; match: 'codigo' | 'exacta' | 'parcial' }> {
    const raw = text.trim();
    if (byCode.has(raw)) return ok({ municipality: byCode.get(raw)!, match: 'codigo' });
    const q = key(raw);
    if (!q) return fail('unknown_municipality', 'Falta el nombre del municipio.');
    const exact = townIndex.get(q) ?? townIndex.get(compact(raw));
    if (exact?.size === 1) return ok({ municipality: byCode.get([...exact][0])!, match: 'exacta' });
    const candidates = exact?.size ? exact : q.length < 3 ? new Set<string>() :
      new Set(townKeys.filter(([, term]) => term.startsWith(q) || (!options.prefixOnly && (' ' + term + ' ').includes(' ' + q + ' '))).map(([code]) => code));
    if (candidates.size === 1) {
      return ok({ municipality: byCode.get([...candidates][0])!, match: 'parcial' }, ['Coincidencia parcial con el nombre oficial.']);
    }
    if (candidates.size > 1) {
      return fail('ambiguous_municipality', `«${raw}» puede referirse a varios municipios.`,
        [...candidates].map(code => ({ code, name: byCode.get(code)!.name })));
    }
    return fail('unknown_municipality', `«${raw}» no corresponde a ningún municipio de Castellón.`);
  }

  function resolveIndicator(text: string): Result<{ indicator: IndicatorDef; alternatives: string[] }> {
    const q = key(text);
    if (!q) return fail('unknown_indicator', 'Falta el indicador.');
    let hits = termIndex.filter(([term]) => term === q);
    const exact = hits.length > 0;
    if (!hits.length) {
      const padded = ' ' + q + ' ';
      const contained = termIndex.filter(([term]) => term && padded.includes(' ' + term + ' '));
      const longest = Math.max(0, ...contained.map(([term]) => term.length));
      hits = contained.filter(([term]) => term.length === longest);
    }
    const ids = [...new Set(hits.map(([, id]) => id))];
    // Una coincidencia por contención es solo una sugerencia: no se entrega como respuesta inequívoca.
    if (!exact && ids.length) {
      return fail('indicator_suggestion', `«${text.trim()}» no es un nombre de indicador; ¿quizá se refiere a alguno de estos?`,
        { suggestions: ids.map(id => ({ id, name: byId.get(id)!.name, unit: byId.get(id)!.unit })) });
    }
    if (ids.length > 1) {
      const matched = new Set(hits.map(([term]) => term));
      const preferred = ids.filter(id => byId.get(id)!.preferredFor.some(term => matched.has(key(term))));
      if (preferred.length === 1) {
        const [chosen] = preferred;
        return ok({ indicator: byId.get(chosen)!, alternatives: ids.filter(id => id !== chosen) },
          ['Hay otros indicadores con el mismo nombre; se usa la lectura por defecto: ' + byId.get(chosen)!.name + '.']);
      }
    }
    if (ids.length === 1) return ok({ indicator: byId.get(ids[0])!, alternatives: [] });
    if (ids.length > 1) {
      return fail('ambiguous_indicator', `«${text.trim()}» puede referirse a magnitudes distintas que no deben mezclarse.`,
        ids.map(id => ({ id, name: byId.get(id)!.name, unit: byId.get(id)!.unit })));
    }
    return fail('unknown_indicator', `«${text.trim()}» no corresponde a ningún indicador del catálogo.`);
  }

  const indicatorOf = (id: string): Result<IndicatorDef> => byId.has(id) ? ok(byId.get(id)!) : fail('unknown_indicator', `Indicador desconocido: ${id}.`);
  const townOf = (code: string): Result<Municipality> => byCode.has(code) ? ok(byCode.get(code)!) : fail('unknown_municipality', `Código INE desconocido: ${code}.`);
  const allows = (def: IndicatorDef, ...ops: IndicatorDef['operations']) => ops.every(op => def.operations.includes(op));

  function checkPeriod(def: IndicatorDef, period: string): Result<string> {
    if (def.periods.includes(period)) return ok(period);
    const sameYear = def.periods.filter(p => p.startsWith(period + '-'));
    if (/^\d{4}$/.test(period) && sameYear.length) {
      return fail('ambiguous_period', `${def.name} se publica por ${def.frequency === 'anual' ? 'año' : 'periodos infraanuales'}: indica uno de ${sameYear.join(', ')}.`, sameYear);
    }
    return fail('unknown_period', `${def.name} no tiene el periodo ${period}.`, { available: def.periods });
  }

  function observation(id: string, code: string, period: string): Result<Observation> {
    const def = indicatorOf(id); if (!def.ok) return def;
    const town = townOf(code); if (!town.ok) return town;
    const valid = checkPeriod(def.data, period); if (!valid.ok) return valid;
    const found = rows(id, code).find(o => o.period === period);
    return found ? ok(found) : fail('no_data', `${town.data.name} no tiene fila de ${def.data.name} en ${period}.`);
  }

  function latest(id: string, code: string) {
    const def = indicatorOf(id); if (!def.ok) return def;
    const town = townOf(code); if (!town.ok) return town;
    const period = def.data.coverage.latestPeriod;
    if (!period) return fail('no_data', `${def.data.name} no tiene periodos publicados.`);
    const all = rows(id, code).filter(o => !unpublishedAvailabilities.has(o.availability));
    const current = all.find(o => o.period === period);
    if (!current) return fail('no_data', `${town.data.name} no tiene fila de ${def.data.name} en ${period}.`);
    const lastValue = [...all].reverse().find(hasValue) ?? null;
    const lastDirect = [...all].reverse().find(o => directAvailabilities.has(o.availability) && o.value !== null) ?? null;
    const notes: string[] = [];
    if (lastDirect && lastValue && lastDirect.period !== lastValue.period) {
      notes.push(`El último valor numérico (${lastValue.period}, ${lastValue.availability}) no es un dato directo; el último directo es ${lastDirect.period}.`);
    }
    if (!hasValue(current)) {
      notes.push(`Sin valor en el último periodo publicado (${period}): ${current.availability}.` +
        (lastValue ? ` El último periodo con valor es ${lastValue.period}.` : ' No hay ningún periodo con valor.'));
    }
    return ok({ latest: current, latestWithValue: lastValue, latestDirect: lastDirect }, notes);
  }

  function series(id: string, code: string, options: { from?: string; to?: string; includeUnpublished?: boolean } = {}) {
    const def = indicatorOf(id); if (!def.ok) return def;
    const town = townOf(code); if (!town.ok) return town;
    if (!allows(def.data, 'series')) return fail('operation_not_allowed', `${def.data.name} no admite series.`);
    for (const p of [options.from, options.to]) if (p) { const valid = checkPeriod(def.data, p); if (!valid.ok) return valid; }
    if (options.from && options.to && options.from > options.to) return fail('period_order', 'El periodo inicial es posterior al final.');
    const observations = rows(id, code).filter(o => (options.includeUnpublished || !unpublishedAvailabilities.has(o.availability)) &&
      (!options.from || o.period >= options.from) && (!options.to || o.period <= options.to));
    // Un tramo continuo solo une valores independientes, adyacentes entre los periodos publicados y sin ruptura entre ellos.
    const usable = (o: Observation) => hasValue(o) && o.availability !== 'asignado';
    const segments: Observation[][] = [];
    let previous: Observation | undefined;
    for (const o of observations) {
      if (!usable(o)) { previous = undefined; continue; }
      const adjacent = previous && def.data.periods.indexOf(o.period) - def.data.periods.indexOf(previous.period) === 1 &&
        !def.data.discontinuities.some(d => previous!.period < d.before && d.before <= o.period);
      if (!adjacent) segments.push([]);
      segments.at(-1)!.push(o);
      previous = o;
    }
    const [first, last] = [observations[0]?.period, observations.at(-1)?.period];
    const discontinuities = def.data.discontinuities.filter(d => first !== undefined && first < d.before && d.before <= last!);
    return ok({ indicator: def.data, observations, segments, discontinuities },
      discontinuities.length ? ['La serie contiene rupturas: no se unen los tramos separados por ellas.'] : []);
  }

  function checkEndpoint(o: Observation, label: string): Issue | null {
    if (!hasValue(o)) {
      return { code: 'value_unavailable', message: `${label} (${o.period}) no tiene valor: ${o.availability}${o.raw ? ' «' + o.raw + '»' : ''}. No se trata como cero.`, details: o };
    }
    if (o.availability === 'asignado') {
      return { code: 'incompatible_availability', message: `${label} (${o.period}) es un valor asignado por el INE, no una estimación municipal independiente.`, details: o };
    }
    return null;
  }

  function change(id: string, code: string, from: string, to?: string) {
    const def = indicatorOf(id); if (!def.ok) return def;
    if (!allows(def.data, 'change_abs')) return fail('operation_not_allowed', `${def.data.name} no admite variaciones.`);
    const end = to ?? def.data.coverage.latestPeriod;
    if (!end) return fail('no_data', `${def.data.name} no tiene periodos publicados.`);
    if (from >= end) return fail('period_order', 'El periodo inicial debe ser anterior al final.');
    const a = observation(id, code, from); if (!a.ok) return a;
    const b = observation(id, code, end); if (!b.ok) return b;
    const issue = checkEndpoint(a.data, 'El periodo inicial') ?? checkEndpoint(b.data, 'El periodo final');
    if (issue) return { ok: false, issue } as Result<never>;
    for (const o of [a.data, b.data]) {
      if (o.availability === 'provisional') {
        return fail('incompatible_availability', `El dato de ${o.period} es provisional y queda fuera de las variaciones calculadas por InfoCs.`, o);
      }
    }
    const crossed = def.data.discontinuities.filter(d => from < d.before && d.before <= end);
    if (crossed.length) {
      return fail('discontinuity', `Entre ${from} y ${end} hay una ruptura: ${crossed.map(d => d.reason).join(' ')}`, crossed);
    }
    if (def.data.comparability.sameSubPeriod && subPeriod(from) !== subPeriod(end)) {
      return fail('sub_period_mismatch', `${def.data.name} solo se compara entre el mismo mes o trimestre de distintos años.`);
    }
    const notes: string[] = [];
    if (def.data.comparability.seasonal && subPeriod(from) !== subPeriod(end)) {
      notes.push('Los periodos tienen distinta estacionalidad; la variación mezcla estacionalidad y tendencia.');
    }
    const [x, y] = [a.data.value!, b.data.value!];
    const percent = x === 0 || !allows(def.data, 'change_pct') ? null : (y - x) / Math.abs(x) * 100;
    if (x === 0) notes.push('El valor inicial es cero oficial: la variación porcentual no está definida.');
    return ok({
      indicator: def.data, from: a.data, to: b.data, absolute: y - x, percent,
      formula: { absolute: 'valor final − valor inicial', percent: '(valor final − valor inicial) / |valor inicial| × 100' },
    }, notes);
  }

  function compare(id: string, codes: readonly string[], period?: string) {
    const def = indicatorOf(id); if (!def.ok) return def;
    const distinct = [...new Set(codes)];
    if (distinct.length < 2) return fail('insufficient_municipalities', 'Una comparación necesita al menos dos municipios distintos.');
    for (const code of distinct) { const t = townOf(code); if (!t.ok) return t; }
    if (!allows(def.data, 'compare')) return fail('operation_not_allowed', `${def.data.name} no admite comparaciones.`);
    const at = (p: string) => distinct.map(code => rows(id, code).find(o => o.period === p));
    const blockers = (entries: (Observation | undefined)[]) => entries.flatMap(o => !o ? [] : checkEndpoint(o, byCode.get(o.municipality)!.name) ?? []);
    const notes: string[] = [];
    let target = period;
    if (target) {
      const valid = checkPeriod(def.data, target); if (!valid.ok) return valid;
    } else {
      const published = [...def.data.periods].reverse();
      target = published.find(p => at(p).every(o => o && !checkEndpoint(o, ''))) ?? published[0];
      if (target !== published[0]) notes.push(`El último periodo publicado (${published[0]}) no permite comparar a todos; se usa ${target}, el último comparable.`);
    }
    const entries = at(target!);
    const problems = blockers(entries);
    if (entries.some(o => !o) || problems.length) {
      return fail(problems[0]?.code ?? 'no_data', `No se pueden comparar en ${target}: ${problems.map(p => p.message).join(' ') || 'falta alguna fila.'}`, entries);
    }
    if (entries.some(o => o!.availability === 'provisional')) notes.push('Dato provisional de la fuente.');
    const ordered = [...entries as Observation[]].sort((p, q) => q.value! - p.value!);
    return ok({ indicator: def.data, period: target!, entries: entries as Observation[], ranking: ordered.map(o => o.municipality) }, notes);
  }

  function difference(id: string, a: string, b: string, period?: string) {
    const result = compare(id, [a, b], period);
    if (!result.ok) return result;
    const [x, y] = [a, b].map(code => result.data.entries.find(o => o.municipality === code)!);
    return ok({
      indicator: result.data.indicator, period: result.data.period, a: x, b: y, absolute: x.value! - y.value!,
      ratio: y.value === 0 ? null : x.value! / y.value!,
      formula: { absolute: 'valor de A − valor de B', ratio: 'valor de A / valor de B' },
    }, result.notes);
  }

  function perCapita(id: string, code: string, period?: string) {
    const def = indicatorOf(id); if (!def.ok) return def;
    if (def.data.kind === 'derivado' && def.data.formula) {
      return period ? observation(id, code, period) : (() => { const l = latest(id, code); return l.ok ? ok(l.data.latest, l.notes) : l; })();
    }
    if (!def.data.perCapita) {
      return fail('not_derivable', `${def.data.name} no tiene un indicador por habitante publicado con denominador y ejercicio acreditados.`,
        { available: indicators.filter(d => d.kind === 'derivado').map(d => d.id) });
    }
    return perCapita(def.data.perCapita, code, period);
  }

  function derivation(o: Observation) {
    const def = byId.get(o.indicator);
    if (!def?.formula) return null;
    return {
      expression: def.formula.expression,
      inputs: def.formula.inputs.map(({ indicator, alignment }) => ({
        indicator, alignment, observation: rows(indicator, o.municipality).find(item => item.period === o.period) ?? null,
      })),
    };
  }

  function provenance(id: string, code: string, period?: string) {
    const def = indicatorOf(id); if (!def.ok) return def;
    const target = period ? observation(id, code, period) : (() => { const l = latest(id, code); return l.ok ? ok(l.data.latest) : l; })();
    if (!target.ok) return target;
    return ok({
      observation: target.data,
      provenance: target.data.provenance,
      source: { organization: def.data.organization, documentation: def.data.sourceUrl },
      distributions: def.data.distributions.map(d => ({ ...d, path: d.path.replace('{ine}', code) })),
      edition: def.data.edition,
      derivation: derivation(target.data),
    });
  }

  function profile(code: string, options: { directOnly?: boolean } = {}) {
    const town = townOf(code); if (!town.ok) return town;
    const items = indicators.map(def => {
      const all = rows(def.id, code).filter(o => !unpublishedAvailabilities.has(o.availability));
      const direct = all.filter(o => directAvailabilities.has(o.availability) && o.value !== null);
      const withValue = all.filter(hasValue);
      const current = all.find(o => o.period === def.coverage.latestPeriod);
      return {
        indicator: def.id, name: def.name, category: def.category,
        latestPeriod: def.coverage.latestPeriod, latestAvailability: current?.availability ?? null,
        latestValue: current?.value ?? null,
        latestDirectPeriod: direct.at(-1)?.period ?? null, directPeriods: direct.length, valuePeriods: withValue.length,
      };
    });
    return ok({ municipality: town.data, indicators: options.directOnly ? items.filter(i => i.directPeriods > 0) : items });
  }

  function checkCompatibility(a: string, b: string) {
    const [x, y] = [byId.get(a), byId.get(b)];
    if (!x || !y) return fail('unknown_indicator', 'Indicador desconocido.');
    if (a === b) return ok({ compatible: true, reasons: [] as string[] });
    const reasons: string[] = [];
    if (x.comparability.group !== y.comparability.group) {
      reasons.push(`«${x.name}» (${x.comparability.rule}) y «${y.name}» (${y.comparability.rule}) pertenecen a grupos metodológicos distintos.`);
    }
    if (x.unit !== y.unit) reasons.push(`Unidades distintas: ${x.unit} y ${y.unit}.`);
    return reasons.length
      ? { ok: false, issue: { code: 'incompatible_indicators', message: reasons.join(' '), details: { a, b } } } as Result<never>
      : ok({ compatible: true, reasons }, ['Mismo grupo y unidad, pero son subconjuntos distintos de la misma serie: no se suman ni se restan sin comprobar su definición.']);
  }

  return {
    indicators, municipalities,
    resolveMunicipality, resolveIndicator, observation, latest, series, change, compare, difference, perCapita,
    derivation, provenance, profile, checkCompatibility,
    coverage: (id: string) => { const d = indicatorOf(id); return d.ok ? ok(d.data.coverage) : d; },
    getIndicator: (id: string) => byId.get(id),
    /** Claves normalizadas del catálogo, para que los intérpretes localicen menciones sin duplicar índices. */
    lexicon: () => ({
      municipalities: new Map([...townIndex].map(([k, codes]) => [k, [...codes]] as const)),
      indicators: termIndex.reduce((map, [k, id]) => map.set(k, [...new Set([...(map.get(k) ?? []), id])]), new Map<string, string[]>()),
    }),
  };
}

export type Statistics = ReturnType<typeof createStatistics>;

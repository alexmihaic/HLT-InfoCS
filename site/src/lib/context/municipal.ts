import type { Statistics } from '../catalog/engine.ts';
import { availabilityLabels, directAvailabilities, type IndicatorDef, type Observation } from '../catalog/types.ts';

export const contextIndicators = ['poblacion', 'renta-media', 'paro-registrado', 'empresas', 'deuda-viva', 'gasto-por-habitante'] as const;
export const horizons = [1, 5, 10] as const;
export const bands = [
  { min: 0, max: 999, label: 'Menos de 1.000' },
  { min: 1000, max: 4999, label: 'De 1.000 a 4.999' },
  { min: 5000, max: 19999, label: 'De 5.000 a 19.999' },
  { min: 20000, max: 49999, label: 'De 20.000 a 49.999' },
  { min: 50000, max: Infinity, label: '50.000 o más' },
] as const;
export const minPeers = 5;
export const comparisonFormulas = {
  median: 'Ordenar las cifras de los otros municipios. Si hay un número impar, tomar el valor central; si es par, promediar los dos centrales.',
  range: 'Mínimo y máximo de esas mismas cifras.',
  absolute: 'Valor de tu municipio − mediana del grupo.',
  percent: '(Valor de tu municipio − mediana) / |mediana| × 100. Si la mediana es cero, no se calcula.',
};

const bandOf = (value: number) => bands.find(band => band.min <= value && value <= band.max)!;
const isNumeric = (o: Observation): o is Observation & { value: number } => o.value !== null && Number.isFinite(o.value);
const direct = (o: Observation | null): o is Observation & { value: number } =>
  !!o && directAvailabilities.has(o.availability) && isNumeric(o);

function read(stats: Statistics, id: string, code: string, period: string) {
  const entry = stats.observation(id, code, period);
  return entry.ok ? entry.data : null;
}

// Solo el derivado de CONPREL: no se recalcula ni se redondea de nuevo antes de compararlo.
function assess(stats: Statistics, def: IndicatorDef, observation: Observation | null) {
  if (!observation) return { reason: 'Sin fila para este periodo.', numerator: null };
  // M17 conserva estas dos unidades con otra grafía en la distribución municipal.
  const unit = def.id === 'poblacion' ? 'personas' : def.id === 'renta-media' ? 'EUR/persona/año' : def.unit;
  if (observation.unit !== unit) {
    return { reason: 'Unidad incompatible con el indicador.', numerator: null };
  }
  if (direct(observation)) return { reason: null, numerator: null };
  if (observation.availability === 'calculado' && def.id === 'gasto-por-habitante' && isNumeric(observation)) {
    const inputs = stats.derivation(observation)?.inputs;
    const amount = inputs?.find(i => i.indicator === 'gastos-liquidados')?.observation ?? null;
    const population = inputs?.find(i => i.indicator === 'poblacion')?.observation ?? null;
    if (direct(amount) && direct(population) && population.value > 0) return { reason: null, numerator: amount.value };
    return { reason: 'Sin gasto liquidado directo o padrón válido del mismo ejercicio.', numerator: null };
  }
  return {
    reason: availabilityLabels[observation.availability] + (observation.bound && observation.raw ? ` (${observation.raw})` : ''),
    numerator: null,
  };
}

export function municipalHistory(stats: Statistics, def: IndicatorDef, code: string, period: string) {
  const current = read(stats, def.id, code, period);
  return horizons.map(years => {
    const from = String(Number(period.slice(0, 4)) - years) + period.slice(4);
    const old = read(stats, def.id, code, from);
    const crossed = def.discontinuities.filter(d => from < d.before && d.before <= period);
    const initial = assess(stats, def, old).reason;
    const final = assess(stats, def, current).reason;
    const reason = !def.periods.includes(from) ? 'Ese periodo no está en el archivo publicado por InfoCs.'
      : crossed.length ? crossed.map(d => d.reason).join(' ')
      : initial ? `${from}: ${initial}` : final ? `${period}: ${final}` : null;
    const result = reason ? null : stats.change(def.id, code, from, period);
    return { years, from, to: period, change: result?.ok ? result.data : null,
      reason: reason ?? (result?.ok === false ? result.issue.message : null) };
  });
}

// Cache por motor, indicador y periodo: el universo no cambia entre fichas del mismo build.
const universes = new WeakMap<Statistics, Map<string, ReturnType<typeof loadUniverse>>>();
function loadUniverse(stats: Statistics, def: IndicatorDef, period: string) {
  const year = period.slice(0, 4);
  return stats.municipalities.map(town => {
    const padron = read(stats, 'poblacion', town.code, year);
    const population = direct(padron) && padron.value > 0 ? padron.value : null;
    const observation = read(stats, def.id, town.code, period);
    return { ...town, population, band: population === null ? null : bandOf(population), observation, ...assess(stats, def, observation) };
  });
}

export function municipalPeers(stats: Statistics, def: IndicatorDef, code: string, period: string) {
  let cache = universes.get(stats);
  if (!cache) universes.set(stats, cache = new Map());
  const key = `${def.id}|${period}`;
  const universe = cache.get(key) ?? loadUniverse(stats, def, period);
  cache.set(key, universe);
  const target = universe.find(town => town.code === code)!;
  const unclassified = universe.filter(town => town.band === null);
  const group = target.band ? universe.filter(town => town.band === target.band) : [];
  const peers = group.filter(town => town.code !== code);
  const comparable = peers.filter(town => town.reason === null);
  const excluded = peers.filter(town => town.reason !== null);
  const values = comparable.map(town => town.observation!.value!).sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  const median = values.length < minPeers ? null : values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
  const absolute = median !== null && target.reason === null && target.observation ? target.observation.value! - median : null;
  return {
    target, year: period.slice(0, 4), groupTotal: group.length, comparable, excluded, unclassified,
    values, median, absolute, percent: median !== null && median !== 0 && absolute !== null ? absolute / Math.abs(median) * 100 : null,
    range: median === null ? null : [values[0], values.at(-1)!] as const,
  };
}

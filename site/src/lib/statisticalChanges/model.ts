import { directAvailabilities, valueAvailabilities, type Observation } from '../catalog/types.ts';

export const changeLabels = {
  nuevo_periodo: 'Nuevo periodo',
  revision: 'Revisión de valor',
  disponibilidad: 'Cambio de disponibilidad',
  recuperacion: 'Dato recuperado',
  ampliacion: 'Ampliación de cobertura',
  reduccion: 'Reducción de cobertura',
  metodologia: 'Cambio metodológico',
} as const;

export type ChangeKind = keyof typeof changeLabels;
export interface EditionRef {
  id: string;
  family: string;
  incorporatedAt: string;
  evidence: string;
}
export interface ChangeObservation extends Observation {
  /** Identidad acreditada de una metodología comparable. Null si no consta. */
  method: string | null;
  /** Cambio de cobertura explícito y acreditado para esta observación. */
  coverage?: { direction: 'ampliacion' | 'reduccion'; evidence: string };
  methodology?: { description: string; evidence: string };
}
export type StatisticalEdition = Omit<EditionRef, 'incorporatedAt' | 'evidence'> & {
  status: 'candidate' | 'approved' | 'published';
  incorporatedAt?: string;
  evidence?: string;
  observations: readonly ChangeObservation[];
};
export interface StatisticalChange {
  id: string;
  kind: ChangeKind;
  indicator: string;
  municipality: string;
  period: string;
  previousEdition: string;
  edition: string;
  before: ChangeObservation | null;
  after: ChangeObservation;
  variation: { absolute: number; percent: number | null } | null;
}

const rowKey = ({ indicator, municipality, period }: ChangeObservation) => [indicator, municipality, period].join('/');
const periodKey = ({ indicator, period }: ChangeObservation) => [indicator, period].join('/');
const hasValue = (row: Observation) => valueAvailabilities.has(row.availability) && row.value !== null;
const publishedRow = (row: Observation) => row.provenance.sha256 !== null &&
  !['sin_fila', 'fuera_de_archivo', 'pendiente'].includes(row.availability);

function nature(before: ChangeObservation | undefined, after: ChangeObservation, newPeriod: boolean): ChangeKind | null {
  if (after.methodology && before?.method !== after.method) return 'metodologia';
  if (after.coverage?.direction === 'ampliacion' && publishedRow(after) && (!before || before.availability === 'sin_fila')) return 'ampliacion';
  if (after.coverage?.direction === 'reduccion' && before && publishedRow(before) && after.availability === 'sin_fila') return 'reduccion';
  if (newPeriod && publishedRow(after)) return 'nuevo_periodo';
  // No comparar huecos de archivo, estados técnicos ni ausencias de fila sin evidencia de cobertura.
  if (!before || !publishedRow(before) || !publishedRow(after)) return null;
  if (!hasValue(before) && hasValue(after)) return 'recuperacion';
  const bothExact = directAvailabilities.has(before.availability) && directAvailabilities.has(after.availability);
  if (before.availability !== after.availability && !bothExact) return 'disponibilidad';
  if (hasValue(before) && hasValue(after) && before.value !== after.value) return 'revision';
  // Un cambio de cota modifica la información publicada aunque el campo numérico siga vacío.
  const a = before.bound, b = after.bound;
  if (a?.op !== b?.op || a?.n !== b?.n) return 'disponibilidad';
  return null;
}

function variation(kind: ChangeKind, before: ChangeObservation | undefined, after: ChangeObservation) {
  if (kind !== 'revision' || !before || before.unit !== after.unit || !before.method || before.method !== after.method ||
      !directAvailabilities.has(before.availability) || !directAvailabilities.has(after.availability) ||
      before.value === null || after.value === null) return null;
  const absolute = after.value - before.value;
  return { absolute, percent: before.value === 0 ? null : absolute / Math.abs(before.value) * 100 };
}

function isPublished(edition: StatisticalEdition): edition is StatisticalEdition & EditionRef {
  return edition.status === 'published' && !!edition.evidence && Number.isFinite(Date.parse(edition.incorporatedAt ?? ''));
}

/** Rebuild determinista. Cada familia empieza con su primera edición acreditada, sin emitir eventos. */
export function detectStatisticalChanges(editions: readonly StatisticalEdition[]) {
  const published = editions.filter(isPublished).sort((a, b) =>
    Date.parse(a.incorporatedAt) - Date.parse(b.incorporatedAt) || a.id.localeCompare(b.id));
  const refs = new Map<string, EditionRef>();
  const baselines: EditionRef[] = [];
  const families = new Map<string, { id: string; rows: Map<string, ChangeObservation>; periods: Set<string>; indicators: Set<string> }>();
  const events: StatisticalChange[] = [];

  for (const { id, family, incorporatedAt, evidence, observations } of published) {
    if (refs.has(id)) continue;
    const ref = { id, family, incorporatedAt, evidence };
    refs.set(id, ref);
    const rows = new Map(observations.map(row => [rowKey(row), row]));
    if (rows.size !== observations.length) throw new Error('Observaciones estadísticas duplicadas en ' + id);
    const previous = families.get(family);
    if (!previous) baselines.push(ref);
    else for (const [key, after] of rows) {
      const before = previous.rows.get(key);
      const newPeriod = previous.indicators.has(after.indicator) && !previous.periods.has(periodKey(after));
      const kind = nature(before, after, newPeriod);
      if (!kind) continue;
      events.push({
        id: ['stats-v1', id, kind, key].join('/'), kind,
        indicator: after.indicator, municipality: after.municipality, period: after.period,
        previousEdition: previous.id, edition: id, before: before ?? null, after,
        variation: variation(kind, before, after),
      });
    }
    const periods = previous?.periods ?? new Set<string>();
    const indicators = previous?.indicators ?? new Set<string>();
    for (const row of observations.filter(publishedRow)) {
      periods.add(periodKey(row));
      indicators.add(row.indicator);
    }
    families.set(family, { id, rows, periods, indicators });
  }
  return { editions: [...refs.values()], baselines, events };
}

/** La cronología presenta una entrada por edición, indicador, periodo y naturaleza. */
export function groupStatisticalChanges(events: readonly StatisticalChange[]) {
  const groups = new Map<string, StatisticalChange[]>();
  for (const event of events) {
    const id = [event.edition, event.kind, event.indicator, event.period].join('--');
    let rows = groups.get(id);
    if (!rows) groups.set(id, rows = []);
    rows.push(event);
  }
  return [...groups].map(([id, events]) => ({ id, events })).reverse();
}

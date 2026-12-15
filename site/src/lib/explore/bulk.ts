/**
 * EXPLORE-01 · Distribución compacta de un indicador para los 135 municipios. Se genera en la compilación con el
 * motor de DATA-01 y se lee en el navegador reconstruyendo las observaciones para el mismo motor: el explorador
 * no tiene catálogo ni reglas propias de series. Una sola descarga por indicador (en lugar de una por municipio).
 */
import type { Availability, DataProvider, IndicatorDef, Municipality, Observation } from '../catalog/types.ts';

export const availabilityOrder: readonly Availability[] = [
  'directo', 'cero_oficial', 'asignado', 'estimacion', 'provisional', 'calculado',
  'suprimido', 'minimo', 'ausente', 'sin_fila', 'fuera_de_archivo', 'pendiente',
];
/** [valor, disponibilidad, operador de la cota, cota, marca original]; 0 = sin fila para ese periodo. */
export type BulkCell = 0 | [value: number | null, availability: number, op?: '<' | '>=', bound?: number, raw?: string | null];
export interface BulkFile {
  version: 1;
  indicator: string;
  periods: string[];
  towns: Record<string, BulkCell[]>;
}

export const bulkUrl = (id: string) => '/explorar/datos/' + encodeURIComponent(id) + '.json';

/** Compilación: `read` es el lector de observaciones del motor (series con periodos no publicados incluidos). */
export function buildBulk(def: Pick<IndicatorDef, 'id' | 'periods'>, towns: readonly Pick<Municipality, 'code'>[],
  read: (code: string) => readonly Observation[]): BulkFile {
  const index = new Map(def.periods.map((period, i) => [period, i]));
  const result: Record<string, BulkCell[]> = {};
  for (const { code } of towns) {
    const cells: BulkCell[] = def.periods.map(() => 0);
    for (const o of read(code)) {
      const i = index.get(o.period);
      if (i === undefined) continue;
      const cell: BulkCell = [o.value, availabilityOrder.indexOf(o.availability)];
      if (o.bound) cell.push(o.bound.op, o.bound.n, o.raw);
      else if (o.raw !== null && o.value === null) cell.push(undefined, undefined, o.raw);
      cells[i] = cell;
    }
    result[code] = cells;
  }
  return { version: 1, indicator: def.id, periods: [...def.periods], towns: result };
}

/** Navegador y pruebas: reconstruye observaciones mínimas (la procedencia completa se pide a TRUST-01 al comprobar). */
export function observationsFromBulk(def: IndicatorDef, file: BulkFile, code: string): Observation[] {
  const cells = file.towns[code];
  if (!cells) return [];
  return cells.flatMap((cell, i) => {
    if (cell === 0) return [];
    const [value, availability, op, n, raw] = cell;
    return [{
      indicator: def.id, municipality: code, period: file.periods[i], value, availability: availabilityOrder[availability],
      raw: raw ?? null, bound: op && n !== undefined ? { op, n } : null, unit: def.unit, notes: [],
      provenance: { organization: def.organization, url: null, documentation: def.sourceUrl, sha256: null, consultedAt: null,
        publishedAt: null, line: null, edition: def.edition.label },
    } satisfies Observation];
  });
}

/** Proveedor del motor con los ficheros ya descargados. */
export function bulkProvider(defs: ReadonlyMap<string, IndicatorDef>, files: ReadonlyMap<string, BulkFile>): DataProvider {
  const cache = new Map<string, readonly Observation[]>();
  return {
    read(id, code) {
      const key = id + '|' + code;
      let hit = cache.get(key);
      if (!hit) {
        const file = files.get(id), def = defs.get(id);
        if (!file || !def) throw new Error('Datos sin cargar: ' + id);
        cache.set(key, hit = observationsFromBulk(def, file, code));
      }
      return hit;
    },
  };
}

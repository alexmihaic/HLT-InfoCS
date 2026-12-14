/**
 * DATA-01 · Catálogo estadístico común.
 * Tipos compartidos por el motor de consulta (engine.ts), las definiciones editoriales y los adaptadores.
 * No contiene datos: las series siguen viviendo en las distribuciones existentes.
 */

/** Disponibilidad normalizada de una observación. Nunca se convierte una ausencia o una supresión en cero. */
export type Availability =
  | 'directo'          // valor publicado por la fuente
  | 'cero_oficial'     // cero publicado por la fuente (no es una ausencia)
  | 'asignado'         // valor asignado por el INE (promedio de comarca agraria), no es una estimación municipal propia
  | 'estimacion'       // estimación oficial experimental
  | 'provisional'      // dato provisional de la fuente
  | 'calculado'        // cálculo de InfoCs a partir de otros indicadores
  | 'suprimido'        // secreto estadístico (por ejemplo «<5»): no es cero
  | 'minimo'           // cota inferior publicada (por ejemplo «>=8»): no es un valor
  | 'ausente'          // celda vacía, marca sin valor o dato no publicado
  | 'sin_fila'         // el municipio no figura en la fuente
  | 'fuera_de_archivo' // periodo anterior al archivo conservado para ese municipio
  | 'pendiente';       // fuente o metodología pendientes

export const valueAvailabilities: ReadonlySet<Availability> = new Set<Availability>([
  'directo', 'cero_oficial', 'asignado', 'estimacion', 'provisional', 'calculado',
]);
export const directAvailabilities: ReadonlySet<Availability> = new Set<Availability>(['directo', 'cero_oficial']);
/** Estados que no describen un periodo realmente publicado. */
export const unpublishedAvailabilities: ReadonlySet<Availability> = new Set<Availability>(['fuera_de_archivo', 'pendiente']);

export const availabilityLabels: Readonly<Record<Availability, string>> = {
  directo: 'Dato directo de la fuente',
  cero_oficial: 'Cero oficial',
  asignado: 'Valor asignado por el INE',
  estimacion: 'Estimación oficial',
  provisional: 'Dato provisional',
  calculado: 'Cálculo de InfoCs',
  suprimido: 'Suprimido por secreto estadístico',
  minimo: 'Mínimo publicado',
  ausente: 'Sin dato publicado',
  sin_fila: 'El municipio no figura en la fuente',
  fuera_de_archivo: 'Periodo fuera del archivo',
  pendiente: 'Fuente o metodología pendientes',
};

export interface Bound { op: '<' | '>='; n: number }

export interface Provenance {
  organization: string;
  /** Fichero o recurso concreto que respalda la cifra. */
  url: string | null;
  /** Página de documentación o metodología de la fuente. */
  documentation: string | null;
  sha256: string | null;
  /** Fecha en que InfoCs consultó la fuente (ISO). */
  /** Fecha de consulta acreditada por la fuente (`checked_at`). Null cuando no consta; nunca se sustituye por la fecha del fichero. */
  consultedAt: string | null;
  /** Alcance de esa fecha: `fichero` la acredita el fichero que contiene la observación; `coleccion` es la fecha del conjunto consultado, no de la observación concreta. */
  consultedScope?: 'fichero' | 'coleccion';
  /** Fecha de conservación del fichero local, distinta de la consulta acreditada. Solo informativa. */
  preservedAt?: string | null;
  publishedAt: string | null;
  /** Línea, fila o referencia dentro del original, cuando se conserva. */
  line: number | null;
  /** Edición publicada de la distribución a la que pertenece la cifra. */
  edition: string;
}

export interface Observation {
  indicator: string;
  municipality: string;
  period: string;
  value: number | null;
  availability: Availability;
  /** Marca original de la fuente, tal como se publicó. */
  raw: string | null;
  bound: Bound | null;
  unit: string;
  provenance: Provenance;
  notes: string[];
}

export type Operation = 'value' | 'series' | 'compare' | 'difference' | 'change_abs' | 'change_pct';
export type Frequency = 'mensual' | 'trimestral' | 'semestral' | 'anual' | 'puntual';
export type Measure = 'stock' | 'flujo' | 'media' | 'mediana' | 'importe' | 'ratio';

export interface Discontinuity {
  /** Primer periodo posterior a la ruptura. */
  before: string;
  kind: 'metodologica' | 'fuente' | 'calendario';
  reason: string;
}

export interface Formula {
  expression: string;
  inputs: { indicator: string; alignment: string }[];
}

export interface Distribution {
  id: string;
  label: string;
  /** Plantilla de ruta con {ine} cuando la distribución es municipal. */
  path: string;
  formats: string[];
  /** La ruta municipal solo se genera cuando la fuente publica ese municipio (p. ej. la liquidación CONPREL). */
  conditional?: boolean;
}

export interface Comparability {
  /** Mismo grupo = mismo concepto y metodología acreditados. */
  group: string;
  rule: string;
  /** Las comparaciones entre periodos exigen el mismo mes o trimestre. */
  sameSubPeriod?: boolean;
  /** La serie tiene estacionalidad: se avisa al comparar meses distintos. */
  seasonal?: boolean;
}

export interface IndicatorDef {
  id: string;
  name: string;
  description: string;
  category: string;
  synonyms: string[];
  /** Términos para los que este indicador es la lectura por defecto cuando varios comparten sinónimo. */
  preferredFor: string[];
  kind: 'observado' | 'derivado';
  measure: Measure;
  unit: string;
  digits: number;
  organization: string;
  sourceUrl: string;
  frequency: Frequency;
  /** Periodos realmente publicados para al menos un municipio. */
  periods: string[];
  coverage: Coverage;
  availabilityStates: Availability[];
  operations: Operation[];
  comparability: Comparability;
  discontinuities: Discontinuity[];
  formula: Formula | null;
  /** Indicador publicado por habitante que corresponde a este importe, si existe. */
  perCapita: string | null;
  note: string | null;
  distributions: Distribution[];
  /** Indicador del que este es un desglose. No implica que los componentes sumen el total. */
  breakdownOf: string | null;
  /** Edición publicada de la familia de datos que respalda el indicador (ver `CatalogFamily`). */
  edition: { family: string; label: string; consultedAt: string | null; preservedAt: string | null };
}

export interface Capture { url: string; sha256: string | null; documentation: string | null; periods: string[] }
/** Conjunto de datos publicado (corte, edición y capturas originales) que respalda varios indicadores. */
export interface CatalogFamily { id: string; label: string; edition: string; consultedAt: string | null; preservedAt?: string | null; captures: Capture[] }

export interface Coverage {
  municipalities: number;
  latestPeriod: string | null;
  latest: { withValue: number; direct: number; byAvailability: Partial<Record<Availability, number>> };
  withValueByPeriod: [period: string, municipalities: number][];
}

export interface Municipality { readonly code: string; readonly name: string; readonly variants: readonly string[] }

export interface DataProvider {
  /** Todas las observaciones de un indicador para un municipio, ordenadas por periodo. */
  read(indicator: string, municipality: string): readonly Observation[];
}

export type IssueCode =
  | 'unknown_municipality' | 'ambiguous_municipality' | 'unknown_indicator' | 'ambiguous_indicator'
  | 'unknown_period' | 'ambiguous_period' | 'period_order' | 'no_data' | 'value_unavailable'
  | 'operation_not_allowed' | 'incompatible_availability' | 'discontinuity' | 'sub_period_mismatch'
  | 'incompatible_indicators' | 'indicator_suggestion' | 'not_derivable' | 'insufficient_municipalities';

export interface Issue { code: IssueCode; message: string; details?: unknown }
export type Result<T> = { ok: true; data: T; notes: string[] } | { ok: false; issue: Issue };

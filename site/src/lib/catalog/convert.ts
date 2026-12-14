/**
 * Conversión de las distribuciones municipales publicadas (JSON de /municipios/{ine}/observatorio/…) a
 * observaciones normalizadas. La utilizan tanto la compilación (providers.ts, a partir de los mismos objetos
 * que generan esos ficheros) como el navegador (query/browser.ts, a partir de los ficheros descargados), de
 * modo que existe una única definición de disponibilidad y procedencia.
 */
import type { Availability, Bound, Observation } from './types.ts';

export const parseBound = (marker: string | null): Bound | null => {
  const m = marker && /^\s*(<|>=|≥)\s*(\d+)\s*$/.exec(marker);
  return m ? { op: m[1] === '<' ? '<' : '>=', n: Number(m[2]) } : null;
};
const official = (value: number | null): Availability => value === 0 ? 'cero_oficial' : 'directo';

export interface Capture {
  url: string | null; documentation: string | null; sha256: string | null;
  checked_at: string | null; published_at: string | null; file_mtime_utc: string | null;
}
export interface M17Export {
  observations: { series_id: string; period: string; unit: string; value: number | null; availability: string;
    raw_token: string | null; line: number | null; adrh_method: string | null; source: Capture | null }[];
}
interface Common { organismo: string; metodologia: string; fuente: string; sha256_fuente: string; indicador: string;
  periodo: string; valor: number | null; unidad: string; marca_origen: string | null; estado: string }
export interface EmploymentExport { consulta: string; observaciones: Common[] }
export interface HousingExport { consulta: string; observaciones: Common[] }
export interface DebtExport {
  origen_deuda: string; catalogo: string;
  observaciones: { ejercicio: string; deuda_eur: number; importe_origen_miles_eur: number; deuda_por_habitante_eur: number | null;
    poblacion_ine: number | null; fecha_poblacion: string; estado_poblacion: string; informe_hacienda: string | null;
    archivo_hacienda: string | null; sha256_hacienda: string | null; consultado_hacienda: string;
    linea_en_extraccion: number | null; fila_hoja_hacienda: number | null }[];
}
export interface FunctionalExport {
  consulta: string;
  observaciones: { ejercicio: string; nivel: string | null; codigo: string | null; importe_eur: number | null;
    fuente_liquidacion: string; sha256_conprel: string }[];
}

const base = (indicator: string, municipality: string, period: string, unit: string) => ({ indicator, municipality, period, unit });

export function fromM17(code: string, id: string, data: M17Export, edition: string, organization: string): Observation[] {
  return data.observations.filter(row => row.series_id === id).map(row => {
    const capture = row.source;
    const availability: Availability = row.availability === 'directo' ? official(row.value) : row.availability === 'asignado' ? 'asignado'
      : row.availability === 'suprimido' ? 'suprimido' : row.availability === 'ausente_celda' ? 'ausente'
        : row.availability === 'sin_fila' ? 'sin_fila' : row.availability === 'periodo_no_publicado_en_archivo' ? 'fuera_de_archivo' : 'pendiente';
    return {
      ...base(id, code, row.period, row.unit), value: availability === 'suprimido' ? null : row.value, availability,
      raw: row.raw_token || null, bound: parseBound(row.raw_token), notes: row.adrh_method ? ['Método ADRH: ' + row.adrh_method] : [],
      provenance: {
        organization, url: capture?.url ?? null, documentation: capture?.documentation ?? null, sha256: capture?.sha256 ?? null,
        consultedAt: capture?.checked_at ?? null, consultedScope: 'fichero', preservedAt: capture?.file_mtime_utc ?? null, publishedAt: capture?.published_at ?? null,
        line: row.line, edition,
      },
    };
  });
}

function fromCommon(code: string, id: string, data: EmploymentExport | HousingExport, edition: string): Observation[] {
  return data.observaciones.filter(row => row.indicador === id).map(row => {
    const availability: Availability = row.estado === 'directo' ? official(row.valor) : row.estado === 'suprimido' ? 'suprimido'
      : row.estado === 'cota' ? 'minimo' : row.estado === 'provisional' ? 'provisional' : row.estado === 'estimacion' ? 'estimacion'
        : row.estado === 'sin_fila' ? 'sin_fila' : 'ausente';
    return {
      ...base(id, code, row.periodo, row.unidad), value: row.valor, availability, raw: row.marca_origen, bound: parseBound(row.marca_origen), notes: [],
      provenance: { organization: row.organismo, url: row.fuente, documentation: row.metodologia, sha256: row.sha256_fuente,
        consultedAt: data.consulta, consultedScope: 'coleccion', publishedAt: null, line: null, edition },
    };
  });
}
export const fromEmployment = fromCommon;
export const fromHousing = fromCommon;

export function fromDebt(code: string, id: string, data: DebtExport, edition: string): Observation[] {
  const perHead = id === 'deuda-por-habitante';
  return data.observaciones.map(row => {
    const value = perHead ? row.deuda_por_habitante_eur : row.deuda_eur;
    return {
      ...base(id, code, row.ejercicio, perHead ? '€/habitante' : '€'), value,
      availability: perHead ? (value === null ? 'ausente' : 'calculado') : official(value),
      raw: perHead ? null : String(row.importe_origen_miles_eur) + ' miles de €', bound: null,
      notes: !perHead ? [] : value === null ? ['Sin padrón compatible: ' + row.estado_poblacion] : [`Padrón ${row.poblacion_ine} a ${row.fecha_poblacion}`],
      provenance: {
        organization: data.origen_deuda, url: row.archivo_hacienda ?? row.informe_hacienda, documentation: data.catalogo,
        sha256: row.sha256_hacienda, consultedAt: row.consultado_hacienda, consultedScope: 'fichero', publishedAt: null,
        line: row.fila_hoja_hacienda ?? row.linea_en_extraccion, edition,
      },
    } as Observation;
  });
}

const conprelOrganization = 'Ministerio de Hacienda (CONPREL)';
const conprelBase = (url: string) => url.split('/Consulta/')[0];

/** `data` es null cuando el municipio no tiene fichero de liquidación: no figura en la fuente. */
export function fromLiquidation(code: string, id: string, data: { consulta: string; observaciones: Record<string, any>[] } | null,
  edition: string, years: readonly string[]): Observation[] {
  const field = id === 'ingresos-liquidados' ? 'ingresos_eur' : id === 'gastos-liquidados' ? 'gastos_eur' : 'gasto_por_habitante_eur';
  const state = id === 'ingresos-liquidados' ? 'estado_ingresos' : id === 'gastos-liquidados' ? 'estado_gastos' : 'estado_gasto_por_habitante';
  const derived = id === 'gasto-por-habitante';
  const unit = derived ? '€/habitante' : '€';
  return years.map(year => {
    const row = data?.observaciones.find(item => item.ejercicio === year);
    const value: number | null = row ? row[field] : null;
    const availability: Availability = !data ? 'sin_fila' : value === null ? 'ausente' : derived ? 'calculado' : official(value);
    return {
      ...base(id, code, year, unit), value, availability, raw: null, bound: null,
      notes: row && value === null ? [row[state]] : row && derived ? [`Padrón ${row.poblacion_ine} a ${row.fecha_poblacion}`] : [],
      provenance: row ? {
        organization: conprelOrganization, url: row.fuente_liquidacion, documentation: conprelBase(row.fuente_liquidacion), sha256: row.sha256_conprel,
        consultedAt: data!.consulta, consultedScope: 'coleccion', publishedAt: null, line: null, edition,
      } : { organization: conprelOrganization, url: null, documentation: null, sha256: null, consultedAt: null, publishedAt: null, line: null, edition },
    };
  });
}

export function fromFunctional(code: string, id: string, area: string, data: FunctionalExport | null, edition: string,
  years: readonly string[]): Observation[] {
  const exercises = data ? [...new Set(data.observaciones.map(row => row.ejercicio))].sort() : years;
  return exercises.map(year => {
    const rows = data?.observaciones.filter(row => row.ejercicio === year) ?? [];
    const item = rows.find(row => row.nivel === 'área' && row.codigo === area);
    const withBreakdown = rows.some(row => row.codigo !== null);
    const availability: Availability = !data ? 'sin_fila' : item ? official(item.importe_eur) : 'ausente';
    const sample = rows[0];
    return {
      ...base(id, code, year, '€'), value: item?.importe_eur ?? null, availability, raw: null, bound: null,
      notes: data && !item ? [withBreakdown ? 'Área ausente del desglose publicado' : 'Sin desglose publicado'] : [],
      provenance: {
        organization: conprelOrganization, url: sample?.fuente_liquidacion ?? null, documentation: sample ? conprelBase(sample.fuente_liquidacion) : null,
        sha256: sample?.sha256_conprel ?? null, consultedAt: data?.consulta ?? null, consultedScope: 'coleccion', publishedAt: null, line: null, edition,
      },
    };
  });
}

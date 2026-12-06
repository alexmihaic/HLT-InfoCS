import raw from '../../data/observatorio.json?raw';
import { municipalities } from './municipalities';

export const indicators = {
  poblacion: { label: 'Población municipal', unit: 'habitantes', source: 'INE · Padrón municipal' },
  'renta-media': { label: 'Renta neta media por persona', unit: '€ por persona y año', source: 'INE · Atlas de renta' },
  'renta-hogar': { label: 'Renta neta media por hogar', unit: '€ por hogar y año', source: 'INE · Atlas de renta' },
  'paro-registrado': { label: 'Paro registrado', unit: 'personas', source: 'SEPE · Paro por municipio' },
} as const;

export const indicatorIds = Object.keys(indicators) as Indicator[];
export type Indicator = keyof typeof indicators;

export const states = {
  directo: 'Dato directo',
  asignado: 'Asignado por el INE',
  suprimido: 'Suprimido',
  ausente_celda: 'Celda sin dato',
  sin_fila: 'Sin fila en la fuente',
  periodo_no_publicado_en_archivo: 'Periodo fuera del archivo',
  pendiente_fuente: 'Fuente pendiente',
  naturaleza_pendiente: 'Metodología pendiente',
} as const;

export type Observation = [
  period: string, value: number | null, status: keyof typeof states, original: string | null,
  source: number | null, line: number | null, method: string | null, adrhPopulation: number | null,
  adrhSource: number | null, adrhLine: number | null,
];

export interface Capture {
  capture_id: string;
  file: string;
  url: string;
  operation: string;
  documentation: string;
  sha256: string;
  checked_at: string | null;
  published_at: string | null;
  file_mtime_utc: string | null;
}

type MunicipalSeries = Record<Indicator, Observation[]>;
interface Snapshot {
  generation: string;
  contract_version: string;
  cut_id: string;
  cut_periods: Record<Indicator, string[]>;
  territory: { url: string; reference_date: string; sha256: string };
  series: Record<Indicator, { unit: string; selector: string; operation: string; publisher: string }>;
  adrh_methodology_url: string;
  sources: Capture[];
  municipalities: Record<string, MunicipalSeries>;
}

export const snapshot = JSON.parse(raw) as Snapshot;
if (snapshot.contract_version !== '1.0.0' || Object.keys(snapshot.municipalities).length !== municipalities.length ||
    municipalities.some(({ code }) => !Object.hasOwn(snapshot.municipalities, code))) {
  throw new Error('El corte M17 no coincide con el contrato o catálogo INE del portal.');
}

export const preservedAt = snapshot.sources.map(capture => capture.checked_at ?? capture.file_mtime_utc ?? '')
  .sort().at(-1)?.slice(0, 10);

export function captureAt(index: number | null) {
  return index === null ? null : snapshot.sources[index];
}

export function latestObservation(code: string, id: Indicator) {
  const period = snapshot.cut_periods[id].at(-1);
  const row = snapshot.municipalities[code][id].find(item => item[0] === period);
  if (!row) throw new Error(`El corte carece de ${id} para el municipio ${code}.`);
  return row;
}

export function downloadPath(code: string, format: 'csv' | 'json') {
  return `/municipios/${code}/observatorio/series.${format}`;
}

export function municipalExport(code: string, name: string) {
  return {
    contract_version: snapshot.contract_version, generation: snapshot.generation, cut_id: snapshot.cut_id,
    geo_code: code, municipality: name, territory: snapshot.territory,
    adrh_methodology_url: snapshot.adrh_methodology_url,
    observations: indicatorIds.flatMap(series_id => snapshot.municipalities[code][series_id].map(row => {
      const [period, value, availability, raw_token, source, line, adrh_method, adrh_population,
        adrhSource, adrh_line] = row;
      const { unit, selector } = snapshot.series[series_id];
      return {
        series_id, period, unit, value, availability, raw_token, selector, source: captureAt(source), line,
        adrh_method, adrh_population, adrh_source: captureAt(adrhSource), adrh_line,
        in_cut: snapshot.cut_periods[series_id].includes(period),
      };
    })),
  };
}

export function municipalCsv(data: ReturnType<typeof municipalExport>) {
  const fields = ['contrato', 'generacion', 'corte_id', 'ine', 'municipio', 'serie', 'periodo', 'unidad',
    'valor', 'estado', 'marca_original', 'en_corte', 'selector', 'fuente_url', 'fuente_tabla',
    'fuente_sha256', 'fuente_linea', 'consultado_en', 'publicado_en', 'conservado_en',
    'metodo_adrh', 'poblacion_adrh', 'adrh_fuente_url', 'adrh_fuente_sha256', 'adrh_linea', 'metodologia_adrh'];
  const records = data.observations.map(row => [
    data.contract_version, data.generation, data.cut_id, data.geo_code, data.municipality, row.series_id,
    row.period, row.unit, row.value, row.availability, row.raw_token, row.in_cut, row.selector,
    row.source?.url, row.source?.operation, row.source?.sha256, row.line, row.source?.checked_at,
    row.source?.published_at, row.source?.file_mtime_utc, row.adrh_method, row.adrh_population,
    row.adrh_source?.url, row.adrh_source?.sha256, row.adrh_line,
    row.adrh_method ? data.adrh_methodology_url : null,
  ]);
  return '\uFEFF' + [fields, ...records].map(record => record.map(value => {
    const field = String(value ?? '');
    return /[;"\r\n]/.test(field) ? '"' + field.replaceAll('"', '""') + '"' : field;
  }).join(';')).join('\n') + '\n';
}

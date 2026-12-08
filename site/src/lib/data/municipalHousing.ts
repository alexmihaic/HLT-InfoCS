import cut from '../../data/vivienda-municipal.json' with { type: 'json' };
import { municipalities, municipalityByCode } from './municipalities';

const rent = {
  source: 'serpavi', publisher: 'MIVAU · SERPAVI',
  method: 'https://cdn.mivau.gob.es/portal-web-mivau/vivienda/serpavi/2026-03-18_Metodologia_SERPAVI.pdf',
  interval: 12, digits: 2,
} as const;
export const housingIndicators = {
  'alquiler-mensual': {
    ...rent, label: 'Alquiler mensual declarado', unit: '€/mes',
    methodology: 'Mediana del alquiler mensual declarado en el IRPF para vivienda habitual de tipo colectivo. La cobertura depende de la muestra municipal y del umbral de publicación. Son rentas declaradas de contratos, distintas de las rentas anunciadas.',
  },
  'alquiler-m2': {
    ...rent, label: 'Alquiler declarado por m²', unit: '€/m² al mes',
    methodology: 'Mediana de la renta mensual por metro cuadrado en vivienda habitual de tipo colectivo, a partir de declaraciones de IRPF. Se utiliza el indicador publicado por el Ministerio.',
  },
  'compraventas': {
    label: 'Compraventas de viviendas', unit: 'operaciones', interval: 3, digits: 0,
    source: 'transacciones', publisher: 'MIVAU · Transacciones inmobiliarias',
    method: 'https://boletinestadistico.transportes.gob.es/2?orden=34000000',
    methodology: 'Número de transacciones de vivienda formalizadas ante notario en el municipio durante el trimestre. Los periodos provisionales conservan su marca y quedan fuera de las variaciones calculadas por InfoCs.',
  },
  'precio-compraventa': {
    label: 'Precio medio de compraventa', unit: '€ por vivienda', interval: 12, digits: 0,
    source: 'precios', publisher: 'INE · Indicadores Urbanos',
    method: 'https://www.ine.es/jaxiT3/Tabla.htm?t=69330',
    methodology: 'Precio medio anual de transacciones notariales de vivienda libre incluidas en Indicadores Urbanos. El dato procede de operaciones registradas en escrituras y tiene cobertura municipal limitada. Los valores de tasación y los precios de oferta miden conceptos distintos.',
  },
  'viviendas-turisticas': {
    label: 'Viviendas turísticas en plataformas', unit: 'viviendas', interval: 6, digits: 0,
    source: 'turismo', publisher: 'INE · Estadística experimental',
    method: 'https://www.ine.es/experimental/viv_turistica/experimental_viv_turistica.htm',
    methodology: 'Estimación del INE a partir de las principales plataformas de alojamiento turístico tras deduplicar anuncios. El registro administrativo de licencias mide otra realidad. El INE pasó de febrero y agosto a mayo y noviembre, por lo que las comparaciones interanuales usan el mismo mes.',
  },
  'parque-residencial': {
    label: 'Parque residencial censado', unit: 'viviendas', interval: 12, digits: 0,
    source: 'censo', publisher: 'INE · Censo de Población y Viviendas 2021',
    method: 'https://www.ine.es/jaxi/Tabla.htm?tpx=59525&L=0',
    methodology: 'Total de viviendas familiares convencionales censadas en 2021, incluidas las principales y las no principales. Es una fotografía censal de ese año.',
  },
} as const;

export type HousingIndicator = keyof typeof housingIndicators;
export const housingIds = Object.keys(housingIndicators) as HousingIndicator[];

type Cell = number | string | null;
type Series = { periodos: readonly string[]; municipios: Readonly<Record<string, readonly Cell[] | undefined>> };
const series: Readonly<Record<HousingIndicator, Series>> = cut.series;
const provisional: ReadonlySet<string> = new Set(cut.compraventas_provisionales);
const labels = {
  directo: 'Dato oficial',
  provisional: 'Dato provisional',
  estimacion: 'Estimación oficial',
  sin_dato: 'Sin dato publicado',
  sin_fila: 'Sin dato municipal',
  suprimido: 'Suprimido en origen',
} as const;
const suppression = /^(?:<\s*\d+|[Sc])$/;

if (cut.version !== 1 || Object.values(cut.fuentes).some(source =>
  !source.url.startsWith('https://') || !/^[a-f0-9]{64}$/.test(source.sha256))) {
  throw new Error('El corte de vivienda tiene una procedencia incompatible.');
}
for (const id of housingIds) {
  const { periodos, municipios } = series[id];
  if (!periodos.length || periodos.some((period, i) => !/^\d{4}(?:-(?:T[1-4]|0[1-9]|1[0-2]))?$/.test(period) ||
    (i > 0 && period <= periodos[i - 1])) || Object.entries(municipios).some(([code, values]) =>
    !municipalityByCode.has(code) || values?.length !== periodos.length || values.some(value =>
      typeof value === 'number' && (!Number.isFinite(value) || value < 0)))) {
    throw new Error('La serie municipal de vivienda es incompatible: ' + id);
  }
}

export function housingRows(code: string, id: HousingIndicator) {
  const spec = housingIndicators[id];
  const source = cut.fuentes[spec.source];
  const data = series[id];
  return data.periodos.map((period, index) => {
    const input = data.municipios[code]?.[index];
    const value = typeof input === 'number' ? input : null;
    const state = value !== null
      ? id === 'viviendas-turisticas' ? 'estimacion' : id === 'compraventas' && provisional.has(period) ? 'provisional' : 'directo'
      : input === undefined || input === 'sin_fila' ? 'sin_fila'
        : typeof input === 'string' && suppression.test(input) ? 'suprimido' : 'sin_dato';
    return {
      indicador: id, periodo: period, valor: value, unidad: spec.unit, estado: state,
      estado_texto: labels[state], marca_origen: typeof input === 'string' && input !== 'sin_fila' ? input : null,
      organismo: spec.publisher, fuente: source.url, sha256_fuente: source.sha256, metodologia: spec.method,
    };
  });
}

export const housingCoverage = housingIds.map(id => {
  const data = series[id];
  return { id, last: data.periodos.at(-1)!, count: municipalities.filter(({ code }) =>
    typeof data.municipios[code]?.at(-1) === 'number').length };
});

export function housingExport(code: string, municipality: string) {
  return {
    municipio: municipality, ine: code, consulta: cut.consultado,
    observaciones: housingIds.flatMap(id => housingRows(code, id)),
  };
}

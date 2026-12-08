import cut from '../../data/actividad-empleo-municipal.json' with { type: 'json' };
import { municipalities, municipalityByCode } from './municipalities';

const publishers = {
  dirce: { label: 'INE · DIRCE', method: 'https://www.ine.es/daco/daco42/dirce/metodologia_municipios_dirce.pdf' },
  tgss: { label: 'TGSS · Afiliación municipal', method: 'https://www.seg-social.es/wps/portal/wss/internet/EstadisticasPresupuestosEstudios/Estadisticas/est8/est10/est305/c43ad8ea-fe79-4329-ac8e-e5758f3c4d7a/6609c55f-65e4-4e64-b1ab-8917fce27a84/141281' },
  sepe: { label: 'SEPE · Estadísticas por municipios', method: 'https://www.sepe.es/HomeSepe/que-es-el-sepe/estadisticas/datos-estadisticos/municipios' },
  ive: { label: 'IVE · Afiliación por residencia', method: 'https://pegv.gva.es/auto/produccion/web/ETASS/NotasMetodologicas/meto_0316_1_cas.pdf' },
} as const;
type Source = keyof typeof publishers;
type Indicator = { id: string; label: string; unit: string; source: Source };
export const employmentHeadlines = [
  { id: 'afiliacion-tgss', label: 'Afiliación registrada por la TGSS', unit: 'afiliaciones', source: 'tgss', interval: 1,
    methodology: 'Total publicado en el fichero municipal de la TGSS al cierre del mes. Es una adscripción administrativa, distinta del recuento por residencia, y puede diferir del municipio donde se trabaja físicamente. En algunos municipios la TGSS solo publica un mínimo.' },
  { id: 'autonomos', label: 'Afiliación de autónomos (RETA)', unit: 'afiliaciones al RETA', source: 'tgss', interval: 1,
    methodology: 'Afiliaciones al Régimen Especial de Trabajadores Autónomos publicadas por la TGSS al cierre del mes, con su adscripción municipal. Es un régimen de afiliación, distinto de un recuento de empresas.' },
  { id: 'afiliados-residencia', label: 'Personas afiliadas por residencia', unit: 'personas afiliadas', source: 'ive', interval: 3,
    methodology: 'Personas afiliadas asignadas por municipio de residencia según la explotación trimestral del IVE. El lugar de residencia puede diferir del municipio de cotización y del lugar físico de trabajo.' },
  { id: 'contratos', label: 'Contratos registrados', unit: 'contratos', source: 'sepe', interval: 1,
    methodology: 'Recuento mensual de contratos registrados por el SEPE en el municipio. Una persona puede firmar más de un contrato. Las celdas vacías conservan el estado de dato no publicado.' },
  { id: 'empresas', label: 'Empresas activas con sede en el municipio', unit: 'empresas', source: 'dirce', interval: 12,
    methodology: 'Empresas activas a 1 de enero contabilizadas por el INE en el municipio de su sede. Una empresa puede tener varios establecimientos. El cambio de definición aplicado en la edición de 2023 interrumpe la comparabilidad con 2022.' },
] as const satisfies readonly (Indicator & { interval: number; methodology: string })[];

const sectors = [
  ['agricultura', 'Agricultura'], ['industria', 'Industria'],
  ['construccion', 'Construcción'], ['servicios', 'Servicios'],
] as const;
function indicators(source: Source, unit: string, entries: readonly (readonly [string, string])[]): Indicator[] {
  return entries.map(([id, label]) => ({ id, label, unit, source }));
}

export const employmentBreakdowns = [
  { id: 'empresas-sector', label: 'Empresas por actividad principal', note: 'El INE publica el detalle según el tamaño del municipio. La categoría de otros servicios corresponde al agregado «Total servicios» de la tabla y excluye comercio, transporte y hostelería.',
    indicators: indicators('dirce', 'empresas', [
      ['empresa-industria', 'Industria'], ['empresa-construccion', 'Construcción'],
      ['empresa-comercio', 'Comercio, transporte y hostelería'], ['empresa-servicios', 'Otros servicios'],
    ]) },
  { id: 'residencia-sector', label: 'Personas afiliadas por sector, según residencia', note: 'El IVE clasifica por sector de actividad. «Varias secciones» conserva el grupo de la fuente para personas con actividad en más de una sección. Las filas sin valor permanecen sin dato.',
    indicators: indicators('ive', 'personas afiliadas', [
      ...sectors.map(([id, label]) => ['residentes-' + id, label] as const),
      ['residentes-varias-secciones', 'Varias secciones de actividad'],
    ]) },
  { id: 'contratos-sector', label: 'Contratos registrados por sector', note: 'Desglose del SEPE por sector de actividad económica. Los valores corresponden a contratos registrados durante el mes.',
    indicators: indicators('sepe', 'contratos', sectors.map(([id, label]) => ['contratos-' + id, label] as const)) },
  { id: 'paro-edad', label: 'Paro registrado por sexo y edad', note: 'Personas inscritas en paro registrado. Se conserva cada grupo publicado por el SEPE y el total oficial del mismo archivo. Las supresiones y los huecos pueden impedir que las cifras visibles sumen el total.',
    indicators: indicators('sepe', 'personas', [
      ['paro-hombres-menores25', 'Hombres · Menores de 25 años'], ['paro-hombres-25a44', 'Hombres · De 25 a 44 años'],
      ['paro-hombres-45omas', 'Hombres · 45 años o más'], ['paro-mujeres-menores25', 'Mujeres · Menores de 25 años'],
      ['paro-mujeres-25a44', 'Mujeres · De 25 a 44 años'], ['paro-mujeres-45omas', 'Mujeres · 45 años o más'],
    ]) },
] as const;
const unemploymentTotal: Indicator = { id: 'paro-total-fuente', label: 'Total de paro en la tabla del SEPE', unit: 'personas', source: 'sepe' };
const allIndicators: readonly Indicator[] = [...employmentHeadlines, ...employmentBreakdowns.flatMap(group => group.indicators), unemploymentTotal];

type Cell = number | string | null;
type Series = { periodos: readonly string[]; municipios: Readonly<Record<string, readonly Cell[] | undefined>> };
type Capture = { url: string; sha256: string };
const series: Readonly<Record<string, Series | undefined>> = cut.series;
const captures: Readonly<Record<Source, Readonly<Record<string, Capture | undefined>>>> = cut.fuentes;
const states = {
  directo: 'Dato oficial',
  suprimido: 'Suprimido en origen',
  cota: 'Mínimo publicado',
  sin_dato: 'Sin dato publicado',
} as const;

if (cut.version !== 1) throw new Error('Versión inesperada del corte de actividad y empleo.');
for (const spec of allIndicators) {
  const values = series[spec.id];
  if (!values?.periodos.length || values.periodos.some((period, i) =>
    !/^\d{4}(?:-(?:T[1-4]|0[1-9]|1[0-2]))?$/.test(period) || (i > 0 && period <= values.periodos[i - 1])) ||
    Object.entries(values.municipios).some(([code, rows]) => !municipalityByCode.has(code) ||
      rows?.length !== values.periodos.length || rows.some(row => typeof row === 'number' && (!Number.isSafeInteger(row) || row < 0)))) {
    throw new Error('Serie municipal incompatible: ' + spec.id);
  }
  for (const period of values.periodos) {
    const source = captures[spec.source][period] ?? captures[spec.source].base;
    if (!source?.url.startsWith('https://') || !/^[a-f0-9]{64}$/.test(source.sha256)) {
      throw new Error('Procedencia no acreditada: ' + spec.id + ' ' + period);
    }
  }
}

export function employmentRows(code: string, spec: Indicator) {
  const data = series[spec.id]!;
  return data.periodos.map((period, index) => {
    const original = data.municipios[code]?.[index];
    const value = typeof original === 'number' ? original : null;
    const marker = typeof original === 'string' ? original : null;
    const state = value !== null ? 'directo' : marker?.startsWith('<') ? 'suprimido'
      : marker && /^(?:>=|≥)/.test(marker) ? 'cota' : 'sin_dato';
    const capture = captures[spec.source][period] ?? captures[spec.source].base!;
    return {
      indicador: spec.id, denominacion: spec.label, periodo: period, valor: value, unidad: spec.unit,
      estado: state, estado_texto: states[state], marca_origen: marker,
      organismo: publishers[spec.source].label, metodologia: publishers[spec.source].method,
      fuente: capture.url, sha256_fuente: capture.sha256,
    };
  });
}
export type EmploymentRow = ReturnType<typeof employmentRows>[number];

export function employmentGroups(code: string) {
  return employmentBreakdowns.map(({ id, label, note, indicators }) => {
    const last = indicators.flatMap(item => series[item.id]!.periodos).sort().at(-1)!;
    const rows = indicators.flatMap(spec => employmentRows(code, spec).filter(row => row.periodo === last));
    const total = id === 'paro-edad' ? employmentRows(code, unemploymentTotal).find(row => row.periodo === last) : undefined;
    return { id, label, note, last, rows, total };
  });
}

export const employmentCoverage = employmentHeadlines.map(spec => ({
  id: spec.id, label: spec.label, last: series[spec.id]!.periodos.at(-1)!,
  count: municipalities.filter(({ code }) => typeof series[spec.id]!.municipios[code]?.at(-1) === 'number').length,
}));

export function employmentExport(code: string, municipality: string) {
  return {
    municipio: municipality, ine: code, consulta: cut.consultado,
    observaciones: allIndicators.flatMap(spec => employmentRows(code, spec)),
  };
}

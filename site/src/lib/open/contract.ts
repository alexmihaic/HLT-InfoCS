/**
 * OPEN-01 · API estática v1. Proyecciones de solo lectura de DATA-01 (el motor y el catálogo siguen siendo la autoridad
 * semántica) y de CHANGE-01. No contiene datos propios ni reglas estadísticas: ordena, nombra y documenta lo ya publicado.
 * La versión del contrato (`contract.version`) es independiente de la edición estadística (`edition`).
 */
import type { Availability, IndicatorDef, Observation, Provenance } from '../catalog/types.ts';
import { availabilityLabels } from '../catalog/types.ts';
import { catalogFamilies, catalogIndicators, statistics } from '../catalog/index.ts';
import { municipalities, municipalityReference, municipalityReferenceDate } from '../data/municipalities.ts';
import { financeSource } from '../data/municipalFinance.ts';
import { hasLiquidation } from '../data/municipalLiquidation.ts';
import { hasFunctionalSpending } from '../data/municipalFunctionalSpending.ts';
import { statisticalEditions, statisticalGroups } from '../statisticalChanges/history.ts';
import { changeLabels } from '../statisticalChanges/model.ts';

export const CONTRACT = { name: 'infocs-statistical-api', version: '1.0.0', base: '/api/v1' } as const;
export const rowColumns = ['period', 'value', 'availability', 'bound_op', 'bound_n', 'raw', 'capture', 'line'] as const;
export const csvColumns = ['ine', 'indicador', 'periodo', 'valor', 'unidad', 'disponibilidad', 'cota_operador', 'cota_valor', 'marca_origen', 'captura', 'linea'] as const;
export const developersPage = '/fuentes/desarrolladores/';

// ---- Reutilización ----------------------------------------------------------------------------------------------
export type ReuseStatus = 'documentada' | 'no_acreditada';
export interface Reuse {
  organization: string;
  status: ReuseStatus;
  /** Evidencia oficial del conjunto o de sus condiciones; una referencia general no basta para habilitarlo. */
  conditions: { label: string; url: string }[];
  license: string | null;
  basis: string;
}
export const reuseRegistry: readonly (Reuse & { match: string })[] = [
  { match: 'INE ·', organization: 'Instituto Nacional de Estadística', status: 'documentada', license: 'CC BY 4.0',
    conditions: [{ label: 'Reutilización de información estadística del INE', url: 'https://www.ine.es/dyngs/AYU/index.htm?cid=125' }],
    basis: 'El aviso autoriza la copia, distribución y obras derivadas de estadísticas cuyo origen es el INE, salvo excepción. Elaboración propia con datos extraídos del sitio web del INE: www.ine.es.' },
  { match: 'SEPE · Paro por municipio', organization: 'Servicio Público de Empleo Estatal · Paro por municipio', status: 'documentada', license: 'CC BY 4.0',
    conditions: [{ label: 'Condiciones de uso de las distribuciones de paro municipal', url: 'https://datos.gob.es/es/catalogo/ea0041513-paro-registrado-por-municipio' }],
    basis: 'El catálogo identifica CC BY 4.0 en las distribuciones de paro registrado. Origen de los datos: SEPE.' },
  { match: 'SEPE · Estadísticas por municipios', organization: 'Servicio Público de Empleo Estatal · Estadísticas por municipios', status: 'documentada', license: null,
    conditions: [{ label: 'Reutilización de publicaciones informativas del SEPE', url: 'https://www.sepe.es/HomeSepe/mas-informacion-contacto/aviso-legal' },
      { label: 'Publicación estadística municipal', url: 'https://www.sepe.es/HomeSepe/que-es-el-sepe/estadisticas/datos-estadisticos/municipios' }],
    basis: 'El aviso autoriza expresamente la reproducción y distribución de las publicaciones informativas del portal, salvo indicación contraria. Se aplica a los boletines estadísticos municipales de paro y contratos que publica allí el SEPE, no se les atribuye CC BY. Origen de los datos: SEPE.' },
  { match: 'TGSS ·', organization: 'Tesorería General de la Seguridad Social', status: 'no_acreditada', license: null,
    conditions: [{ label: 'Reutilización de la Seguridad Social', url: 'https://www.seg-social.es/wps/portal/wss/internet/InformacionUtil/596' }],
    basis: 'Las condiciones generales se aplican a los documentos sometidos a ellas; no se ha acreditado que cubran los ficheros municipales de afiliación y autónomos utilizados.' },
  { match: 'IVE ·', organization: 'Institut Valencià d’Estadística (Generalitat Valenciana)', status: 'documentada', license: 'CC BY',
    conditions: [{ label: 'Licencia de la afiliación por residencia, sector y sexo', url: 'https://datos.gob.es/es/catalogo/a10002983-estadistica-de-trabajadores-afiliados-a-la-seguridad-social-personas-afiliadas-a-la-seguridad-social-por-lugar-de-residencia-segun-sector-de-actividad-y-sexo' }],
    basis: 'El catálogo identifica CC BY en el conjunto de afiliación por residencia utilizado; no indica versión. Fuente: Generalitat Valenciana, Institut Valencià d’Estadística.' },
  { match: 'Ministerio de Hacienda · CONPREL', organization: 'Ministerio de Hacienda · CONPREL', status: 'no_acreditada', license: null,
    conditions: [{ label: 'Condiciones generales de Hacienda', url: financeSource.reuse }],
    basis: 'El portal CONPREL facilita la descarga, pero no se ha acreditado el enlace entre las condiciones generales y los ficheros de liquidaciones de CONPREL. Incluye el gasto funcional y los cálculos derivados.' },
  { match: 'Ministerio de Hacienda', organization: 'Ministerio de Hacienda · Deuda viva', status: 'documentada', license: null,
    conditions: [{ label: 'Condiciones de uso declaradas para la deuda viva (PDF y XLSX)', url: 'https://datos.gob.es/es/catalogo/e05250001-deuda-viva-de-las-entidades-locales' },
      { label: 'Autorización de reutilización de Hacienda', url: financeSource.reuse }],
    basis: 'La ficha de deuda viva enlaza el aviso como condiciones de uso de las distribuciones PDF y XLSX. El aviso permite difusión, extracción, adaptación y redistribución. Origen de los datos: Ministerio de Hacienda.' },
  { match: 'MIVAU ·', organization: 'Ministerio de Vivienda y Agenda Urbana', status: 'no_acreditada', license: null, conditions: [],
    basis: 'No se han acreditado condiciones de reutilización para las distribuciones SERPAVI y de transacciones utilizadas.' },
];
export function reuseFor(def: Pick<IndicatorDef, 'organization'>) {
  const entry = reuseRegistry.find(item => def.organization === item.match || (item.match.endsWith('·') && def.organization.startsWith(item.match)));
  if (!entry) throw new Error('OPEN-01: falta evaluar la reutilización de ' + def.organization);
  return entry;
}
/** Una fuente sin condiciones acreditadas no amplía su exposición con la API: se describe, pero no se redistribuyen sus observaciones. */
export const isWithheld = (def: Pick<IndicatorDef, 'organization'>) => reuseFor(def).status === 'no_acreditada';
const publicReuse = ({ match: _match, ...entry }: Reuse & { match: string }) => entry;

export const ownTransformations = {
  status: 'sin_licencia_definida',
  statement: 'La licencia del código y de las transformaciones propias de InfoCS (normalización, estados de disponibilidad, cálculos por habitante, historial de cambios) no está definida todavía. Esta API no concede ninguna licencia adicional ni la sustituye por una genérica.',
};

// ---- Ficheros ---------------------------------------------------------------------------------------------------
export const paths = {
  index: CONTRACT.base + '/index.json',
  municipalities: CONTRACT.base + '/municipalities.json',
  municipality: (ine: string) => `${CONTRACT.base}/municipalities/${ine}.json`,
  indicators: CONTRACT.base + '/indicators.json',
  indicator: (id: string) => `${CONTRACT.base}/indicators/${id}.json`,
  observations: (id: string, format: 'json' | 'csv') => `${CONTRACT.base}/indicators/${id}/observations.${format}`,
  sources: CONTRACT.base + '/sources.json',
  changes: CONTRACT.base + '/changes/index.json',
  changeGroup: (id: string) => `${CONTRACT.base}/changes/groups/${id}.json`,
};

const defs = new Map(catalogIndicators.map(def => [def.id, def]));
const envelope = () => ({ contract: { name: CONTRACT.name, version: CONTRACT.version } });

// ---- Observaciones ------------------------------------------------------------------------------------------------
export interface Capture {
  url: string | null; documentation: string | null; sha256: string | null; consulted_at: string | null; consulted_scope: string | null;
  preserved_at: string | null; published_at: string | null; edition: string;
}
export type Row = [period: string, value: number | null, availability: Availability, boundOp: '<' | '>=' | null, boundN: number | null,
  raw: string | null, capture: number, line: number | null];

const captureOf = (p: Provenance): Capture => ({
  url: p.url, documentation: p.documentation, sha256: p.sha256, consulted_at: p.consultedAt, consulted_scope: p.consultedScope ?? null,
  preserved_at: p.preservedAt ?? null, published_at: p.publishedAt, edition: p.edition,
});

export class CaptureTable {
  readonly list: Capture[] = [];
  private readonly index = new Map<string, number>();
  add(p: Provenance): number {
    const capture = captureOf(p);
    const key = JSON.stringify(capture);
    let i = this.index.get(key);
    if (i === undefined) { i = this.list.length; this.index.set(key, i); this.list.push(capture); }
    return i;
  }
}

/** Observaciones publicadas de un indicador para un municipio, tal como las devuelve el motor de DATA-01. */
export function observationsOf(id: string, code: string): Observation[] {
  const def = defs.get(id)!;
  const series = statistics.series(id, code, { includeUnpublished: true });
  return series.ok ? series.data.observations.filter(o => def.periods.includes(o.period)) : [];
}
export const rowOf = (o: Observation, captures: CaptureTable): Row =>
  [o.period, o.value, o.availability, o.bound?.op ?? null, o.bound?.n ?? null, o.raw, captures.add(o.provenance), o.provenance.line];

const legend = { availability: availabilityLabels, row_columns: rowColumns };
const accessOf = (def: IndicatorDef) => isWithheld(def)
  ? { status: 'withheld' as const, reason: reuseFor(def).basis }
  : { status: 'open' as const, reason: null };

export function observationsByIndicator(id: string) {
  const def = defs.get(id)!;
  const captures = new CaptureTable();
  const towns: Record<string, Row[]> = {};
  for (const { code } of municipalities) towns[code] = observationsOf(id, code).map(o => rowOf(o, captures));
  return { ...envelope(), indicator: id, name: def.name, unit: def.unit, periods: def.periods, ...legend, captures: captures.list, towns };
}

const csvCell = (value: unknown) => {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
};
/** CSV en formato largo. `captura` es el índice en `captures` del JSON del mismo indicador (misma construcción y orden). */
export function observationsCsv(id: string) {
  const def = defs.get(id)!;
  const captures = new CaptureTable();
  const lines = [csvColumns.join(',')];
  for (const { code } of municipalities) {
    for (const o of observationsOf(id, code)) {
      lines.push([code, id, o.period, o.value, def.unit, o.availability, o.bound?.op, o.bound?.n, o.raw, captures.add(o.provenance), o.provenance.line]
        .map(csvCell).join(','));
    }
  }
  return lines.join('\n') + '\n';
}

// ---- Catálogos -------------------------------------------------------------------------------------------------
export const openIndicators = catalogIndicators;
export const openIndicatorIds = catalogIndicators.filter(def => !isWithheld(def)).map(def => def.id);
// Una distribución histórica del portal puede combinar fuentes: no se enlaza si contiene algún indicador retenido.
const withheldPaths = new Set(catalogIndicators.filter(isWithheld).flatMap(def => def.distributions.map(d => d.path)));

function indicatorEntry(def: IndicatorDef) {
  const access = accessOf(def);
  return {
    ...def,
    sourceUrl: access.status === 'withheld' ? null : def.sourceUrl,
    distributions: access.status === 'withheld' ? [] : def.distributions.filter(d => !withheldPaths.has(d.path)),
    reuse: publicReuse(reuseFor(def)),
    access,
    links: {
      self: paths.indicator(def.id),
      observations_json: access.status === 'open' ? paths.observations(def.id, 'json') : null,
      observations_csv: access.status === 'open' ? paths.observations(def.id, 'csv') : null,
    },
  };
}
export const indicatorResource = (id: string) => ({ ...envelope(), ...indicatorEntry(defs.get(id)!) });
export const indicatorsResource = () => ({ ...envelope(), count: catalogIndicators.length, availability: availabilityLabels, indicators: catalogIndicators.map(indicatorEntry) });
export const municipalitiesResource = () => ({
  ...envelope(), count: municipalities.length, reference: municipalityReference, reference_date: municipalityReferenceDate,
  municipalities: municipalities.map(({ code, name, variants }) => ({ ine: code, name, variants, links: { observations: paths.municipality(code) } })),
});

// ---- Municipio -------------------------------------------------------------------------------------------------
const municipalDownloads = [
  { id: 'series', label: 'Series del observatorio (población, renta y paro)', path: '/municipios/{ine}/observatorio/series.' },
  { id: 'actividad-empleo', label: 'Actividad y empleo', path: '/municipios/{ine}/observatorio/actividad-empleo/series.' },
  { id: 'dinero-publico', label: 'Deuda viva', path: '/municipios/{ine}/observatorio/dinero-publico/series.' },
  { id: 'liquidacion', label: 'Liquidación del presupuesto (CONPREL)', path: '/municipios/{ine}/observatorio/dinero-publico/liquidacion.', when: hasLiquidation },
  { id: 'gasto-funcional', label: 'Gasto por finalidad (CONPREL)', path: '/municipios/{ine}/observatorio/dinero-publico/gasto-funcional.', when: hasFunctionalSpending },
] as const;

export function municipalityResource(code: string) {
  const town = municipalities.find(item => item.code === code)!;
  const captures = new CaptureTable();
  const series: Record<string, Row[]> = {};
  const withheld: string[] = [];
  for (const def of catalogIndicators) {
    if (isWithheld(def)) { withheld.push(def.id); continue; }
    series[def.id] = observationsOf(def.id, code).map(o => rowOf(o, captures));
  }
  return {
    ...envelope(), municipality: { ine: town.code, name: town.name, variants: town.variants }, ...legend,
    row_columns_note: 'Cada fila de `series` describe una observación; `capture` es un índice en `captures`.',
    captures: captures.list, series, withheld_indicators: withheld,
    // Solo se enlazan las descargas que el portal genera para este municipio (las condicionales dependen de la cobertura de la fuente).
    downloads: municipalDownloads.filter(item => !withheldPaths.has(item.path) && (!('when' in item) || item.when(code))).map(item => ({
      id: item.id, label: item.label, json: item.path.replace('{ine}', code) + 'json', csv: item.path.replace('{ine}', code) + 'csv',
    })),
  };
}

// ---- Procedencia y reutilización ------------------------------------------------------------------------------------
// El catálogo mezcla capturas de varios organismos en una familia. Solo se exponen las
// que corresponden a observaciones redistribuibles, sin inferir permisos a partir de un dominio.
const captureKey = (p: Pick<Provenance, 'url' | 'sha256' | 'documentation'>) => JSON.stringify([p.url, p.sha256, p.documentation]);
const publicCaptures = new Set(openIndicatorIds.flatMap(id => municipalities.flatMap(({ code }) =>
  observationsOf(id, code).map(o => captureKey(o.provenance)))));

export const sourcesResource = () => ({
  ...envelope(),
  families: catalogFamilies.map(family => {
    const members = catalogIndicators.filter(def => def.edition.family === family.id);
    return { id: family.id, label: family.label, edition: family.edition, consulted_at: family.consultedAt, preserved_at: family.preservedAt ?? null,
      indicators: members.map(def => def.id), organizations: [...new Set(members.map(def => def.organization))],
      reuse: [...new Map(members.map(def => [reuseFor(def).match, publicReuse(reuseFor(def))])).values()],
      captures: family.captures.filter(c => publicCaptures.has(captureKey(c))) };
  }),
  withheld_indicators: catalogIndicators.filter(isWithheld).map(def => ({ id: def.id, organization: def.organization, reason: accessOf(def).reason })),
  own_transformations: ownTransformations,
  note: 'El acceso público no equivale a una licencia abierta. Las condiciones corresponden a los datos de cada fuente y no conceden una licencia sobre InfoCS. Consulte el texto oficial y cite el origen. Una fecha de consulta no equivale a una fecha de actualización, publicación oficial ni compilación.',
});

// ---- Historial de cambios ---------------------------------------------------------------------------------------
// No degradar silenciosamente el historial acreditado; si cambian sus fuentes hay que revisar la publicación.
export const changeGroups = statisticalGroups;
for (const group of changeGroups) {
  if (isWithheld(group.def)) throw new Error('OPEN-01: grupo histórico pendiente de acreditar: ' + group.id);
}
const groupEvents = (id: string) => changeGroups.find(group => group.id === id)!.entries.map(entry => entry.event);
export function changesResource() {
  const editions = [...statisticalEditions.values()];
  return {
    ...envelope(),
    editions: editions.map(edition => ({ id: edition.id, family: edition.family, incorporated_at: edition.incorporatedAt, evidence: edition.evidence })),
    note: '`incorporated_at` es la fecha en que la edición estuvo disponible en InfoCS (despliegue satisfactorio), no la de publicación oficial del dato. Los eventos conservan la procedencia de cada observación.',
    event_count: statisticalGroups.reduce((sum, group) => sum + group.entries.length, 0),
    group_count: statisticalGroups.length,
    kinds: changeLabels,
    groups: statisticalGroups.map(group => ({
      id: group.id, kind: group.kind, indicator: group.def.id, period: group.period, edition: group.later.id, previous_edition: group.earlier.id,
      incorporated_at: group.later.incorporatedAt, events: group.entries.length,
      links: { events: paths.changeGroup(group.id), detail: `/cambios/estadisticas/${group.id}/` },
    })),
  };
}
export const changeGroupResource = (id: string) => ({ ...envelope(), group: id, events: groupEvents(id) });

// ---- Directorio ---------------------------------------------------------------------------------------------------
export function indexResource() {
  const editions = [...statisticalEditions.values()].sort((a, b) => Date.parse(a.incorporatedAt) - Date.parse(b.incorporatedAt));
  const latest = editions.at(-1) ?? null;
  return {
    ...envelope(),
    contract: {
      name: CONTRACT.name, version: CONTRACT.version, base: CONTRACT.base,
      stability: 'Las rutas, los nombres de campo y su significado de la versión 1 no cambian. Se pueden añadir campos y recursos sin cambiar la versión; un cambio incompatible se publicaría en /api/v2/.',
      documentation: developersPage,
    },
    edition: {
      statistical: catalogFamilies.map(family => ({ family: family.id, label: family.edition, consulted_at: family.consultedAt, preserved_at: family.preservedAt ?? null })),
      latest_incorporation: latest && { edition: latest.id, incorporated_at: latest.incorporatedAt, evidence: latest.evidence },
      note: 'La edición estadística y la versión del contrato son independientes. La fecha de compilación no se publica como dato: no es fecha de adquisición ni de publicación oficial.',
    },
    counts: {
      municipalities: municipalities.length, indicators: catalogIndicators.length, indicators_open: openIndicatorIds.length,
      indicators_withheld: catalogIndicators.length - openIndicatorIds.length,
      change_events: statisticalGroups.reduce((sum, group) => sum + group.entries.length, 0), change_groups: statisticalGroups.length,
    },
    resources: [
      { id: 'municipalities', href: paths.municipalities, type: 'application/json', description: 'Los 135 municipios (código INE, nombre y variantes).' },
      { id: 'indicators', href: paths.indicators, type: 'application/json', description: 'Catálogo de indicadores de DATA-01 con unidades, periodos, cobertura, rupturas, fórmulas y acceso.' },
      { id: 'sources', href: paths.sources, type: 'application/json', description: 'Procedencia por familia, capturas originales con huella SHA-256 y condiciones de reutilización citadas.' },
      { id: 'changes', href: paths.changes, type: 'application/json', description: 'Novedades entre ediciones estadísticas publicadas, agrupadas.' },
    ],
    templates: {
      indicator: { href: CONTRACT.base + '/indicators/{indicator}.json', parameters: { indicator: 'Identificador de DATA-01, p. ej. poblacion' } },
      observations_by_indicator: { href: CONTRACT.base + '/indicators/{indicator}/observations.{format}', parameters: { indicator: 'Identificador de DATA-01', format: 'json | csv' }, note: 'No existe para los indicadores con acceso «withheld».' },
      observations_by_municipality: { href: CONTRACT.base + '/municipalities/{ine}.json', parameters: { ine: 'Código INE de cinco cifras, p. ej. 12040' } },
      change_group: { href: CONTRACT.base + '/changes/groups/{group}.json', parameters: { group: 'Identificador de grupo de changes/index.json' } },
    },
    reuse: { sources: paths.sources, own_transformations: ownTransformations, documentation: developersPage },
    limitations: [
      'Alojamiento estático: se sirven ficheros JSON y CSV; no hay consultas dinámicas en el servidor. Los filtros se resuelven en el cliente.',
      'No se promete disponibilidad ni cabeceras HTTP concretas.',
    ],
  };
}

export interface ApiResource { path: string; type: string; body: () => string }
/** Todos los recursos de la API v1, con su ruta relativa a `/api/v1/`. */
export function apiResources(): ApiResource[] {
  const json = (value: unknown) => JSON.stringify(value) + '\n';
  const list: ApiResource[] = [
    { path: 'index.json', type: 'application/json', body: () => json(indexResource()) },
    { path: 'municipalities.json', type: 'application/json', body: () => json(municipalitiesResource()) },
    { path: 'indicators.json', type: 'application/json', body: () => json(indicatorsResource()) },
    { path: 'sources.json', type: 'application/json', body: () => json(sourcesResource()) },
    { path: 'changes/index.json', type: 'application/json', body: () => json(changesResource()) },
  ];
  for (const { code } of municipalities) list.push({ path: `municipalities/${code}.json`, type: 'application/json', body: () => json(municipalityResource(code)) });
  for (const def of catalogIndicators) {
    list.push({ path: `indicators/${def.id}.json`, type: 'application/json', body: () => json(indicatorResource(def.id)) });
    if (isWithheld(def)) continue;
    list.push({ path: `indicators/${def.id}/observations.json`, type: 'application/json', body: () => json(observationsByIndicator(def.id)) });
    list.push({ path: `indicators/${def.id}/observations.csv`, type: 'text/csv', body: () => observationsCsv(def.id) });
  }
  for (const group of statisticalGroups) list.push({ path: `changes/groups/${group.id}.json`, type: 'application/json', body: () => json(changeGroupResource(group.id)) });
  return list;
}

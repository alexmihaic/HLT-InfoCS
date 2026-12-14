/**
 * Adaptadores de solo lectura sobre los contratos y distribuciones existentes (observatorio M17, actividad y
 * empleo, vivienda, deuda, liquidaciones y gasto funcional). No contienen series propias: normalizan la
 * disponibilidad y la procedencia de lo que esos módulos ya publican.
 */
import { municipalities } from '../data/municipalities';
import { captureAt, indicatorIds, indicators as m17Indicators, municipalExport, snapshot } from '../data/observatorio';
import { employmentExport } from '../data/municipalEmployment';
import { housingExport, housingIds, housingIndicators, housingRows } from '../data/municipalHousing';
import { financeExport, financeSource, municipalDebt } from '../data/municipalFinance';
import { liquidationExport, liquidationMethod, liquidationYears } from '../data/municipalLiquidation';
import { functionalSpending, functionalSpendingExport } from '../data/municipalFunctionalSpending';
import { fromDebt, fromEmployment, fromFunctional, fromHousing, fromLiquidation, fromM17 } from './convert.ts';
import type { CatalogFamily, Distribution, Observation } from './types.ts';

export interface SourceMeta {
  family: string;
  name: string;
  unit: string;
  digits: number;
  organization: string;
  sourceUrl: string;
  note: string | null;
  /** Meses entre periodos consecutivos (1, 3, 6, 12) o null cuando solo hay un periodo. */
  interval: number | null;
  distributions: Distribution[];
  /** Fechas propias del indicador cuando difieren de las de su familia. */
  dates?: { consultedAt: string | null; preservedAt: string | null };
}

const municipal = (path: string, conditional = false): Distribution[] => [{ id: path, label: 'Descarga municipal', path: `/municipios/{ine}/observatorio/${path}.`, formats: ['json', 'csv'], ...(conditional ? { conditional } : {}) }];
const withAtlas = (id: string, base: Distribution[], atlas: ReadonlySet<string>): Distribution[] => atlas.has(id)
  ? [...base, { id: 'atlas', label: 'Atlas y Comparador', path: `/atlas/datos/${id}.json`, formats: ['json'] }] : base;

const group = <T>(items: readonly T[], keyOf: (item: T) => string) => {
  const map = new Map<string, T[]>();
  for (const item of items) (map.get(keyOf(item)) ?? map.set(keyOf(item), []).get(keyOf(item))!).push(item);
  return map;
};

/** Construye todas las familias del catálogo a partir de los módulos existentes. */
export function loadSources(atlasIds: ReadonlySet<string>, intervals: ReadonlyMap<string, number>) {
  const meta = new Map<string, SourceMeta>();
  const families: CatalogFamily[] = [];
  const readers = new Map<string, (code: string) => readonly Observation[]>();
  const sample = municipalities.find(({ code }) => code === '12040')!;

  // ---- Observatorio M17: padrón, renta y paro registrado (CSV) ----
  const m17Edition = `Corte M17 ${snapshot.cut_id.slice(0, 12)} · generación ${snapshot.generation.slice(0, 12)}`;
  families.push({
    id: 'observatorio-m17', label: 'Observatorio estadístico municipal (M17)', edition: m17Edition,
    consultedAt: snapshot.sources.map(capture => capture.checked_at).filter(Boolean).sort().at(-1)?.slice(0, 10) ?? null,
    preservedAt: snapshot.sources.map(capture => capture.file_mtime_utc).filter(Boolean).sort().at(-1)?.slice(0, 10) ?? null,
    captures: snapshot.sources.map(capture => ({ url: capture.url, sha256: capture.sha256, documentation: capture.documentation, periods: [] })),
  });
  for (const id of indicatorIds) {
    const spec = snapshot.series[id];
    const doc = snapshot.municipalities['12040'][id].map(row => captureAt(row[4])?.documentation).filter(Boolean).at(-1) ?? snapshot.territory.url;
    meta.set(id, {
      family: 'observatorio-m17', name: m17Indicators[id].label, unit: m17Indicators[id].unit, digits: 0,
      organization: m17Indicators[id].source, sourceUrl: doc as string, interval: intervals.get(id) ?? 12,
      note: id === 'paro-registrado' ? 'Distribución CSV del SEPE; distinta del total XLS de los desgloses por sexo y edad.' : null,
      distributions: withAtlas(id, municipal('series'), atlasIds),
      dates: (() => {
        const own = snapshot.sources.filter(capture => capture.operation === spec.operation);
        const latest = (values: (string | null)[]) => values.filter(Boolean).sort().at(-1)?.slice(0, 10) ?? null;
        return { consultedAt: latest(own.map(capture => capture.checked_at)), preservedAt: latest(own.map(capture => capture.file_mtime_utc)) };
      })(),
    });
    const m17Cache = new Map<string, ReturnType<typeof municipalExport>>();
    readers.set(id, code => {
      if (!m17Cache.has(code)) m17Cache.set(code, municipalExport(code, ''));
      return fromM17(code, id, m17Cache.get(code) as never, m17Edition, m17Indicators[id].source);
    });
  }

  // ---- Actividad y empleo ----
  const employment = employmentExport(sample.code, sample.name);
  const employmentRows = employment.observaciones;
  const employmentEdition = 'Corte de actividad y empleo consultado el ' + employment.consulta;
  families.push({
    id: 'actividad-empleo', label: 'Actividad y empleo municipal', edition: employmentEdition, consultedAt: employment.consulta,
    captures: [...group(employmentRows, row => row.fuente + '|' + row.sha256_fuente)].map(([, rows]) => ({
      url: rows[0].fuente, sha256: rows[0].sha256_fuente, documentation: rows[0].metodologia, periods: [...new Set(rows.map(r => r.periodo))].sort(),
    })),
  });
  const employmentCache = new Map<string, ReturnType<typeof employmentExport>>();
  const employmentOf = (code: string) => {
    if (!employmentCache.has(code)) employmentCache.set(code, employmentExport(code, ''));
    return employmentCache.get(code)!;
  };
  for (const [id, rows] of group(employmentRows, row => row.indicador)) {
    const first = rows[0];
    const interval = intervals.get(id) ?? (id.startsWith('empresa') ? 12 : id.startsWith('residentes') ? 3 : 1);
    meta.set(id, {
      family: 'actividad-empleo', name: first.denominacion, unit: first.unidad, digits: 0, organization: first.organismo,
      sourceUrl: first.metodologia, note: null, interval,
      distributions: withAtlas(id, municipal('actividad-empleo/series'), atlasIds),
    });
    readers.set(id, code => fromEmployment(code, id, employmentOf(code), employmentEdition));
  }

  // ---- Vivienda ----
  const housing = housingExport(sample.code, sample.name);
  const housingEdition = 'Corte de vivienda consultado el ' + housing.consulta;
  const housingCache = new Map<string, ReturnType<typeof housingExport>>();
  const housingOf = (code: string) => {
    if (!housingCache.has(code)) housingCache.set(code, housingExport(code, ''));
    return housingCache.get(code)!;
  };
  families.push({
    id: 'vivienda', label: 'Vivienda municipal', edition: housingEdition, consultedAt: housing.consulta,
    captures: housingIds.map(id => {
      const first = housingRows(sample.code, id)[0];
      return { url: first.fuente, sha256: first.sha256_fuente, documentation: first.metodologia, periods: [] };
    }),
  });
  for (const id of housingIds) {
    const spec = housingIndicators[id];
    meta.set(id, {
      family: 'vivienda', name: spec.label, unit: spec.unit, digits: spec.digits, organization: spec.publisher, sourceUrl: spec.method,
      note: spec.methodology, interval: id === 'parque-residencial' ? null : spec.interval,
      distributions: withAtlas(id, municipal('vivienda/series'), atlasIds),
    });
    readers.set(id, code => fromHousing(code, id, housingOf(code), housingEdition));
  }

  // ---- Deuda viva y deuda por habitante ----
  const debtEdition = 'Deuda viva de Hacienda consultada el ' + financeSource.checked;
  const debt = municipalDebt(sample.code);
  families.push({
    id: 'deuda-hacienda', label: 'Deuda viva de las entidades locales (Hacienda)', edition: debtEdition, consultedAt: financeSource.checked,
    captures: debt.map(row => ({ url: (row.archivo_hacienda ?? row.informe_hacienda)!, sha256: row.sha256_hacienda, documentation: financeSource.catalogue, periods: [row.ejercicio] })),
  });
  const money = 'dinero-publico/';
  meta.set('deuda-viva', { family: 'deuda-hacienda', name: 'Deuda viva municipal', unit: '€', digits: 2, organization: financeSource.publisher,
    sourceUrl: financeSource.catalogue, note: 'Saldo de deuda viva a 31 de diciembre del ejercicio.', interval: 12,
    distributions: withAtlas('deuda-viva', municipal(money + 'series'), atlasIds) });
  meta.set('deuda-por-habitante', { family: 'deuda-hacienda', name: 'Deuda viva por habitante', unit: '€/habitante', digits: 2, organization: financeSource.publisher,
    sourceUrl: financeSource.catalogue, note: 'Cálculo de InfoCs: saldo a 31 de diciembre dividido por el padrón oficial a 1 de enero del mismo ejercicio.', interval: 12,
    distributions: withAtlas('deuda-por-habitante', municipal(money + 'series'), atlasIds) });
  const debtCache = new Map<string, ReturnType<typeof financeExport>>();
  const debtOf = (code: string) => {
    if (!debtCache.has(code)) debtCache.set(code, financeExport(code, ''));
    return debtCache.get(code)!;
  };
  for (const id of ['deuda-viva', 'deuda-por-habitante']) readers.set(id, code => fromDebt(code, id, debtOf(code) as never, debtEdition));

  // ---- Liquidaciones CONPREL ----
  const liquidation = liquidationExport(sample.code, sample.name)!;
  const liquidationEdition = 'Liquidaciones definitivas CONPREL consultadas el ' + liquidation.consulta;
  families.push({
    id: 'liquidaciones-conprel', label: 'Liquidaciones definitivas de presupuestos (CONPREL)', edition: liquidationEdition, consultedAt: liquidation.consulta,
    captures: liquidation.observaciones.map(row => ({ url: row.fuente_liquidacion, sha256: row.sha256_conprel, documentation: liquidationMethod, periods: [row.ejercicio] })),
  });
  const liquidationCache = new Map<string, ReturnType<typeof liquidationExport>>();
  const liquidationOf = (code: string) => {
    if (!liquidationCache.has(code)) liquidationCache.set(code, liquidationExport(code, ''));
    return liquidationCache.get(code)!;
  };
  const liquidationSpecs = [
    { id: 'ingresos-liquidados', name: 'Ingresos liquidados', unit: '€', derived: false },
    { id: 'gastos-liquidados', name: 'Gastos liquidados', unit: '€', derived: false },
    { id: 'gasto-por-habitante', name: 'Gasto liquidado por habitante', unit: '€/habitante', derived: true },
  ] as const;
  for (const spec of liquidationSpecs) {
    meta.set(spec.id, { family: 'liquidaciones-conprel', name: spec.name, unit: spec.unit, digits: 2, organization: 'Ministerio de Hacienda · CONPREL',
      sourceUrl: liquidationMethod, interval: 12,
      note: 'Liquidación definitiva del presupuesto del ayuntamiento.' + (spec.derived ? ' Cálculo de InfoCs: obligaciones reconocidas netas divididas por el padrón a 1 de enero del ejercicio.' : ''),
      distributions: withAtlas(spec.id, municipal(money + 'liquidacion', true), atlasIds) });
    readers.set(spec.id, code => fromLiquidation(code, spec.id, liquidationOf(code), liquidationEdition, liquidationYears));
  }

  // ---- Gasto funcional por área ----
  const areas = new Map<string, string>();
  let functionalConsulted = '';
  for (const { code } of municipalities) {
    const data = functionalSpendingExport(code, '');
    if (!data) continue;
    functionalConsulted = data.consulta;
    for (const row of data.observaciones) if (row.nivel === 'área' && row.codigo && row.denominacion) areas.set(row.codigo, row.denominacion);
  }
  const functionalEdition = 'Gasto funcional CONPREL consultado el ' + functionalConsulted;
  families.push({
    id: 'gasto-funcional-conprel', label: 'Distribución funcional del gasto (CONPREL)', edition: functionalEdition, consultedAt: functionalConsulted,
    captures: functionalSpending(sample.code, sample.name).map(year => ({ url: year.source, sha256: year.sha256, documentation: liquidationMethod, periods: [year.year] })),
  });
  const functionalCache = new Map<string, ReturnType<typeof functionalSpendingExport>>();
  const functionalOf = (code: string) => {
    if (!functionalCache.has(code)) functionalCache.set(code, functionalSpendingExport(code, ''));
    return functionalCache.get(code)!;
  };
  for (const [code, label] of [...areas].sort(([a], [b]) => a.localeCompare(b))) {
    const id = 'gasto-funcional-' + code;
    const nice = label.charAt(0) + label.slice(1).toLowerCase();
    meta.set(id, { family: 'gasto-funcional-conprel', name: `Gasto liquidado · área ${code}: ${nice}`, unit: '€', digits: 2,
      organization: 'Ministerio de Hacienda · CONPREL', sourceUrl: liquidationMethod, interval: 12,
      note: 'Importe liquidado por área de gasto de la clasificación por programas. Un área ausente del desglose no se interpreta como cero.',
      distributions: municipal(money + 'gasto-funcional', true) });
    readers.set(id, ine => fromFunctional(ine, id, code, functionalOf(ine), functionalEdition, liquidationYears));
  }

  return { meta, families, readers };
}


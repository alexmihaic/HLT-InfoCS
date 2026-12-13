/**
 * Adaptadores de solo lectura sobre los contratos y distribuciones existentes (observatorio M17, actividad y
 * empleo, vivienda, deuda, liquidaciones y gasto funcional). No contienen series propias: normalizan la
 * disponibilidad y la procedencia de lo que esos módulos ya publican.
 */
import { municipalities } from '../data/municipalities';
import { captureAt, indicatorIds, indicators as m17Indicators, snapshot, type Indicator } from '../data/observatorio';
import { employmentExport } from '../data/municipalEmployment';
import { housingExport, housingIds, housingIndicators, housingRows } from '../data/municipalHousing';
import { financeSource, municipalDebt } from '../data/municipalFinance';
import { liquidationExport, liquidationMethod, liquidationYears } from '../data/municipalLiquidation';
import { functionalSpending, functionalSpendingExport, hasFunctionalSpending } from '../data/municipalFunctionalSpending';
import type { Availability, Bound, CatalogFamily, Distribution, Observation, Provenance } from './types.ts';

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

export const parseBound = (marker: string | null): Bound | null => {
  const m = marker && /^\s*(<|>=|≥)\s*(\d+)\s*$/.exec(marker);
  return m ? { op: m[1] === '<' ? '<' : '>=', n: Number(m[2]) } : null;
};
const official = (value: number | null): Availability => value === 0 ? 'cero_oficial' : 'directo';
const nullProvenance = (organization: string, edition: string): Provenance => ({
  organization, url: null, documentation: null, sha256: null, consultedAt: null, publishedAt: null, line: null, edition,
});

const municipal = (path: string): Distribution[] => [{ id: path, label: 'Descarga municipal', path: `/municipios/{ine}/observatorio/${path}.`, formats: ['json', 'csv'] }];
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
    readers.set(id, code => snapshot.municipalities[code][id as Indicator].map(row => {
      const [period, value, state, original, source, line, method] = row;
      const capture = captureAt(source);
      const bound = parseBound(original);
      const availability: Availability = state === 'directo' ? official(value) : state === 'asignado' ? 'asignado'
        : state === 'suprimido' ? 'suprimido' : state === 'ausente_celda' || state === 'sin_fila' ? (state === 'sin_fila' ? 'sin_fila' : 'ausente')
          : state === 'periodo_no_publicado_en_archivo' ? 'fuera_de_archivo' : 'pendiente';
      return {
        indicator: id, municipality: code, period, unit: spec.unit, value: availability === 'suprimido' ? null : value, availability,
        raw: original || null, bound, notes: method ? ['Método ADRH: ' + method] : [],
        provenance: {
          organization: spec.publisher, url: capture?.url ?? null, documentation: capture?.documentation ?? null, sha256: capture?.sha256 ?? null,
          consultedAt: capture?.checked_at ?? null, preservedAt: capture?.file_mtime_utc ?? null, publishedAt: capture?.published_at ?? null,
          line, edition: m17Edition,
        },
      } satisfies Observation;
    }));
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
  const employmentCache = new Map<string, Map<string, typeof employmentRows>>();
  const employmentOf = (code: string) => {
    let hit = employmentCache.get(code);
    if (!hit) employmentCache.set(code, hit = group(employmentExport(code, '').observaciones, row => row.indicador));
    return hit;
  };
  for (const [id, rows] of group(employmentRows, row => row.indicador)) {
    const first = rows[0];
    const interval = intervals.get(id) ?? (id.startsWith('empresa') ? 12 : id.startsWith('residentes') ? 3 : 1);
    meta.set(id, {
      family: 'actividad-empleo', name: first.denominacion, unit: first.unidad, digits: 0, organization: first.organismo,
      sourceUrl: first.metodologia, note: null, interval,
      distributions: withAtlas(id, municipal('actividad-empleo/series'), atlasIds),
    });
    readers.set(id, code => (employmentOf(code).get(id) ?? []).map(row => {
      const availability: Availability = row.estado === 'directo' ? official(row.valor) : row.estado === 'suprimido' ? 'suprimido'
        : row.estado === 'cota' ? 'minimo' : 'ausente';
      return {
        indicator: id, municipality: code, period: row.periodo, unit: row.unidad, value: row.valor, availability,
        raw: row.marca_origen, bound: parseBound(row.marca_origen), notes: [],
        provenance: { organization: row.organismo, url: row.fuente, documentation: row.metodologia, sha256: row.sha256_fuente,
          consultedAt: employment.consulta, publishedAt: null, line: null, edition: employmentEdition },
      } satisfies Observation;
    }));
  }

  // ---- Vivienda ----
  const housing = housingExport(sample.code, sample.name);
  const housingEdition = 'Corte de vivienda consultado el ' + housing.consulta;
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
    readers.set(id, code => housingRows(code, id).map(row => {
      const availability: Availability = row.estado === 'directo' ? official(row.valor) : row.estado === 'provisional' ? 'provisional'
        : row.estado === 'estimacion' ? 'estimacion' : row.estado === 'suprimido' ? 'suprimido'
          : row.estado === 'sin_fila' ? 'sin_fila' : 'ausente';
      return {
        indicator: id, municipality: code, period: row.periodo, unit: row.unidad, value: row.valor, availability,
        raw: row.marca_origen, bound: parseBound(row.marca_origen), notes: [],
        provenance: { organization: row.organismo, url: row.fuente, documentation: row.metodologia, sha256: row.sha256_fuente,
          consultedAt: housing.consulta, publishedAt: null, line: null, edition: housingEdition },
      } satisfies Observation;
    }));
  }

  // ---- Deuda viva y deuda por habitante ----
  const debtEdition = 'Deuda viva de Hacienda consultada el ' + financeSource.checked;
  const debt = municipalDebt(sample.code);
  families.push({
    id: 'deuda-hacienda', label: 'Deuda viva de las entidades locales (Hacienda)', edition: debtEdition, consultedAt: financeSource.checked,
    captures: debt.map(row => ({ url: (row.archivo_hacienda ?? row.informe_hacienda)!, sha256: row.sha256_hacienda, documentation: financeSource.catalogue, periods: [row.ejercicio] })),
  });
  const debtProvenance = (row: ReturnType<typeof municipalDebt>[number]): Provenance => ({
    organization: financeSource.publisher, url: row.archivo_hacienda ?? row.informe_hacienda, documentation: financeSource.catalogue,
    sha256: row.sha256_hacienda, consultedAt: row.consultado_hacienda, publishedAt: null,
    line: row.fila_hoja_hacienda ?? row.linea_en_extraccion, edition: debtEdition,
  });
  const money = 'dinero-publico/';
  meta.set('deuda-viva', { family: 'deuda-hacienda', name: 'Deuda viva municipal', unit: '€', digits: 2, organization: financeSource.publisher,
    sourceUrl: financeSource.catalogue, note: 'Saldo de deuda viva a 31 de diciembre del ejercicio.', interval: 12,
    distributions: withAtlas('deuda-viva', municipal(money + 'series'), atlasIds) });
  meta.set('deuda-por-habitante', { family: 'deuda-hacienda', name: 'Deuda viva por habitante', unit: '€/habitante', digits: 2, organization: financeSource.publisher,
    sourceUrl: financeSource.catalogue, note: 'Cálculo de InfoCs: saldo a 31 de diciembre dividido por el padrón oficial a 1 de enero del mismo ejercicio.', interval: 12,
    distributions: withAtlas('deuda-por-habitante', municipal(money + 'series'), atlasIds) });
  readers.set('deuda-viva', code => municipalDebt(code).map(row => ({
    indicator: 'deuda-viva', municipality: code, period: row.ejercicio, unit: '€', value: row.deuda_eur, availability: 'directo',
    raw: String(row.importe_origen_miles_eur) + ' miles de €', bound: null, notes: [], provenance: debtProvenance(row),
  } satisfies Observation)));
  readers.set('deuda-por-habitante', code => municipalDebt(code).map(row => ({
    indicator: 'deuda-por-habitante', municipality: code, period: row.ejercicio, unit: '€/habitante', value: row.deuda_por_habitante_eur,
    availability: row.deuda_por_habitante_eur === null ? 'ausente' : 'calculado', raw: null, bound: null,
    notes: row.deuda_por_habitante_eur === null ? ['Sin padrón compatible: ' + row.estado_poblacion] : [`Padrón ${row.poblacion_ine} a ${row.fecha_poblacion}`],
    provenance: debtProvenance(row),
  } satisfies Observation)));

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
    { id: 'ingresos-liquidados', name: 'Ingresos liquidados', unit: '€', field: 'ingresos_eur', state: 'estado_ingresos', derived: false },
    { id: 'gastos-liquidados', name: 'Gastos liquidados', unit: '€', field: 'gastos_eur', state: 'estado_gastos', derived: false },
    { id: 'gasto-por-habitante', name: 'Gasto liquidado por habitante', unit: '€/habitante', field: 'gasto_por_habitante_eur', state: 'estado_gasto_por_habitante', derived: true },
  ] as const;
  for (const spec of liquidationSpecs) {
    meta.set(spec.id, { family: 'liquidaciones-conprel', name: spec.name, unit: spec.unit, digits: 2, organization: 'Ministerio de Hacienda · CONPREL',
      sourceUrl: liquidationMethod, interval: 12,
      note: 'Liquidación definitiva del presupuesto del ayuntamiento.' + (spec.derived ? ' Cálculo de InfoCs: obligaciones reconocidas netas divididas por el padrón a 1 de enero del ejercicio.' : ''),
      distributions: withAtlas(spec.id, municipal(money + 'liquidacion'), atlasIds) });
    readers.set(spec.id, code => {
      const data = liquidationOf(code);
      return liquidationYears.map(year => {
        const row = data?.observaciones.find(item => item.ejercicio === year);
        const value = row ? row[spec.field] : null;
        const availability: Availability = !data ? 'sin_fila' : value === null ? 'ausente' : spec.derived ? 'calculado' : official(value);
        return {
          indicator: spec.id, municipality: code, period: year, unit: spec.unit, value, availability, raw: null, bound: null,
          notes: row && value === null ? [row[spec.state]] : row && spec.derived ? [`Padrón ${row.poblacion_ine} a ${row.fecha_poblacion}`] : [],
          provenance: row ? { organization: 'Ministerio de Hacienda (CONPREL)', url: row.fuente_liquidacion, documentation: liquidationMethod, sha256: row.sha256_conprel,
            consultedAt: data!.consulta, publishedAt: null, line: null, edition: liquidationEdition } : nullProvenance('Ministerio de Hacienda (CONPREL)', liquidationEdition),
        } satisfies Observation;
      });
    });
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
  const functionalCache = new Map<string, ReturnType<typeof functionalSpending>>();
  const functionalOf = (code: string) => {
    if (!functionalCache.has(code)) functionalCache.set(code, functionalSpending(code, ''));
    return functionalCache.get(code)!;
  };
  for (const [code, label] of [...areas].sort(([a], [b]) => a.localeCompare(b))) {
    const id = 'gasto-funcional-' + code;
    const nice = label.charAt(0) + label.slice(1).toLowerCase();
    meta.set(id, { family: 'gasto-funcional-conprel', name: `Gasto liquidado · área ${code}: ${nice}`, unit: '€', digits: 2,
      organization: 'Ministerio de Hacienda · CONPREL', sourceUrl: liquidationMethod, interval: 12,
      note: 'Importe liquidado por área de gasto de la clasificación por programas. Un área ausente del desglose no se interpreta como cero.',
      distributions: municipal(money + 'gasto-funcional') });
    readers.set(id, ine => {
      const has = hasFunctionalSpending(ine);
      return functionalOf(ine).map(exercise => {
        const item = exercise.functions.find(f => f.code === code);
        const availability: Availability = !has ? 'sin_fila' : item ? official(item.cents) : 'ausente';
        return {
          indicator: id, municipality: ine, period: exercise.year, unit: '€', value: item ? item.cents / 100 : null, availability, raw: null, bound: null,
          notes: has && !item ? [exercise.functions.length ? 'Área ausente del desglose publicado' : 'Sin desglose publicado'] : [],
          provenance: { organization: 'Ministerio de Hacienda (CONPREL)', url: exercise.source, documentation: liquidationMethod, sha256: exercise.sha256,
            consultedAt: functionalConsulted, publishedAt: null, line: null, edition: functionalEdition },
        } satisfies Observation;
      });
    });
  }

  return { meta, families, readers };
}


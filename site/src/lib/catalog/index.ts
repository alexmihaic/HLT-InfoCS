import { atlasIndicators } from '../data/atlas';
import { comparisonIndicators } from '../data/comparison';
import { municipalities } from '../data/municipalities';
import { municipalityReference, municipalityReferenceDate } from '../data/municipalities';
import { editorial, functionalArea, type Editorial } from './definitions.ts';
import { createStatistics, describeCatalog, type IndicatorBase } from './engine.ts';
import { loadSources } from './providers.ts';
import { availabilityLabels, type DataProvider, type Discontinuity, type Frequency, type Operation } from './types.ts';

export * from './types.ts';
export { createStatistics, describeCatalog } from './engine.ts';

const operations: Operation[] = ['value', 'series', 'compare', 'difference', 'change_abs', 'change_pct'];
const frequencies = new Map<number, Frequency>([[1, 'mensual'], [3, 'trimestral'], [6, 'semestral'], [12, 'anual']]);
const atlasIds = new Set(atlasIndicators.map(({ id }) => id));
const comparison = new Map(comparisonIndicators.map(indicator => [indicator.id, indicator]));
const intervals = new Map(comparisonIndicators.map(({ id, interval }) => [id, interval]));

const { meta, families, readers } = loadSources(atlasIds, intervals);

const sourceBreak = (before: string): Discontinuity => ({
  before, kind: 'fuente',
  reason: 'Hacienda cambió el soporte de la fuente (del informe anual al libro de ayuntamientos); la equivalencia entre ambos no está acreditada.',
});

const bases: IndicatorBase[] = [...meta].map(([id, source]) => {
  const area = /^gasto-funcional-(\d)$/.exec(id);
  const ed: Editorial | undefined = editorial[id] ?? (area ? functionalArea(area[1], source.name.split(': ')[1] ?? '') : undefined);
  if (!ed) throw new Error('Indicador publicado sin definición editorial en el catálogo: ' + id);
  const family = families.find(item => item.id === source.family)!;
  const atlas = atlasIndicators.find(item => item.id === id);
  if (atlas && atlas.category !== ed.category) throw new Error('Categoría distinta de la del Atlas en el catálogo: ' + id);
  return {
    id, name: ed.name ?? source.name, description: ed.description, category: ed.category,
    synonyms: ed.synonyms, preferredFor: ed.preferredFor ?? [],
    kind: ed.derived ? 'derivado' : 'observado', measure: ed.measure, unit: source.unit, digits: source.digits,
    organization: source.organization, sourceUrl: source.sourceUrl,
    frequency: source.interval === null ? 'puntual' : frequencies.get(source.interval)!,
    operations, comparability: ed.comparability,
    discontinuities: [...(ed.discontinuities ?? []), ...(comparison.get(id)?.breaks ?? []).filter(() => id.startsWith('deuda-')).map(sourceBreak)],
    formula: ed.formula ?? null, perCapita: ed.perCapita ?? null, breakdownOf: ed.breakdownOf ?? null,
    note: source.note, distributions: source.distributions,
    edition: { family: family.id, label: family.edition, consultedAt: source.dates ? source.dates.consultedAt : family.consultedAt,
      preservedAt: source.dates ? source.dates.preservedAt : family.preservedAt ?? null },
  };
});
for (const id of Object.keys(editorial)) {
  if (!meta.has(id)) throw new Error('Definición editorial sin indicador publicado: ' + id);
}

const provider: DataProvider = {
  read(id, code) {
    const reader = readers.get(id);
    if (!reader) throw new Error('Indicador sin lector: ' + id);
    return reader(code);
  },
};

export const catalogIndicators = describeCatalog(bases, municipalities, provider);
export const catalogFamilies = families;
export const statistics = createStatistics({ municipalities, indicators: catalogIndicators, provider });

/** Representación estática generada durante la compilación. No incluye series: apunta a las distribuciones. */
export function staticCatalog() {
  return {
    schema_version: '1.0.0',
    generated_by: 'DATA-01',
    note: 'Catálogo de definiciones, cobertura y procedencia. Los valores permanecen en las distribuciones referenciadas.',
    municipalities: {
      count: municipalities.length, reference: municipalityReference, reference_date: municipalityReferenceDate,
      list: municipalities.map(({ code, name, variants }) => ({ code, name, variants })),
    },
    availability: availabilityLabels,
    operations,
    families: catalogFamilies,
    indicators: catalogIndicators,
  };
}

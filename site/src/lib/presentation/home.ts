import type { IndicatorDef } from '../catalog/types.ts';
import { statisticsPeriod } from './statistics.ts';

/** Resumen de una categoría del catálogo para la portada. Solo usa definiciones y cobertura ya publicadas. */
export interface CategorySummary {
  category: string;
  indicators: number;
  /** Organismos oficiales distintos que respaldan la categoría. */
  organizations: string[];
  latestPeriod: string | null;
  latestPeriodLabel: string | null;
  /** Indicadores principales (no desgloses) que se muestran como ejemplo. */
  examples: { id: string; name: string }[];
  /** Primer indicador de la categoría disponible en el Atlas. */
  atlasId: string | null;
}

export function categorySummaries(indicators: readonly IndicatorDef[]): CategorySummary[] {
  const groups = new Map<string, IndicatorDef[]>();
  for (const indicator of indicators) {
    const group = groups.get(indicator.category) ?? [];
    group.push(indicator);
    groups.set(indicator.category, group);
  }
  return [...groups].map(([category, items]) => {
    const periods = items.map(item => item.coverage.latestPeriod).filter((period): period is string => !!period).sort();
    const latestPeriod = periods.at(-1) ?? null;
    const heads = items.filter(item => item.breakdownOf === null);
    return {
      category,
      indicators: items.length,
      organizations: [...new Set(items.map(item => item.organization.split(' · ')[0]))],
      latestPeriod,
      latestPeriodLabel: latestPeriod ? statisticsPeriod(latestPeriod) : null,
      examples: (heads.length ? heads : items).slice(0, 3).map(({ id, name }) => ({ id, name })),
      atlasId: items.find(item => item.distributions.some(distribution => distribution.id === 'atlas'))?.id ?? null,
    };
  });
}

/** Organismos oficiales distintos de todo el catálogo (sin el detalle de la unidad de cada indicador). */
export function catalogOrganizations(indicators: readonly IndicatorDef[]): string[] {
  return [...new Set(indicators.map(indicator => indicator.organization.split(' · ')[0]))];
}

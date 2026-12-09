import { atlasDataset, atlasIndicators } from './atlas';
import { employmentHeadlines } from './municipalEmployment';
import { housingIds, housingIndicators } from './municipalHousing';
import { municipalDebt } from './municipalFinance';
import type { ComparisonIndicator } from '../presentation/comparison';

const intervals = new Map<string, number>([
  ...employmentHeadlines.map(({ id, interval }) => [id, interval] as const),
  ...housingIds.map(id => [id, housingIndicators[id].interval] as const),
  ['paro-registrado', 1] as const,
]);

const debtHistory = municipalDebt('12040');
const debtBreaks = debtHistory.filter((row, i) => i > 0 &&
  Boolean(row.archivo_hacienda) !== Boolean(debtHistory[i - 1].archivo_hacienda)).map(row => row.ejercicio);

export const comparisonIndicators: ComparisonIndicator[] = atlasIndicators.map(spec => ({
  ...spec,
  interval: intervals.get(spec.id) ?? 12,
  ...(spec.id === 'empresas' ? { breaks: ['2023'], url: '/comparador/empresas.json' } : {}),
  ...(spec.id.startsWith('deuda-') ? { breaks: debtBreaks } : {}),
}));

export function fullDirceDataset() {
  const data = atlasDataset('empresas', { includeEarlierDirce: true });
  return { ...data, note: 'Empresas activas a 1 de enero en el municipio de su sede. El cambio de definición de 2023 interrumpe la comparación con 2022.' };
}

import { housingIds, housingIndicators, housingRows } from '../data/municipalHousing';
import { statisticsPeriod, statisticsTime, yearOverYear, type StatisticsPoint, type StatisticsSeries } from './statistics';

export { statisticsPeriod as housingPeriod } from './statistics';

export function housingSeries(code: string): StatisticsSeries[] {
  return housingIds.map(id => {
    const spec = housingIndicators[id];
    const format = new Intl.NumberFormat('es-ES', { maximumFractionDigits: spec.digits, useGrouping: 'always' });
    const rows = housingRows(code, id);
    const history: StatisticsPoint[] = rows.map(row => ({
      time: statisticsTime(row.periodo),
      period: statisticsPeriod(row.periodo),
      shortPeriod: statisticsPeriod(row.periodo, true),
      value: row.valor,
      displayValue: row.valor === null ? row.estado === 'suprimido' ? row.marca_origen ?? 'Suprimido' : 'Sin dato' : format.format(row.valor),
      state: row.estado_texto,
      tone: row.valor === null ? 'limited' : row.estado === 'provisional' ? 'pending' : row.estado === 'estimacion' ? 'derived' : undefined,
      comparable: row.estado === 'directo' || row.estado === 'estimacion',
    }));
    const current = history.at(-1)!;
    return {
      id, label: spec.label, unit: spec.unit, current, history,
      interval: spec.interval, areaRequiresZero: true,
      variation: yearOverYear(current, history, 12),
      formatAxis: value => format.format(value),
      methodology: spec.methodology,
      source: { label: spec.publisher, href: rows.at(-1)!.fuente },
      methodLink: { label: 'Ficha de la estadística', href: spec.method },
    };
  });
}

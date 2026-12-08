import { employmentHeadlines, employmentRows, type EmploymentRow } from '../data/municipalEmployment';
import { statisticsPeriod, statisticsTime, yearOverYear, type StatisticsPoint, type StatisticsSeries } from './statistics';

export { statisticsPeriod as employmentPeriod } from './statistics';
const integer = new Intl.NumberFormat('es-ES', { useGrouping: 'always' });

export function employmentValue(row: EmploymentRow) {
  if (row.valor !== null) return integer.format(row.valor);
  if (row.estado === 'cota') return row.marca_origen!.replace('>=', '≥');
  return row.estado === 'suprimido' && row.marca_origen !== '.' ? row.marca_origen ?? 'Suprimido' : 'Sin dato';
}

export function employmentSeries(code: string): StatisticsSeries[] {
  return employmentHeadlines.map(spec => {
    const rows = employmentRows(code, spec);
    const history: StatisticsPoint[] = rows.map(row => ({
      time: statisticsTime(row.periodo),
      period: statisticsPeriod(row.periodo),
      shortPeriod: statisticsPeriod(row.periodo, true),
      value: row.valor,
      displayValue: employmentValue(row),
      state: row.estado_texto,
      tone: row.valor === null ? 'limited' : undefined,
      comparable: row.estado === 'directo' && !(spec.source === 'dirce' && row.periodo === '2022'),
      breakBefore: spec.source === 'dirce' && row.periodo === '2023',
    }));
    const current = history.at(-1)!;
    const source = rows.at(-1)!;
    return {
      id: spec.id, label: spec.label, unit: spec.unit, interval: spec.interval, current, history,
      areaRequiresZero: true,
      variation: yearOverYear(current, history, 12),
      formatAxis: value => integer.format(value),
      methodology: spec.methodology,
      source: { label: source.organismo, href: source.fuente },
      methodLink: { label: 'Ficha de la estadística', href: source.metodologia },
    };
  });
}

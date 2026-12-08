import { housingIds, housingIndicators, housingRows } from '../data/municipalHousing';
import { observationTime } from './observatorio';
import { yearOverYear, type StatisticsPoint, type StatisticsSeries } from './statistics';

const monthName = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export function housingPeriod(period: string, short = false) {
  const [year, part] = period.split('-');
  if (!part) return year;
  if (part.startsWith('T')) return short ? part[1] + 'T ' + year : part[1] + '.º trimestre de ' + year;
  return short ? part + '/' + year : monthName.format(new Date(Date.UTC(Number(year), Number(part) - 1, 1)));
}

function housingTime(period: string) {
  const [year, part] = period.split('-');
  return part?.startsWith('T') ? Number(year) * 12 + Number(part[1]) * 3 : observationTime(period);
}

export function housingSeries(code: string): StatisticsSeries[] {
  return housingIds.map(id => {
    const spec = housingIndicators[id];
    const format = new Intl.NumberFormat('es-ES', { maximumFractionDigits: spec.digits, useGrouping: 'always' });
    const rows = housingRows(code, id);
    const history: StatisticsPoint[] = rows.map(row => ({
      time: housingTime(row.periodo),
      period: housingPeriod(row.periodo),
      shortPeriod: housingPeriod(row.periodo, true),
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

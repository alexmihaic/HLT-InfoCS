import { liquidationExport, liquidationMethod } from '../data/municipalLiquidation';
import { formatEuro } from './municipalFinance';
import { observationTime } from './observatorio';
import { yearOverYear, type StatisticsPoint, type StatisticsSeries } from './statistics';

const definitions = [
  { id: 'ingresos-liquidados', field: 'ingresos_eur', state: 'estado_ingresos', label: 'Ingresos liquidados', methodology: 'Derechos reconocidos netos del presupuesto del ayuntamiento en el ejercicio.' },
  { id: 'gastos-liquidados', field: 'gastos_eur', state: 'estado_gastos', label: 'Gastos liquidados', methodology: 'Obligaciones reconocidas netas del presupuesto del ayuntamiento en el ejercicio.' },
  { id: 'gasto-por-habitante', field: 'gasto_por_habitante_eur', state: 'estado_gasto_por_habitante', label: 'Gasto por habitante', methodology: 'Obligaciones reconocidas netas del ayuntamiento en euros divididas por el padrón oficial a 1 de enero del mismo ejercicio. El resultado se redondea a céntimos.' },
] as const;
const inhabitants = new Intl.NumberFormat('es-ES', { useGrouping: 'always' });

export function liquidationSeries(code: string, name: string): StatisticsSeries[] {
  const dataset = liquidationExport(code, name);
  if (!dataset) return [];
  return definitions.map(({ id, field, state, label, methodology }) => {
    const perResident = id === 'gasto-por-habitante';
    const history: StatisticsPoint[] = dataset.observaciones.map(row => {
      const value = row[field];
      return {
        time: observationTime(row.ejercicio),
        period: row.ejercicio,
        shortPeriod: row.ejercicio,
        value,
        displayValue: value === null ? 'Sin dato' : formatEuro(value),
        state: row[state],
        tone: value === null ? 'limited' : undefined,
        comparable: value !== null && !perResident,
      };
    });
    const recent = dataset.observaciones.findLast(row => row[field] !== null) ?? dataset.observaciones.at(-1)!;
    const current = history.findLast(point => point.value !== null) ?? history.at(-1)!;
    const calculation = perResident && recent.gastos_eur !== null && recent.poblacion_ine !== null
      ? ` En ${recent.ejercicio}, ${formatEuro(recent.gastos_eur)} ÷ ${inhabitants.format(recent.poblacion_ine)} habitantes.`
      : '';
    return {
      id, label, current, history,
      interval: 12,
      areaRequiresZero: true,
      unit: perResident ? 'euros por habitante' : 'euros',
      methodology: methodology + calculation,
      formatAxis: formatEuro,
      variation: yearOverYear(current, history, 12),
      source: { label: 'Ministerio de Hacienda · CONPREL ' + recent.ejercicio, href: recent.fuente_liquidacion },
      methodLink: perResident && recent.fuente_poblacion
        ? { label: 'Padrón del INE', href: recent.fuente_poblacion }
        : { label: 'Metodología de CONPREL', href: liquidationMethod },
    };
  });
}

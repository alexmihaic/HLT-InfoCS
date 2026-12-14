import { financeSource, municipalDebt } from '../data/municipalFinance';
import { observationTime } from './observatorio';
import { yearOverYear, type StatisticsPoint, type StatisticsSeries } from './statistics';

const euros = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2, useGrouping: 'always' });
const integer = new Intl.NumberFormat('es-ES', { useGrouping: 'always' });
export const formatEuro = (value: number) => euros.format(value) + '\u00a0€';

export function financeSeries(code: string): StatisticsSeries[] {
  const history = municipalDebt(code);
  const recent = history.at(-1)!;
  const debtMethod = 'Saldo de deuda viva del ayuntamiento a 31 de diciembre según el Protocolo de Déficit Excesivo. InfoCs convierte los miles de euros a euros. La tabla distingue la precisión del informe redondeado y la del fichero Excel.';
  const population = recent.poblacion_ine;
  const detail = population === null
    ? 'El último ejercicio carece de padrón directo compatible.'
    : `Para ${recent.ejercicio}, ${formatEuro(recent.deuda_eur)} ÷ ${integer.format(population)} habitantes (1 de enero de ${recent.ejercicio}). El resultado se redondea a céntimos.`;
  return (['deuda-viva', 'deuda-por-habitante'] as const).map(id => {
    const perResident = id === 'deuda-por-habitante';
    const observations: StatisticsPoint[] = history.map((row, index) => {
      const value = perResident ? row.deuda_por_habitante_eur : row.deuda_eur;
      return {
        time: observationTime(row.ejercicio),
        period: '31 de diciembre de ' + row.ejercicio,
        shortPeriod: row.ejercicio,
        value,
        displayValue: value === null ? 'Sin dato' : formatEuro(value),
        state: value === null ? 'Sin padrón compatible' : perResident ? 'Cálculo de InfoCs'
          : row.archivo_hacienda ? 'Dato oficial · Excel' : 'Dato oficial · miles redondeados',
        tone: value === null ? 'limited' : undefined,
        // El cambio de precisión también interrumpe el trazo de la serie.
        breakBefore: index > 0 && Boolean(row.archivo_hacienda) !== Boolean(history[index - 1].archivo_hacienda),
        comparable: !perResident && Boolean(row.archivo_hacienda) === Boolean(recent.archivo_hacienda),
      };
    });
    const current = observations.at(-1)!;
    return {
      id,
      label: perResident ? 'Deuda por habitante' : 'Deuda viva municipal',
      unit: perResident ? 'euros por habitante' : 'euros',
      current,
      history: observations,
      interval: 12,
      areaRequiresZero: true,
      variation: yearOverYear(current, observations, 12),
      formatAxis: formatEuro,
      methodology: perResident ? 'Deuda viva en euros dividida por el padrón oficial a 1 de enero del mismo ejercicio. ' + detail : debtMethod,
      source: recent.archivo_hacienda
        ? { label: 'Ministerio de Hacienda · Excel de ' + recent.ejercicio, href: recent.archivo_hacienda }
        : recent.informe_hacienda
          ? { label: 'Ministerio de Hacienda · Informe de ' + recent.ejercicio, href: recent.informe_hacienda }
          : null,
      methodLink: perResident && recent.fuente_poblacion
        ? { label: 'Padrón del INE', href: recent.fuente_poblacion }
        : { label: 'Ficha de la estadística', href: financeSource.catalogue },
    };
  });
}

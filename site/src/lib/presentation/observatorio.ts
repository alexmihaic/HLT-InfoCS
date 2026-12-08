import type { Indicator } from '../data/observatorio';

const integer = new Intl.NumberFormat('es-ES', { useGrouping: 'always' });
const shortMonth = new Intl.DateTimeFormat('es-ES', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const longMonth = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export const formatValue = (value: number, id: Indicator) =>
  integer.format(value) + (id.startsWith('renta-') ? ' €' : '');

export function formatPeriod(period: string, id: Indicator, short = false) {
  if (id === 'poblacion') return short ? period : `1 de enero de ${period}`;
  if (id !== 'paro-registrado') return period;
  return (short ? shortMonth : longMonth).format(new Date(period + '-01T00:00:00Z'));
}

export function observationTime(period: string) {
  const [year, month] = period.split('-').map(Number);
  return year * 12 + (month ?? 1);
}

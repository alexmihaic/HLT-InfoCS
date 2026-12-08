import { observationTime } from './observatorio.ts';

export interface StatisticsPoint {
  time: number;
  period: string;
  shortPeriod: string;
  value: number | null;
  displayValue: string;
  state: string;
  tone?: 'derived' | 'pending' | 'limited';
  outsideArchive?: boolean;
  comparable?: boolean;
  breakBefore?: boolean;
}

export interface StatisticsLink {
  label: string;
  href: string;
  filename?: string;
}

export interface YearOverYear {
  previous: StatisticsPoint;
  label: string;
}

export interface StatisticsSeries {
  id: string;
  label: string;
  unit: string;
  current: StatisticsPoint;
  history: StatisticsPoint[];
  interval: number;
  areaRequiresZero?: boolean;
  variation?: YearOverYear;
  formatAxis: (value: number) => string;
  methodology: string;
  methodLink?: StatisticsLink;
  source: StatisticsLink | null;
}

const monthName = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export function statisticsPeriod(period: string, short = false) {
  const [year, part] = period.split('-');
  if (!part) return year;
  if (part.startsWith('T')) return short ? part[1] + 'T ' + year : part[1] + '.º trimestre de ' + year;
  return short ? part + '/' + year : monthName.format(new Date(Date.UTC(Number(year), Number(part) - 1, 1)));
}

export function statisticsTime(period: string) {
  const [year, part] = period.split('-');
  return part?.startsWith('T') ? Number(year) * 12 + Number(part[1]) * 3 : observationTime(period);
}

const signedPercent = new Intl.NumberFormat('es-ES', {
  style: 'percent', signDisplay: 'exceptZero', maximumFractionDigits: 2,
});

export function yearOverYear(current: StatisticsPoint, history: StatisticsPoint[], yearSpan: number): YearOverYear | undefined {
  const previous = history.find(point => point.time === current.time - yearSpan);
  if (!current.comparable || current.value === null || !previous?.comparable ||
      previous.value === null || previous.value === 0) return undefined;
  const change = (current.value - previous.value) / previous.value;
  return { previous, label: signedPercent.format(change) };
}

type ChartPoint = StatisticsPoint & { value: number; x: number; y: number };

export function chartGeometry(history: StatisticsPoint[], interval: number) {
  const timeline = history.filter(point => !point.outsideArchive);
  const first = timeline.at(0);
  const last = timeline.at(-1);
  const values = timeline.flatMap(point => point.value === null ? [] : [point.value]);
  if (!first || !last || !values.length) return null;

  const low = Math.min(...values);
  const high = Math.max(...values);
  const span = last.time - first.time;
  const segments: ChartPoint[][] = [];
  let previous: ChartPoint | undefined;

  for (const point of timeline) {
    if (point.value === null) {
      previous = undefined;
      continue;
    }
    const plotted = {
      ...point,
      value: point.value,
      x: span ? 4 + 92 * (point.time - first.time) / span : 50,
      y: high === low ? 50 : 84 - 68 * (point.value - low) / (high - low),
    };
    if (!previous || point.breakBefore || plotted.time - previous.time !== interval) segments.push([]);
    segments.at(-1)?.push(plotted);
    previous = plotted;
  }

  return {
    low, high, first, last, segments, count: values.length,
    hasGaps: segments.length > 1 || values.length < timeline.length,
  };
}

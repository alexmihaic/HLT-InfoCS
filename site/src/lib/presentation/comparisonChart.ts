import type { AtlasDataset } from './atlas';
import { comparisonSegments, type ComparisonIndicator, type SelectedComparisonTown } from './comparison';
import { statisticsPeriod, statisticsTime } from './statistics';

export function node<K extends keyof HTMLElementTagNameMap>(tag: K, value?: string, className?: string) {
  const item = document.createElement(tag);
  if (value !== undefined) item.textContent = value;
  if (className) item.className = className;
  return item;
}

function shape<K extends keyof SVGElementTagNameMap>(
  tag: K, attrs: Record<string, string | number>, text?: string,
) {
  const item = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) item.setAttribute(key, String(value));
  if (text) item.textContent = text;
  return item;
}

/** Muestra del trazo de un municipio: el mismo color y el mismo patrón de línea que el gráfico. */
export function lineSample(): SVGSVGElement {
  const svg = shape('svg', { viewBox: '0 0 26 10', class: 'comparison-sample', 'aria-hidden': 'true' });
  svg.append(shape('line', { x1: 1, y1: 5, x2: 25, y2: 5 }));
  return svg;
}

const axisNumber = new Intl.NumberFormat('es-ES', { notation: 'compact', maximumFractionDigits: 1 });

export function drawComparisonHistory(
  container: HTMLElement, data: AtlasDataset, spec: ComparisonIndicator, towns: SelectedComparisonTown[], period: string,
) {
  const series = towns.map(town => comparisonSegments(data, town.code, spec));
  const values = series.flat(2).map(point => point.value);
  if (!values.length) {
    container.replaceChildren(node('p', 'No hay cifras comparables para dibujar la evolución de esta selección.', 'comparison-empty'));
    return;
  }
  if (data.periods.length === 1) {
    container.replaceChildren(node('p', 'Este indicador solo tiene un periodo publicado.', 'comparison-empty'));
    return;
  }

  const width = Math.max(260, Math.floor(container.clientWidth));
  const height = width < 500 ? 252 : 316;
  const left = width < 500 ? 70 : 85;
  const right = width - 18;
  const top = 23;
  const bottom = height - 33;
  const start = statisticsTime(data.periods[0]);
  const end = statisticsTime(data.periods.at(-1)!);
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const targetStep = (high - low || 1) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(targetStep));
  const step = ([1, 2, 2.5, 5, 10].find(factor => factor * magnitude >= targetStep) ?? 10) * magnitude;
  const firstTick = Math.floor(low / step);
  const lastTick = Math.max(firstTick + 1, Math.ceil(high / step));
  const min = firstTick * step;
  const max = lastTick * step;
  const x = (time: number) => left + (time - start) / (end - start) * (right - left);
  const y = (value: number) => bottom - (value - min) / (max - min) * (bottom - top);
  const svg = shape('svg', { viewBox: '0 0 ' + width + ' ' + height, width, height, 'aria-hidden': 'true' });

  for (let i = firstTick; i <= lastTick; i++) {
    const value = i * step;
    svg.append(shape('line', { x1: left, x2: right, y1: y(value), y2: y(value), class: 'comparison-grid' }),
      shape('text', { x: left - 8, y: y(value), 'text-anchor': 'end', 'dominant-baseline': 'middle' }, axisNumber.format(value)));
  }
  const ticks = Math.min(data.periods.length, width < 480 ? 3 : width < 750 ? 5 : 7);
  for (let i = 0; i < ticks; i++) {
    const key = data.periods[Math.round(i * (data.periods.length - 1) / (ticks - 1))];
    svg.append(shape('text', { x: x(statisticsTime(key)), y: height - 11,
      'text-anchor': i === 0 ? 'start' : i === ticks - 1 ? 'end' : 'middle' }, statisticsPeriod(key, true)));
  }
  for (const key of spec.breaks ?? []) {
    const time = statisticsTime(key);
    if (time <= start || time > end) continue;
    svg.append(shape('line', { x1: x(time), x2: x(time), y1: top, y2: bottom, class: 'comparison-break' }));
  }
  const selected = x(statisticsTime(period));
  svg.append(shape('line', { x1: selected, x2: selected, y1: top, y2: bottom, class: 'comparison-guide' }));
  series.forEach((segments, index) => {
    const group = shape('g', { 'data-tone': towns[index].tone });
    for (const segment of segments) {
      if (segment.length > 1) group.append(shape('path', {
        d: 'M' + segment.map(point => x(point.time).toFixed(2) + ',' + y(point.value).toFixed(2)).join(' '),
        class: 'comparison-line',
      }));
      for (const point of segment.filter(point => segment.length === 1 || point.period === period)) {
        group.append(shape('circle', { cx: x(point.time), cy: y(point.value), r: 4, class: 'comparison-point' }));
      }
    }
    svg.append(group);
  });
  container.replaceChildren(svg);
}

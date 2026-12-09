import { atlasValue, type AtlasCell, type AtlasDataset } from './atlas.ts';
import { statisticsTime } from './statistics.ts';

export const comparisonPath = '/comparador/';
export const defaultTowns = ['12040', '12135'];
export const maxTowns = 4;
export const townSearchKey = (name: string) => name.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();

export type ComparisonRules = { interval: number; breaks?: string[]; url?: string };
export type ComparisonTown = { code: string; name: string; variants: readonly string[] };
export type SelectedComparisonTown = ComparisonTown & { tone: number };
export type ComparisonIndicator = { id: string; label: string; category: string } & ComparisonRules;

export function comparisonParams(id: string, period: string, codes: string[], tones?: ReadonlyMap<string, number>) {
  const params = new URLSearchParams({ indicador: id, periodo: period, municipios: codes.join(',') });
  if (tones && codes.some((code, index) => tones.get(code) !== index)) {
    params.set('colores', codes.map(code => tones.get(code)).join(','));
  }
  return params;
}

export function selectionTones(codes: string[], raw: string | null) {
  const tones = raw?.split(',') ?? [];
  const valid = tones.length === codes.length && new Set(tones).size === tones.length &&
    tones.every(tone => /^[0-3]$/.test(tone));
  return new Map(codes.map((code, index) => [code, valid ? Number(tones[index]) : index]));
}

export function firstFreeTone(tones: ReadonlyMap<string, number>) {
  const used = new Set(tones.values());
  return Array.from({ length: maxTowns }, (_, index) => index).find(tone => !used.has(tone));
}

export function comparisonUrl(id: string, period: string, codes: string[]) {
  return comparisonPath + '?' + comparisonParams(id, period, codes).toString();
}

export function selectionCodes(raw: string | null, valid: ReadonlySet<string>) {
  return [...new Set((raw === null ? defaultTowns : raw.split(',')).filter(code => valid.has(code)))].slice(0, maxTowns);
}

export function chartValue(cell: AtlasCell) {
  // Assigned ADRH values preserve the published figure but do not describe an independent municipal estimate.
  return cell[1] === 'Asignado por el INE' ? null : cell[0];
}

export function comparisonSegments(data: AtlasDataset, code: string, { interval, breaks = [] }: ComparisonRules) {
  const segments: { period: string; time: number; value: number }[][] = [];
  let previous: number | undefined;
  data.periods.forEach((period, index) => {
    const value = chartValue(data.rows[code][index]);
    const time = statisticsTime(period);
    if (value === null) {
      previous = undefined;
      return;
    }
    if (previous === undefined || time - previous !== interval || breaks.includes(period)) segments.push([]);
    segments.at(-1)!.push({ period, time, value });
    previous = time;
  });
  return segments;
}

export function comparisonRows(data: AtlasDataset, towns: ComparisonTown[], rules: ComparisonRules, selected: string) {
  return data.periods.flatMap((period, index) => towns.map(({ code, name }) => {
    const cell = data.rows[code][index];
    return {
      codigo_ine: code, municipio: name, periodo: period, periodo_seleccionado: period === selected,
      unidad: data.unit, valor: cell[0], estado: cell[1], marca_origen: cell[2] ?? null,
      incluido_en_grafico: chartValue(cell) !== null, ruptura_metodologica_antes_del_periodo: rules.breaks?.includes(period) ?? false,
    };
  }));
}

export function comparisonCsv(data: AtlasDataset, rows: ReturnType<typeof comparisonRows>) {
  if (!rows.length) return '';
  const records = rows.map(row => ({ indicador: data.id, ...row, fuente: data.source, url_fuente: data.sourceUrl }));
  return '\uFEFF' + [Object.keys(records[0]), ...records.map(Object.values)].map(row => row.map(value => {
    const field = String(value ?? '');
    return /[;"\r\n]/.test(field) ? '"' + field.replaceAll('"', '""') + '"' : field;
  }).join(';')).join('\n') + '\n';
}

export function comparisonValue(cell: AtlasCell, data: AtlasDataset) {
  return cell[0] !== null || cell[2] ? atlasValue(cell, data.digits) + '\u00a0' + data.unit : '—';
}

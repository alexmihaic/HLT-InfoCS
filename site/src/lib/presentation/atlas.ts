export type AtlasCell = [value: number | null, state: string, marker?: string];
export type AtlasDataset = {
  id: string;
  periods: string[];
  source: string;
  sourceUrl: string;
  note?: string;
  unit: string;
  digits: number;
  limits: number[];
  rows: Record<string, AtlasCell[]>;
};

export const noData: AtlasCell = [null, 'Sin dato publicado'];
export const availability = [
  ['zero', 'Cero publicado'], ['missing', 'Sin dato'], ['suppressed', 'Suprimido'], ['minimum', 'Mínimo publicado'],
] as const;

export function atlasClass([value, state]: AtlasCell, limits: number[]) {
  if (value === 0) return 'zero';
  if (value === null) {
    if (state.startsWith('Suprimido')) return 'suppressed';
    return state === 'Mínimo publicado' ? 'minimum' : 'missing';
  }
  const index = limits.findIndex(limit => value <= limit);
  return 'band-' + (index === -1 ? limits.length : index);
}

export function atlasNumber(value: number, digits: number) {
  return new Intl.NumberFormat('es-ES', { maximumFractionDigits: digits }).format(value);
}

export function atlasValue([value, , marker]: AtlasCell, digits: number) {
  return value === null ? marker || '—' : atlasNumber(value, digits);
}

export function atlasBands(limits: number[], digits: number) {
  return [...limits.map((limit, index) => ({
    key: 'band-' + index,
    label: '≤ ' + atlasNumber(limit, digits),
  })), {
    key: 'band-' + limits.length,
    label: limits.length ? '> ' + atlasNumber(limits[limits.length - 1], digits) : 'Valor distinto de cero',
  }].map((band, index, bands) => index > 0 && index < bands.length - 1
    ? { ...band, label: '> ' + atlasNumber(limits[index - 1], digits) + ' a ' + atlasNumber(limits[index], digits) }
    : band);
}

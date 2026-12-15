/** EXPLORE-01 · Consultas de ejemplo con indicadores del catálogo. El periodo `latest` se resuelve al aplicarlas; todas son modificables. */
import type { Metric, Operator } from './model.ts';

export interface PresetCondition { indicator: string; metric: Metric; horizon: number; op: Operator; a: number; b: number | null }
export interface Preset { id: string; label: string; description: string; conditions: PresetCondition[] }

const v = (indicator: string, op: Operator, a: number, b: number | null = null): PresetCondition => ({ indicator, metric: 'value', horizon: 1, op, a, b });
const pct = (indicator: string, horizon: number, op: Operator, a: number): PresetCondition => ({ indicator, metric: 'change_pct', horizon, op, a, b: null });

export const presets: readonly Preset[] = [
  { id: 'pequenos-creciendo', label: 'Pequeños con crecimiento demográfico',
    description: 'Menos de 1.000 habitantes y más población que hace cinco años.',
    conditions: [v('poblacion', 'lt', 1000), pct('poblacion', 5, 'gt', 0)] },
  { id: 'renta-deuda', label: 'Renta y deuda por habitante',
    description: 'Renta media por persona de al menos 14.000 € y deuda viva por habitante de 100 € o menos.',
    conditions: [v('renta-media', 'gte', 14000), v('deuda-por-habitante', 'lte', 100)] },
  { id: 'vivienda-alquiler', label: 'Vivienda y alquiler declarado',
    description: 'Alquiler mensual declarado de 350 € o menos y menos de 4 € por metro cuadrado.',
    conditions: [v('alquiler-mensual', 'lte', 350), v('alquiler-m2', 'lt', 4)] },
  { id: 'actividad-empleo', label: 'Actividad económica y empleo',
    description: 'Al menos 100 empresas activas y más afiliaciones a la Seguridad Social que hace un año.',
    conditions: [v('empresas', 'gte', 100), pct('afiliacion-tgss', 1, 'gt', 0)] },
  { id: 'gasto-habitante', label: 'Gasto municipal por habitante',
    description: 'Gasto liquidado por habitante entre 1.500 € y 2.500 € en municipios de 1.000 habitantes o más.',
    conditions: [v('gasto-por-habitante', 'between', 1500, 2500), v('poblacion', 'gte', 1000)] },
];

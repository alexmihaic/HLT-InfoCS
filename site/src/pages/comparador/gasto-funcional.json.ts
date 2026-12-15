import type { APIRoute } from 'astro';
import { municipalities } from '../../lib/data/municipalities';
import { functionalClassification, functionalSpending, hasFunctionalSpending } from '../../lib/data/municipalFunctionalSpending';
import { populationForExercise } from '../../lib/data/municipalFinance';

/** MONEY-01 · Áreas de gasto liquidado de los municipios con desglose CONPREL, para la comparación del gasto.
 * Solo áreas (nivel 1): mismo clasificador, mismo ejercicio y mismo perímetro. Los céntimos son los originales. */
export const GET: APIRoute = () => {
  const years: Record<string, { file: string; sha256: string; source: string; towns: Record<string, { total: number | null; population: number | null; areas: Record<string, number> }> }> = {};
  const labels: Record<string, string> = {};
  for (const { code, name } of municipalities) {
    if (!hasFunctionalSpending(code)) continue;
    for (const exercise of functionalSpending(code, name)) {
      const areas = exercise.functions.filter(item => item.code.length === 1);
      if (!areas.length) continue;
      const entry = years[exercise.year] ??= { file: exercise.file, sha256: exercise.sha256, source: exercise.source, towns: {} };
      entry.towns[code] = { total: exercise.totalCents, population: populationForExercise(code, exercise.year).population,
        areas: Object.fromEntries(areas.map(item => [item.code, item.cents])) };
      for (const item of areas) labels[item.code] ??= item.label;
    }
  }
  return new Response(JSON.stringify({ version: 1, classification: functionalClassification, labels, years }) + '\n',
    { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
};

/** MONEY-01 · Datos de gasto funcional de un municipio listos para la ficha, a partir de las distribuciones de DATA-01. */
import { functionalClassification, functionalSpending, functionalSpendingExport, hasFunctionalSpending } from '../data/municipalFunctionalSpending';
import { hasLiquidation, liquidationExport } from '../data/municipalLiquidation';
import { municipalDebt } from '../data/municipalFinance';
import { populationForExercise } from '../data/municipalFinance';
import { buildSpendingYear, type SpendingYear } from './spending';
import type { SpendingCheckContext } from './check';

export interface TownSpendingYear { view: SpendingYear; file: string; sha256: string; source: string; populationSource: string | null; labels: Map<string, string> }

export function townSpending(code: string, name: string) {
  const exercises = functionalSpending(code, name);
  const years: TownSpendingYear[] = exercises.map(exercise => {
    const { population, capture } = populationForExercise(code, exercise.year);
    return {
      view: buildSpendingYear({ year: exercise.year, totalCents: exercise.totalCents, population,
        items: exercise.functions.map(({ code: item, label, cents }) => ({ code: item, label, cents })) }),
      file: exercise.file, sha256: exercise.sha256, source: exercise.source, populationSource: capture?.documentation ?? null,
      labels: new Map(exercise.functions.map(item => [item.code, item.label])),
    };
  });
  return { years, hasBreakdown: hasFunctionalSpending(code) };
}

/** Datos mínimos para que el navegador construya «Comprobar el gasto» y la evolución de una categoría. */
export function spendingEmbed(code: string, name: string, years: readonly TownSpendingYear[]) {
  const exports = [{ label: 'Gasto por finalidad', href: `/municipios/${code}/observatorio/dinero-publico/gasto-funcional.json` }];
  const consulted = functionalSpendingExport(code, name)?.consulta ?? '';
  return {
    code, name, classification: functionalClassification, consulted, exports,
    years: Object.fromEntries(years.map(({ view, file, sha256, source, populationSource }) => [view.year, {
      year: view.year, totalCents: view.totalCents, population: view.population, populationSource, file, sha256, source,
      items: [...view.nodes.values()].map(node => [node.code, node.label, node.cents]),
    }])),
  } satisfies { code: string; name: string; classification: string; consulted: string; exports: SpendingCheckContext['exports']; years: Record<string, unknown> };
}

/** Resumen económico: cada cifra conserva su propio ejercicio, fase y perímetro. */
export function moneySummary(code: string, name: string) {
  const liquidation = hasLiquidation(code) ? liquidationExport(code, name)!.observaciones : [];
  const latest = [...liquidation].reverse().find(row => row.gastos_eur !== null || row.ingresos_eur !== null) ?? null;
  const debt = municipalDebt(code).at(-1)!;
  return { latest, liquidation, debt };
}

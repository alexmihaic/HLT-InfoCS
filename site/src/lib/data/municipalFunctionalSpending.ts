import data from '../../data/gasto-funcional-municipal.json' with { type: 'json' };
import { municipalityByCode } from './municipalities';
import { conprel } from './municipalFinance';
import { liquidationExport, liquidationYears } from './municipalLiquidation';

type Cut = {
  archivo: string;
  sha256: string;
  categorias: Readonly<Record<string, string | undefined>>;
  municipios: Readonly<Record<string, Readonly<Record<string, number>> | undefined>>;
};

const cuts: Readonly<Record<string, Cut>> = data.ejercicios;
export const functionalClassification = 'https://www.boe.es/buscar/act.php?id=BOE-A-2008-19916#ani';
export const functionalLevels = ['área', 'política', 'grupo'] as const;

if (data.version !== 1 || Object.keys(cuts).sort().join() !== liquidationYears.join()) {
  throw new Error('Ejercicios incompatibles con las liquidaciones publicadas.');
}
for (const [year, cut] of Object.entries(cuts)) {
  if (cut.archivo !== 'Liquidaciones' + year + '.zip' || !/^[a-f0-9]{64}$/.test(cut.sha256) ||
      Object.entries(cut.categorias).some(([code, label]) => !/^\d{1,3}$/.test(code) ||
        !label?.trim() || (code.length > 1 && !cut.categorias[code.slice(0, -1)])) ||
      Object.entries(cut.municipios).some(([ine, amounts]) => !municipalityByCode.has(ine) ||
        Object.entries(amounts ?? {}).some(([code, amount]) => !cut.categorias[code] || !Number.isSafeInteger(amount)))) {
    throw new Error('Desglose CONPREL incompatible con el catálogo oficial: ' + year);
  }
}

export const hasFunctionalSpending = (ine: string) => liquidationYears.some(year => cuts[year].municipios[ine]);

export function functionalSpending(ine: string, municipality: string) {
  const liquidation = liquidationExport(ine, municipality);
  return liquidationYears.map(year => {
    const cut = cuts[year];
    const total = liquidation?.observaciones.find(row => row.ejercicio === year);
    if (total && total.sha256_conprel !== cut.sha256) throw new Error('Versiones de CONPREL diferentes: ' + year);
    const totalCents = total?.gastos_eur == null ? null : Math.round(total.gastos_eur * 100);
    const amounts = cut.municipios[ine];
    const entries = Object.entries(amounts ?? {}).sort(([a],[b]) => a.localeCompare(b, 'es'));
    const functions = entries.map(([code, cents]) => {
      const children = entries.filter(([child]) => child.length === code.length + 1 && child.startsWith(code));
      return {
        code, cents, label: cut.categorias[code]!,
        share: totalCents !== null && totalCents > 0 ? 100 * cents / totalCents : null,
        childDifference: children.length ? cents - children.reduce((sum, [, value]) => sum + value, 0) : null,
      };
    });
    const sums = functionalLevels.map((_, index) => {
      const level = functions.filter(item => item.code.length === index + 1);
      return level.length ? level.reduce((sum, item) => sum + item.cents, 0) : null;
    });
    return {
      year, totalCents, functions, sums,
      differences: sums.map(sum => totalCents === null || sum === null ? null : totalCents - sum),
      source: total?.fuente_liquidacion ?? conprel,
      file: cut.archivo,
      sha256: cut.sha256,
    };
  });
}

export function functionalSpendingExport(ine: string, municipality: string) {
  if (!hasFunctionalSpending(ine)) return null;
  return {
    municipio: municipality,
    ine,
    fuente: 'Ministerio de Hacienda (CONPREL)',
    fase: 'Liquidación definitiva del presupuesto',
    perimetro: 'Presupuesto del ayuntamiento',
    clasificacion: functionalClassification,
    consulta: data.consultado,
    formula_porcentaje: '100 × importe de la función / gasto total liquidado del ayuntamiento',
    observaciones: functionalSpending(ine, municipality).flatMap(exercise => {
      const items = exercise.functions.length ? exercise.functions : [null];
      return items.map(item => {
        const level = item ? item.code.length - 1 : null;
        return {
          ejercicio: exercise.year,
          nivel: level === null ? null : functionalLevels[level],
          codigo: item?.code ?? null,
          codigo_padre: item && item.code.length > 1 ? item.code.slice(0, -1) : null,
          denominacion: item?.label ?? null,
          importe_eur: item ? item.cents / 100 : null,
          porcentaje_gasto_total: item?.share ?? null,
          gasto_total_liquidado_eur: exercise.totalCents === null ? null : exercise.totalCents / 100,
          suma_nivel_eur: level === null ? null : eurosOrNull(exercise.sums[level]),
          diferencia_total_menos_nivel_eur: level === null ? null : eurosOrNull(exercise.differences[level]),
          diferencia_categoria_menos_hijas_eur: eurosOrNull(item?.childDifference ?? null),
          estado: item ? 'Dato oficial' : 'Sin desglose publicado',
          archivo_conprel: exercise.file,
          sha256_conprel: exercise.sha256,
          fuente_liquidacion: exercise.source,
        };
      });
    }),
  };
}

function eurosOrNull(cents: number | null) {
  return cents === null ? null : cents / 100;
}

import data from '../../data/liquidaciones-municipales.json' with { type: 'json' };
import { municipalities, municipalityByCode } from './municipalities';
import { amountPerResident, conprel, populationForExercise } from './municipalFinance';

type Exercise = {
  archivo: string;
  sha256: string;
  municipios: Readonly<Record<string, readonly (number | null)[] | undefined>>;
};
const exercises: Readonly<Record<string, Exercise>> = data.ejercicios;
export const liquidationYears = Object.keys(exercises).sort();
export const liquidationMethod = conprel;

for (const year of liquidationYears) {
  const { archivo, sha256, municipios } = exercises[year];
  if (data.version !== 1 || !/^\d{4}$/.test(year) || archivo !== 'Liquidaciones' + year + '.zip' ||
      !/^[a-f0-9]{64}$/.test(sha256) || Object.entries(municipios).some(([code, row]) =>
        !municipalityByCode.has(code) || row?.length !== 2 ||
        !row.every(value => value === null || Number.isSafeInteger(value)))) {
    throw new Error('Liquidación CONPREL incompatible con el catálogo INE: ' + year);
  }
}

const acts: Readonly<Record<string, { date: string; url: string } | undefined>> = {
  '2023': {
    date: '2024-04-25',
    url: 'https://www.castello.es/documents/35637/4100315/ACTAWEB%2BPL2024.04.25.pdf/329f8cfa-5e54-d2c1-cc15-5fd208b41c85?t=1719311679081#page=8',
  },
  '2024': {
    date: '2025-03-20',
    url: 'https://www.castello.es/documents/35637/4640852/ACTA%2BWEB%2BPL2025.03.20.pdf/075cbfd8-acfd-e7a8-e6a3-f9397310b6f2?t=1746443025030#page=7',
  },
};

export const hasLiquidation = (code: string) => liquidationYears.some(year =>
  exercises[year].municipios[code]?.some(value => value !== null));

export const liquidationCoverage = liquidationYears.map(year => ({
  year,
  count: municipalities.filter(({ code }) => exercises[year].municipios[code]?.every(value => value !== null)).length,
}));
export const liquidationCoverageTotal = municipalities.length;

export function liquidationExport(code: string, municipality: string) {
  if (!hasLiquidation(code)) return null;
  return {
    municipio: municipality,
    ine: code,
    organismo: 'Ministerio de Hacienda (CONPREL)',
    fase: 'Liquidación definitiva del presupuesto',
    perimetro: 'Presupuesto del ayuntamiento',
    formula_gasto_por_habitante: 'Obligaciones reconocidas netas en euros / padrón oficial a 1 de enero del mismo ejercicio',
    consulta: data.consultado,
    observaciones: liquidationYears.map(year => {
      const exercise = exercises[year];
      const [income, spending] = exercise.municipios[code] ?? [null, null];
      const { population, capture } = populationForExercise(code, year);
      const act = code === '12040' ? acts[year] : undefined;
      const spendingEur = spending === null ? null : spending / 100;
      return {
        ejercicio: year,
        ingresos_eur: income === null ? null : income / 100,
        gastos_eur: spendingEur,
        gasto_por_habitante_eur: spendingEur === null ? null : amountPerResident(spendingEur, population),
        estado_ingresos: income === null ? 'Sin liquidación publicada' : 'Dato oficial',
        estado_gastos: spending === null ? 'Sin liquidación publicada' : 'Dato oficial',
        estado_gasto_por_habitante: spendingEur === null ? 'Sin liquidación publicada'
          : population === null ? 'Sin padrón compatible' : 'Cálculo de InfoCs',
        poblacion_ine: population,
        fecha_poblacion: year + '-01-01',
        fuente_poblacion: capture?.documentation ?? null,
        archivo_conprel: exercise.archivo,
        sha256_conprel: exercise.sha256,
        fuente_liquidacion: conprel + '/Consulta/DescargaFichero?CCAA=&TipoDato=Liquidaciones&Ejercicio=' + year + '&TipoPublicacion=Access',
        fecha_acta: act?.date ?? null,
        fuente_acta: act?.url ?? null,
      };
    }),
  };
}

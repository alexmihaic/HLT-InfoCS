
import data from '../../data/hacienda-deuda.json' with { type: 'json' };
import { captureAt, snapshot, states } from './observatorio';
import { municipalities } from './municipalities';

type DebtRow = [amountThousands: number, officialName: string, extractionLine: number];
type DebtYear = { informe: string; municipios: Record<string, DebtRow> };
const annual = data.ejercicios as unknown as Record<string, DebtYear>;
export const financeYears = Object.keys(annual).sort();
export const financeSource = {
  publisher: data.publicador,
  catalogue: data.catalogo,
  reuse: data.reutilizacion,
  checked: data.consultado,
  originalUnit: data.unidad_origen,
};
export const conprel = 'https://serviciostelematicosext.hacienda.gob.es/SGFAL/CONPREL';

if (data.version !== 1 || !financeYears.length || financeYears.some(year => {
  const { municipios } = annual[year];
  return !/^\d{4}$/.test(year) || Object.keys(municipios).length !== municipalities.length ||
    municipalities.some(({ code }) => {
      const row = municipios[code];
      return !row || !Number.isSafeInteger(row[0]) || row[0] < 0 ||
        !row[1].trim() || !Number.isInteger(row[2]) || row[2] <= 0;
    });
})) throw new Error('La deuda de Hacienda no coincide con el catálogo INE de Castellón.');

export const financePopulation = (value: number | null | undefined, state: string | undefined) =>
  state === 'directo' && typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;

export const debtPerResident = (euros: number, population: number | null) =>
  population === null ? null : Math.round(euros * 100 / population) / 100;

export function municipalDebt(code: string) {
  return financeYears.map(year => {
    const [thousands, name, line] = annual[year].municipios[code];
    const debt = thousands * 1000;
    const populationRow = snapshot.municipalities[code].poblacion.find(row => row[0] === year);
    const population = financePopulation(populationRow?.[1], populationRow?.[2]);
    const capture = populationRow ? captureAt(populationRow[4]) : null;
    return {
      ejercicio: year,
      fecha_deuda: year + '-12-31',
      importe_origen_miles_eur: thousands,
      deuda_eur: debt,
      deuda_por_habitante_eur: debtPerResident(debt, population),
      poblacion_ine: population,
      fecha_poblacion: year + '-01-01',
      estado_poblacion: populationRow ? states[populationRow[2]] : 'Sin dato',
      informe_hacienda: annual[year].informe,
      nombre_en_informe: name,
      linea_en_extraccion: line,
      fuente_poblacion: capture?.documentation ?? null,
    };
  });
}

export function financeExport(code: string, municipality: string) {
  return {
    municipio: municipality,
    ine: code,
    origen_deuda: financeSource.publisher,
    catalogo: financeSource.catalogue,
    consulta: financeSource.checked,
    reutilizacion: financeSource.reuse,
    unidad_origen: financeSource.originalUnit,
    fase: 'Deuda viva a cierre del ejercicio (PDE)',
    formula_deuda_por_habitante: 'Deuda viva PDE a 31 de diciembre en euros / padrón oficial a 1 de enero del mismo ejercicio',
    observaciones: municipalDebt(code),
  };
}

export function financeCsv(dataset: ReturnType<typeof financeExport>) {
  const { observaciones, ...metadata } = dataset;
  const rows = observaciones.map(observation => ({ ...metadata, ...observation }));
  const cell = (value: unknown) => {
    const string = String(value ?? '');
    return /[;"\r\n]/.test(string) ? '"' + string.replaceAll('"', '""') + '"' : string;
  };
  return '\uFEFF' + [Object.keys(rows[0]), ...rows.map(Object.values)]
    .map(row => row.map(cell).join(';')).join('\n') + '\n';
}

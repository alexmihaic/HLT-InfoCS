/**
 * MONEY-01 · «Comprobar el gasto». Construye el modelo neutro de TRUST-01 para una categoría del gasto funcional
 * a partir de los datos que la ficha incorpora. Se ejecuta en el navegador (renderCheck) y en las pruebas.
 * Solo muestra lo que InfoCs conserva: no hay fechas de consulta por fichero ni referencias a filas originales.
 */
import type { FigureCheck, TrustFact } from '../trust/model.ts';
import { formatCents, formatEuros, formatPercent, levelNames } from './spending.ts';

export interface SpendingCheckContext {
  code: string;
  name: string;
  classification: string;
  consulted: string;
  /** Distribuciones de InfoCs que se generan para este municipio. */
  exports: { label: string; href: string }[];
  year: {
    year: string; totalCents: number | null; population: number | null; populationSource: string | null;
    file: string; sha256: string; source: string;
  };
  item: { code: string; label: string; cents: number | null; parentCode: string | null; parentLabel: string | null; parentCents: number | null };
}

const fact = (label: string, value: string, extra: Partial<TrustFact> = {}): TrustFact => ({ label, value, ...extra });

export function spendingCheck(ctx: SpendingCheckContext): FigureCheck {
  const { year, item } = ctx;
  const level = levelNames[item.code.length - 1];
  const share = item.cents !== null && year.totalCents !== null && year.totalCents > 0 ? 100 * item.cents / year.totalCents : null;
  const perResident = item.cents !== null && year.population ? item.cents / 100 / year.population : null;
  const parentShare = item.cents !== null && item.parentCents && item.parentCents > 0 && item.cents <= item.parentCents
    ? 100 * item.cents / item.parentCents : null;
  const published = item.cents !== null;
  const inputs: { label: string; value: string; organization: string }[] = [];
  const formulas: string[] = [];
  if (published && share !== null) {
    inputs.push({ label: 'Importe de la categoría', value: formatCents(item.cents!), organization: 'Ministerio de Hacienda · CONPREL' },
      { label: 'Gasto total liquidado', value: formatCents(year.totalCents!), organization: 'Ministerio de Hacienda · CONPREL' });
    formulas.push('Porcentaje = 100 × importe de la categoría / gasto total liquidado = ' + formatPercent(share) +
      '. Euros por cada 100 € = el mismo valor en euros.');
  }
  if (published && perResident !== null) {
    inputs.push({ label: 'Habitantes (padrón a 1 de enero de ' + year.year + ')', value: new Intl.NumberFormat('es-ES').format(year.population!),
      organization: 'INE · Padrón municipal' });
    formulas.push('Euros por habitante = importe / habitantes = ' + formatEuros(perResident));
  }
  if (parentShare !== null) {
    inputs.push({ label: 'Importe de su categoría superior', value: formatCents(item.parentCents!), organization: 'Ministerio de Hacienda · CONPREL' });
    formulas.push('Parte de la categoría superior = 100 × importe / importe de «' + item.parentLabel + '» = ' + formatPercent(parentShare));
  }
  const unit = published ? formatCents(item.cents!) + (item.cents === 0 ? ' (cero oficial)' : '') : 'Sin importe publicado';
  return {
    indicator: { id: 'gasto-funcional-' + item.code, name: `Gasto liquidado · ${level.toLowerCase()} ${item.code}: ${item.label}`,
      definition: 'Obligaciones reconocidas netas del presupuesto del ayuntamiento agrupadas por la clasificación por programas. Los niveles forman parte unos de otros: no se suman entre sí.' },
    subjects: [{
      role: null, municipality: { code: ctx.code, name: ctx.name }, period: year.year, periodKey: year.year, value: unit, raw: null,
      availability: { state: published ? 'directo' : 'ausente', label: published ? 'Dato oficial' : 'Sin importe publicado' },
      essential: [
        fact('Ejercicio', year.year), fact('Nivel', level), fact('Código y denominación oficial', item.code + ' · ' + item.label),
        ...(item.parentCode ? [fact('Categoría superior', item.parentCode + ' · ' + item.parentLabel)] : []),
        fact('Organismo responsable', 'Ministerio de Hacienda · CONPREL'),
        fact('Fichero CONPREL conservado', year.file, { href: year.source }),
        fact('Clasificación oficial', 'Orden EHA/3565/2008 · BOE', { href: ctx.classification }),
        ...ctx.exports.map(entry => fact('Distribución de InfoCs · ' + entry.label, 'JSON', { href: entry.href })),
        fact('Colección consultada', 'Conjunto consultado el ' + ctx.consulted,
          { note: 'Fecha de la colección de la fuente, no acreditada para este fichero ni para esta fila.' }),
      ],
      technical: [
        fact('SHA-256 del original', year.sha256, { note: 'Huella registrada por InfoCs al conservar el fichero. No es una verificación independiente realizada en el momento de la consulta.' }),
        ...(year.populationSource ? [fact('Padrón utilizado', 'Documentación del INE', { href: year.populationSource })] : []),
      ],
      warnings: published ? (item.cents === 0 ? ['Es un cero publicado por la fuente: no es un dato ausente.'] : [])
        : ['El fichero no recoge importe para esta categoría: no equivale a cero.'],
      missing: ['la fila original del fichero', 'la fecha de consulta del fichero'],
    }],
    derivation: formulas.length ? {
      summary: 'InfoCs calcula estos valores a partir del importe publicado y de los denominadores indicados; la fuente no los publica así.',
      formula: formulas.join(' · '), inputs,
      limitations: ['Los porcentajes no se renormalizan: la suma de un nivel puede diferir del gasto total liquidado.'],
    } : null,
    warnings: [], complete: false,
    reference: `InfoCs · gasto funcional · ${ctx.name.split('/')[0]} (${ctx.code}) · ${year.year} · ${item.code} ${item.label} · ${unit} · ${year.file} · SHA-256 ${year.sha256.slice(0, 12)}…`,
    links: [{ label: 'Clasificación oficial', href: ctx.classification }],
  };
}

import type { APIRoute } from 'astro';
import { municipalities, municipalityByCode } from '../../../../../lib/data/municipalities';
import { financeCsv, financeExport } from '../../../../../lib/data/municipalFinance';
import { hasLiquidation, liquidationExport } from '../../../../../lib/data/municipalLiquidation';

import { functionalSpendingExport, hasFunctionalSpending } from '../../../../../lib/data/municipalFunctionalSpending';

export function getStaticPaths() {
  return municipalities.flatMap(({ code }) => {
    const names = hasLiquidation(code) ? ['series', 'liquidacion'] : ['series'];
    if (hasFunctionalSpending(code)) names.push('gasto-funcional');
    return names.flatMap(name => ['csv', 'json'].map(format => ({
      params: { ine: code, archivo: name + '.' + format },
    })));
  });
}

export const GET: APIRoute = ({ params }) => {
  const municipality = municipalityByCode.get(params.ine ?? '');
  const match = /^(series|liquidacion|gasto-funcional)\.(csv|json)$/.exec(params.archivo ?? '');
  if (!municipality || !match) return new Response(null, { status: 404 });
  const [, name, format] = match;
  const dataset = name === 'liquidacion'
    ? liquidationExport(municipality.code, municipality.name)
    : name === 'gasto-funcional'
      ? functionalSpendingExport(municipality.code, municipality.name)
      : financeExport(municipality.code, municipality.name);
  if (!dataset) return new Response(null, { status: 404 });
  const csv = format === 'csv';
  return new Response(csv ? financeCsv(dataset) : JSON.stringify(dataset) + '\n', {
    headers: { 'Content-Type': csv ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8' },
  });
};

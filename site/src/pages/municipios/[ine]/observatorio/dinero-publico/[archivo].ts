
import type { APIRoute } from 'astro';
import { municipalities, municipalityByCode } from '../../../../../lib/data/municipalities';
import { financeCsv, financeExport } from '../../../../../lib/data/municipalFinance';

export function getStaticPaths() {
  return municipalities.flatMap(({ code }) => ['csv', 'json'].map(format => ({
    params: { ine: code, archivo: 'series.' + format },
  })));
}

export const GET: APIRoute = ({ params }) => {
  const municipality = municipalityByCode.get(params.ine ?? '');
  const csv = params.archivo === 'series.csv';
  if (!municipality || (!csv && params.archivo !== 'series.json')) return new Response(null, { status: 404 });
  const dataset = financeExport(municipality.code, municipality.name);
  return new Response(csv ? financeCsv(dataset) : JSON.stringify(dataset) + '\n', {
    headers: { 'Content-Type': csv ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8' },
  });
};

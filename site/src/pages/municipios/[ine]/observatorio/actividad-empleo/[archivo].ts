import type { APIRoute } from 'astro';
import { municipalities, municipalityByCode } from '../../../../../lib/data/municipalities';
import { financeCsv } from '../../../../../lib/data/municipalFinance';
import { employmentExport } from '../../../../../lib/data/municipalEmployment';

export function getStaticPaths() {
  return municipalities.flatMap(({ code }) => ['series.csv', 'series.json'].map(archivo => ({
    params: { ine: code, archivo },
  })));
}

export const GET: APIRoute = ({ params }) => {
  const municipality = municipalityByCode.get(params.ine ?? '');
  const csv = params.archivo === 'series.csv';
  if (!municipality || (!csv && params.archivo !== 'series.json')) return new Response(null, { status: 404 });
  const dataset = employmentExport(municipality.code, municipality.name);
  return new Response(csv ? financeCsv(dataset) : JSON.stringify(dataset) + '\n', {
    headers: { 'Content-Type': csv ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8' },
  });
};

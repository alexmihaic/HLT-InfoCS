import type { APIRoute } from 'astro';
import { municipalities, municipalityByCode } from '../../../../lib/data/municipalities';
import { municipalCsv, municipalExport } from '../../../../lib/data/observatorio';

export function getStaticPaths() {
  return municipalities.flatMap(({ code }) => ['csv', 'json'].map(format => ({
    params: { ine: code, archivo: `series.${format}` },
  })));
}

export const GET: APIRoute = ({ params }) => {
  const municipality = municipalityByCode.get(params.ine ?? '');
  const csv = params.archivo === 'series.csv';
  if (!municipality || (!csv && params.archivo !== 'series.json')) return new Response(null, { status: 404 });
  const data = municipalExport(municipality.code, municipality.name);
  return new Response(csv ? municipalCsv(data) : JSON.stringify(data) + '\n', {
    headers: { 'Content-Type': csv ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8' },
  });
};

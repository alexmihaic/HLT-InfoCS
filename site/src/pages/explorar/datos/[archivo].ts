import type { APIRoute, GetStaticPaths } from 'astro';
import { catalogIndicators, statistics } from '../../../lib/catalog';
import { municipalities } from '../../../lib/data/municipalities';
import { buildBulk } from '../../../lib/explore/bulk';

/** EXPLORE-01 · Un fichero por indicador con los 135 municipios, generado por el motor de DATA-01. */
export const getStaticPaths: GetStaticPaths = () => catalogIndicators.map(({ id }) => ({ params: { archivo: id + '.json' }, props: { id } }));

export const GET: APIRoute = ({ props }) => {
  const def = catalogIndicators.find(item => item.id === props.id)!;
  const file = buildBulk(def, municipalities, code => {
    const series = statistics.series(def.id, code, { includeUnpublished: true });
    return series.ok ? series.data.observations : [];
  });
  return new Response(JSON.stringify(file), { headers: { 'Content-Type': 'application/json; charset=utf-8' } });
};

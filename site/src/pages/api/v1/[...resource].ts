import type { APIRoute, GetStaticPaths } from 'astro';
import { apiResources } from '../../../lib/open/contract';

/** OPEN-01 · API estática v1: cada recurso se genera en la compilación como un fichero. */
export const getStaticPaths: GetStaticPaths = () => apiResources().map(resource => ({ params: { resource: resource.path }, props: { path: resource.path } }));

export const GET: APIRoute = ({ props }) => {
  const resource = apiResources().find(item => item.path === props.path)!;
  return new Response(resource.body(), { headers: { 'Content-Type': resource.type + '; charset=utf-8' } });
};

import type { APIRoute } from 'astro';
import { staticCatalog } from '../../lib/catalog';

export const GET: APIRoute = () => new Response(JSON.stringify(staticCatalog()) + '\n', {
  headers: { 'Content-Type': 'application/json; charset=utf-8' },
});

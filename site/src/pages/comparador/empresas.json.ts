import type { APIRoute } from 'astro';
import { fullDirceDataset } from '../../lib/data/comparison';

export const GET: APIRoute = () => Response.json(fullDirceDataset());

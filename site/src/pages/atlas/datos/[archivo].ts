import type { APIRoute, GetStaticPaths } from 'astro';
import { atlasDataset, atlasIndicators } from '../../../lib/data/atlas';

export const getStaticPaths: GetStaticPaths = () => atlasIndicators.map(({ id }) => ({
  params: { archivo: id + '.json' }, props: { id },
}));

export const GET: APIRoute = ({ props }) => Response.json(atlasDataset(props.id));

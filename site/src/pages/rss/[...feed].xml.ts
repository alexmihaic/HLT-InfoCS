import type { APIRoute, GetStaticPaths } from 'astro';
import { loadPortalData } from '../../lib/data';
import { buildFollowCatalog } from '../../lib/presentation/followCatalog';
import { statisticalGroups } from '../../lib/statisticalChanges/history';
import { buildStatisticalFeeds } from '../../lib/statisticalChanges/rss';
import { RSS_MEDIA_TYPE, buildPublicFeeds } from '../../lib/presentation/rss';

export const getStaticPaths: GetStaticPaths = async () => {
  const site = new URL(import.meta.env.SITE);
  const catalog = buildFollowCatalog(await loadPortalData());
  return [...buildPublicFeeds(catalog, site), ...buildStatisticalFeeds(statisticalGroups, site)].map(({ path, xml }) => ({
    params: { feed: path.slice('/rss/'.length, -'.xml'.length) },
    props: { xml },
  }));
};

export const GET: APIRoute = ({ props }) =>
  new Response(props.xml, { headers: { 'Content-Type': RSS_MEDIA_TYPE } });

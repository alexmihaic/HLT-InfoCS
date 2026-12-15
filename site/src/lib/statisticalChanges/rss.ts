import { municipalities } from '../data/municipalities.ts';
import { STATISTICS_FEED, statisticalMunicipalityFeed } from '../presentation/followPaths.ts';
import { RSS_LIMIT, escapeXml } from '../presentation/rss.ts';
import { statisticsPeriod } from '../presentation/statistics.ts';
import { describeObservation, short } from '../query/answer.ts';
import { changeLabels, type ChangeKind, type StatisticalChange } from './model.ts';
import type { IndicatorDef } from '../catalog/types.ts';

/** Estructura mínima de un grupo de novedades estadísticas (la misma que produce history.ts). */
export interface FeedGroup {
  id: string;
  def: IndicatorDef;
  period: string;
  kind: ChangeKind;
  entries: readonly { town: { code: string; name: string }; event: StatisticalChange }[];
  later: { incorporatedAt: string };
}

const detailPath = (id: string, code?: string) => '/cambios/estadisticas/' + id + '/' + (code ? '#municipio-' + code : '');
const byIncorporation = (a: FeedGroup, b: FeedGroup) =>
  Date.parse(b.later.incorporatedAt) - Date.parse(a.later.incorporatedAt) || a.id.localeCompare(b.id);

function xml(channel: { path: string; title: string; description: string; link: string }, groups: readonly FeedGroup[],
  site: URL, town?: { code: string; name: string }, total = 0): string {
  const absolute = (path: string) => escapeXml(new URL(path, site).href);
  const items = groups.slice(0, RSS_LIMIT).map(group => {
    const { def, kind, period, entries } = group;
    const own = town ? entries.find(entry => entry.town.code === town.code) : undefined;
    const label = changeLabels[kind] + ' · ' + def.name + ' · ' + statisticsPeriod(period);
    const coverage = entries.length + (entries.length === 1 ? ' municipio' : ' municipios') + ' de ' + total +
      ' con cambios en esta edición de InfoCS.';
    const detail = own ? ' Cifra en ' + short(own.town.name) + ': ' + describeObservation(own.event.after, def).text + '.' : '';
    return '<item><title>' + escapeXml(label) + '</title>'
      + '<link>' + absolute(detailPath(group.id, town?.code)) + '</link>'
      + '<guid isPermaLink="false">' + escapeXml('infocs:stats:' + group.id + (town ? ':' + town.code : '')) + '</guid>'
      + '<pubDate>' + new Date(group.later.incorporatedAt).toUTCString() + '</pubDate>'
      + '<category>' + escapeXml(changeLabels[kind]) + '</category>'
      + '<description>' + escapeXml('Indicador: ' + def.name + '. Periodo: ' + statisticsPeriod(period) + '. Tipo de novedad: '
        + changeLabels[kind] + '. Cobertura: ' + coverage + detail + ' La fecha es la de incorporación a InfoCS, no la de publicación oficial.')
      + '</description></item>';
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>'
    + '<title>' + escapeXml(channel.title) + '</title>'
    + '<link>' + absolute(channel.link) + '</link>'
    + '<description>' + escapeXml(channel.description) + '</description>'
    + '<language>es-ES</language>'
    + '<atom:link href="' + absolute(channel.path) + '" rel="self" type="application/rss+xml"/>'
    + items.join('\n') + '</channel></rss>\n';
}

/** Canal provincial y un canal por municipio del catálogo INE. Un elemento por grupo: edición, indicador, periodo y tipo. */
export function buildStatisticalFeeds(groups: readonly FeedGroup[], site: URL): { path: string; xml: string }[] {
  const sorted = [...groups].sort(byIncorporation);
  const note = ' Novedades entre ediciones estadísticas de InfoCS.';
  return [
    { path: STATISTICS_FEED, xml: xml({ path: STATISTICS_FEED, title: 'InfoCS · Novedades estadísticas', link: '/cambios/?ambito=estadisticas#estadisticas',
      description: 'Novedades estadísticas de la provincia de Castellón.' + note }, sorted, site, undefined, municipalities.length) },
    ...municipalities.map(town => {
      const path = statisticalMunicipalityFeed(town.code);
      return { path, xml: xml({ path, title: 'InfoCS · Estadísticas de ' + short(town.name),
        link: '/cambios/?ambito=estadisticas&municipio=' + town.code + '#estadisticas',
        description: 'Novedades estadísticas con cifras para ' + short(town.name) + '.' + note },
      sorted.filter(group => group.entries.some(entry => entry.town.code === town.code)), site, town, municipalities.length) };
    }),
  ];
}

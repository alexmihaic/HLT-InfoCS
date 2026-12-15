import type { FollowCatalog, FollowEvent, FollowRecord } from './followCatalog';
import { INCORPORATIONS_FEED, UPDATES_FEED, municipalityFeed, recordFeed } from './followPaths.ts';
import { municipalityPath } from './municipalityIdentity.ts';

export const RSS_MEDIA_TYPE = 'application/rss+xml; charset=utf-8';
export const RSS_LIMIT = 50;
const EVENT_SCOPE = 'Las fechas del canal corresponden a observaciones de InfoCS.';

interface Channel {
  path: string;
  title: string;
  description: string;
  link: string;
  events: readonly FollowEvent[];
}

const xmlEntities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
export function escapeXml(text: string): string {
  return Array.from(text, character => {
    const code = character.codePointAt(0)!;
    if (code !== 9 && code !== 10 && code !== 13 &&
      !(code >= 0x20 && code <= 0xd7ff) && !(code >= 0xe000 && code <= 0xfffd) && code < 0x10000) return '\uFFFD';
    return xmlEntities[character] ?? character;
  }).join('');
}

function byObservedTime(left: FollowEvent, right: FollowEvent): number {
  return Date.parse(right.observedAt) - Date.parse(left.observedAt) || left.id.localeCompare(right.id);
}

function rssXml(channel: Channel, records: ReadonlyMap<string, FollowRecord>, site: URL): string {
  const absolute = (path: string) => escapeXml(new URL(path, site).href);
  const items = channel.events.slice(0, RSS_LIMIT).map(event => {
    const record = records.get(event.slug);
    if (!record) throw new Error('Un evento RSS no tiene ficha pública.');
    const kind = event.kind === 'create' ? 'Incorporación' : 'Actualización';
    return '<item><title>' + escapeXml(kind + ' · ' + record.title) + '</title>'
      + '<link>' + absolute('/registro/' + record.slug + '/') + '</link>'
      + '<guid isPermaLink="false">' + escapeXml('infocs:event:' + event.id) + '</guid>'
      + '<pubDate>' + new Date(event.observedAt).toUTCString() + '</pubDate>'
      + '<description>' + escapeXml(record.source + ' · ' + event.description) + '</description></item>';
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>'
    + '<title>' + escapeXml(channel.title) + '</title>'
    + '<link>' + absolute(channel.link) + '</link>'
    + '<description>' + escapeXml(channel.description + ' ' + EVENT_SCOPE) + '</description>'
    + '<language>es-ES</language>'
    + '<atom:link href="' + absolute(channel.path) + '" rel="self" type="application/rss+xml"/>'
    + items.join('\n') + '</channel></rss>\n';
}

export function buildPublicFeeds(catalog: FollowCatalog, site: URL): { path: string; xml: string }[] {
  const records = new Map(catalog.records.map(record => [record.slug, record]));
  const events = [...catalog.events].sort(byObservedTime);
  const byRecord = new Map<string, FollowEvent[]>();
  const byMunicipality = new Map<string, FollowEvent[]>();
  for (const event of events) {
    const record = records.get(event.slug);
    if (!record) throw new Error('Un evento RSS no tiene ficha pública.');
    const recordEvents = byRecord.get(event.slug) ?? [];
    recordEvents.push(event);
    byRecord.set(event.slug, recordEvents);
    if (record.municipality) {
      const municipalEvents = byMunicipality.get(record.municipality) ?? [];
      municipalEvents.push(event);
      byMunicipality.set(record.municipality, municipalEvents);
    }
  }

  const channels: Channel[] = [
    { path: INCORPORATIONS_FEED, title: 'InfoCS · Incorporaciones', link: '/cambios/',
      description: 'Publicaciones incorporadas al portal.', events: events.filter(event => event.kind === 'create') },
    { path: UPDATES_FEED, title: 'InfoCS · Cambios observados', link: '/cambios/',
      description: 'Actualizaciones observadas en publicaciones ya registradas.', events: events.filter(event => event.kind === 'update') },
    ...catalog.municipalities.map(municipality => ({
      path: municipalityFeed(municipality.code),
      title: 'InfoCS · ' + municipality.name,
      link: municipalityPath(municipality.code),
      description: 'Publicaciones BOE con ayuntamiento convocante acreditado para el municipio.',
      events: byMunicipality.get(municipality.code) ?? [],
    })),
    ...catalog.records.map(record => ({
      path: recordFeed(record.slug),
      title: 'InfoCS · ' + record.title,
      link: '/registro/' + record.slug + '/',
      description: 'Incorporación y actualizaciones observadas en esta publicación.',
      events: byRecord.get(record.slug) ?? [],
    })),
  ];
  return channels.map(channel => ({ path: channel.path, xml: rssXml(channel, records, site) }));
}

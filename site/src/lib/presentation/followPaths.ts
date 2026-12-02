export const FOLLOW_PAGE = '/seguimiento/';
export const INCORPORATIONS_FEED = '/rss/incorporaciones.xml';
export const UPDATES_FEED = '/rss/cambios.xml';

export function recordFeed(slug: string): string {
  return '/rss/publicaciones/' + slug + '.xml';
}

export function municipalityFeed(code: string): string {
  return '/rss/municipios/' + code + '.xml';
}

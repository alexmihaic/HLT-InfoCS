export const FOLLOW_PAGE = '/seguimiento/';
export const INCORPORATIONS_FEED = '/rss/incorporaciones.xml';
export const UPDATES_FEED = '/rss/cambios.xml';
export const STATISTICS_FEED = '/rss/estadisticas.xml';

export function recordFeed(slug: string): string {
  return '/rss/publicaciones/' + slug + '.xml';
}

export function municipalityFeed(code: string): string {
  return '/rss/municipios/' + code + '.xml';
}

export function statisticalMunicipalityFeed(code: string): string {
  return '/rss/estadisticas/municipios/' + code + '.xml';
}

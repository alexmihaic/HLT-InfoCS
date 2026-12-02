import { entityQuery } from './municipalityIdentity.ts';

export interface SearchEntity {
  readonly kind: 'municipio' | 'organismo';
  readonly name: string;
  readonly code?: string;
  readonly href: string;
  readonly terms: readonly string[];
}

export interface SearchCatalog {
  readonly entities: readonly SearchEntity[];
  readonly municipalActivity: Readonly<Record<string, number>>;
}

/** Keep ambiguous exact matches distinct. Normalized matches remain inside their own entity type. */
export function searchEntities(entities: readonly SearchEntity[], query: string): SearchEntity[] {
  const key = entityQuery(query);
  if (!key) return [];
  const words = key.split(' ');
  const matches = entities.flatMap(entity => {
    const terms = entity.terms.map(entityQuery);
    if (terms.includes(key)) return [{ entity, rank: 0 }];
    return key.length > 1 && terms.some(term => words.every(word =>
      term.split(' ').some(part => part.startsWith(word))))
      ? [{ entity, rank: 1 }] : [];
  });
  return matches.sort((a, b) => a.rank - b.rank || a.entity.name.localeCompare(b.entity.name, 'es'))
    .map(match => match.entity);
}

export function publicationCode(query: string): string | null {
  const value = query.trim().toUpperCase();
  return /^(?:\d{6}|(?:BOE|DOGV)-[A-Z]-\d{4}-\d+|CVE[-:.]?[A-Z0-9][A-Z0-9:.-]+)$/u.test(value) ? value : null;
}

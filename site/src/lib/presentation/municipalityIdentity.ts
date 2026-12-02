export const INE_MUNICIPALITY = /^12\d{3}$/u;

export interface Municipality {
  readonly code: string;
  readonly name: string;
  readonly variants: readonly string[];
}

export function municipalityPath(code: string): string {
  return '/municipios/' + code + '/';
}

/** Search keys only. They never establish identity or territorial scope. */
export function entityQuery(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('es')
    .replace(/['’]/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function municipalityTerms(municipality: Municipality): string[] {
  const terms = [municipality.code, municipality.name, ...municipality.variants];
  for (const variant of municipality.variants) {
    const [name, article] = variant.split(', ');
    if (article && /^(?:l'|el|la|els|les|los|las)$/iu.test(article)) {
      terms.push(name, article.endsWith("'") ? article + name : article + ' ' + name);
    }
  }
  return [...new Set(terms)];
}

export type ContextSelection<T> = { readonly kind: 'none' } | { readonly kind: 'invalid' }
  | { readonly kind: 'municipality'; readonly value: T };

export function readMunicipalContext<T extends { readonly code: string }>(
  params: URLSearchParams, catalog: readonly T[],
): ContextSelection<T> {
  const codes = params.getAll('municipio');
  if (codes.length === 0) return { kind: 'none' };
  const value = codes.length === 1 ? catalog.find(entry => entry.code === codes[0]) : undefined;
  return value ? { kind: 'municipality', value } : { kind: 'invalid' };
}

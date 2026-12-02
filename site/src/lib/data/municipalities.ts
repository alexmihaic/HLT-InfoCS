import reference from '../../../../config/entities/castellon.json' with { type: 'json' };
import { INE_MUNICIPALITY, type Municipality } from '../presentation/municipalityIdentity.ts';

export function validateMunicipalities(value: unknown, expectedCount: number): Municipality[] {
  if (!Array.isArray(value) || value.length !== expectedCount) throw new Error('Catálogo INE incompleto.');
  const seen = new Set<string>();
  return value.map(item => {
    const { code, official_name: name, official_variants: variants } = item ?? {};
    if (typeof code !== 'string' || !INE_MUNICIPALITY.test(code) || seen.has(code)
      || typeof name !== 'string' || !Array.isArray(variants)
      || variants.length === 0 || variants.some(variant => typeof variant !== 'string' || !variant.trim())
      || new Set(variants).size !== variants.length || name.split('/').map(part => part.trim()).join('/') !== variants.join('/')) {
      throw new Error('Entrada INE inválida o duplicada: ' + String(code));
    }
    seen.add(code);
    return { code, name, variants };
  }).sort((left, right) => left.name.localeCompare(right.name, 'es') || left.code.localeCompare(right.code));
}

if (reference.schema_version !== '1.0.0' || reference.province.code !== '12' || reference.source.expected_municipality_count !== 135) {
  throw new Error('Versión o alcance del catálogo INE inesperado.');
}

export const municipalities: readonly Municipality[] = validateMunicipalities(reference.municipalities, 135);
export const municipalityByCode = new Map(municipalities.map(entry => [entry.code, entry]));
export const municipalityReference = reference.source.canonical_source.url;
export const municipalityReferenceDate = reference.source.reference_date;

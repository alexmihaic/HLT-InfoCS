import { convokingMunicipalityMatch } from './territory.ts';
import type { Municipality } from './municipalityIdentity.ts';
import type { FrontendRecord } from '../data/types';

export interface MunicipalConvocation {
  readonly recordId: string;
  readonly municipalityCode: string;
  readonly role: 'convoca';
  readonly source: 'boe';
  readonly officialId: string;
  readonly officialUrl: string;
  readonly evidenceField: 'title';
  readonly evidenceLiteral: string;
  readonly rule: 'boe-official-title-v1';
}

/** H1.2 accepts only the BOE title evidence for an identified convocante. */
export function municipalConvocation(
  record: Pick<FrontendRecord, 'id' | 'officialId' | 'sourceId' | 'sourceUrl' | 'title' | 'territorialMatches'>,
  catalog: ReadonlyMap<string, Municipality>,
): MunicipalConvocation | null {
  const match = convokingMunicipalityMatch(record);
  if (!match || !record.officialId || !catalog.get(match.entityCode)?.variants.includes(match.matchedText)) return null;

  return {
    recordId: record.id,
    municipalityCode: match.entityCode,
    role: 'convoca',
    source: 'boe',
    officialId: record.officialId,
    officialUrl: record.sourceUrl,
    evidenceField: 'title',
    evidenceLiteral: 'Ayuntamiento de ' + match.matchedText,
    rule: 'boe-official-title-v1',
  };
}

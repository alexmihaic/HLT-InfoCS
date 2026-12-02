import { encodeRecordId } from '../data';
import { municipalities, municipalityByCode } from '../data/municipalities';
import type { PortalData } from '../data/types';
import { changeItems } from './changes';
import { sourceLabel } from './labels';
import { municipalConvocation } from './municipalActivity';

export interface FollowRecord {
  slug: string;
  title: string;
  source: string;
  municipality?: string;
}

export interface FollowMunicipality {
  code: string;
  name: string;
  coverage: number;
}

export interface FollowEvent {
  id: string;
  slug: string;
  kind: 'create' | 'update';
  observedAt: string;
  description: string;
}

export interface FollowCatalog {
  records: FollowRecord[];
  municipalities: FollowMunicipality[];
  events: FollowEvent[];
}

export function buildFollowCatalog(data: PortalData): FollowCatalog {
  const coverage = new Map<string, number>();
  const records = data.records.map(record => {
    const evidence = municipalConvocation(record, municipalityByCode);
    const municipality = evidence?.municipalityCode;
    if (municipality) coverage.set(municipality, (coverage.get(municipality) ?? 0) + 1);
    return {
      slug: encodeRecordId(record.id),
      title: record.title,
      source: sourceLabel(record.sourceId, data.sources),
      ...(municipality ? { municipality } : {}),
    };
  });

  return {
    records,
    municipalities: municipalities.map(({ code, name }) => ({ code, name, coverage: coverage.get(code) ?? 0 })),
    events: changeItems(data).map(item => ({
      id: item.eventId,
      slug: item.recordSlug,
      kind: item.typeLabel === 'Incorporación' ? 'create' : 'update',
      observedAt: item.observedAt,
      description: item.description,
    })),
  };
}

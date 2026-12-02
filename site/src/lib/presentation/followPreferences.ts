import { INE_MUNICIPALITY } from './municipalityIdentity.ts';

export const FOLLOW_KEY = 'infocs-follow-v1';
export const VISIT_KEY = 'infocs-follow-visit-v1';
export const TAB_KEY = 'infocs-follow-tab-v1';
export const MAX_BACKUP_BYTES = 256 * 1024;
const MAX_RECORDS = 1000;
const MAX_MUNICIPALITIES = 135;

export type FollowKind = 'records' | 'municipalities';
export interface FollowPreferences {
  version: 1;
  records: string[];
  municipalities: string[];
}

export function emptyPreferences(): FollowPreferences {
  return { version: 1, records: [], municipalities: [] };
}

function validKey(kind: FollowKind, value: string): boolean {
  return kind === 'municipalities' ? INE_MUNICIPALITY.test(value) : /^r-(?:[a-f0-9]{2}){1,160}$/u.test(value);
}

export function parsePreferences(value: string): FollowPreferences {
  if (new TextEncoder().encode(value).length > MAX_BACKUP_BYTES) throw new Error('El archivo de seguimiento supera 256 KiB.');
  let document: unknown;
  try {
    document = JSON.parse(value);
  } catch {
    throw new Error('El archivo no contiene un JSON válido.');
  }
  if (document === null || typeof document !== 'object' || Array.isArray(document)) {
    throw new Error('El archivo no tiene el formato de seguimiento de InfoCS.');
  }
  const input = document as Record<string, unknown>;
  if (input.version !== 1 || Object.keys(input).some(key => !['version', 'records', 'municipalities'].includes(key))) {
    throw new Error('La versión del archivo de seguimiento no es compatible.');
  }
  const result = emptyPreferences();
  for (const kind of ['records', 'municipalities'] as const) {
    const values = input[kind];
    const limit = kind === 'records' ? MAX_RECORDS : MAX_MUNICIPALITIES;
    if (!Array.isArray(values) || values.length > limit
      || values.some(value => typeof value !== 'string' || !validKey(kind, value))) {
      throw new Error('El archivo contiene identificadores no válidos o supera el límite de elementos.');
    }
    result[kind] = [...new Set(values)];
  }
  return result;
}

export function serializePreferences(preferences: FollowPreferences): string {
  const serialized = JSON.stringify(preferences);
  parsePreferences(serialized);
  return serialized;
}

export function mergePreferences(current: FollowPreferences, imported: FollowPreferences): FollowPreferences {
  return parsePreferences(JSON.stringify({
    version: 1,
    records: [...new Set([...current.records, ...imported.records])],
    municipalities: [...new Set([...current.municipalities, ...imported.municipalities])],
  }));
}

export function togglePreference(current: FollowPreferences, kind: FollowKind, key: string): FollowPreferences {
  if (!validKey(kind, key)) throw new Error('Identificador de seguimiento no válido.');
  return {
    ...current,
    [kind]: current[kind].includes(key) ? current[kind].filter(item => item !== key) : [...current[kind], key],
  };
}

export interface VisitReference {
  since: number | null;
  openedAt: number;
}

export function parseVisit(value: string | null, now: number): number | null {
  if (value === null || !/^[1-9]\d*$/u.test(value)) return null;
  const time = Number(value);
  return Number.isSafeInteger(time) && time <= now ? time : null;
}

export function beginVisit(local: Storage, session: Storage | null, now: number): VisitReference {
  const since = parseVisit(local.getItem(VISIT_KEY), now);
  if (!session) return { since, openedAt: now };
  try {
    const raw = session.getItem(TAB_KEY);
    if (raw !== null) {
      const match = /^(none|[1-9]\d*):([1-9]\d*)$/u.exec(raw);
      const openedAt = parseVisit(match?.[2] ?? null, now);
      const reference = parseVisit(match?.[1] ?? null, now);
      if (openedAt !== null && (match?.[1] === 'none' || (reference !== null && reference <= openedAt))) {
        return { since: reference, openedAt };
      }
    }
    session.setItem(TAB_KEY, (since ?? 'none') + ':' + now);
  } catch {
    // When the tab cannot retain its baseline, leave the prior visit intact.
    return { since, openedAt: now };
  }
  local.setItem(VISIT_KEY, String(now));
  return { since, openedAt: now };
}

export function markVisited(local: Storage, session: Storage | null, now: number): VisitReference {
  local.setItem(VISIT_KEY, String(now));
  try {
    session?.setItem(TAB_KEY, now + ':' + now);
  } catch {
    // The local checkpoint still persists for the next load.
  }
  return { since: now, openedAt: now };
}

export function isNewObservation(observedAt: string, since: number | null): boolean {
  return since !== null && Date.parse(observedAt) > since;
}

export function followsRecord(preferences: FollowPreferences, record: { slug: string; municipality?: string }): boolean {
  return preferences.records.includes(record.slug)
    || (record.municipality !== undefined && preferences.municipalities.includes(record.municipality));
}

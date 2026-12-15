import raw from '../../data/statistical-history.jsonl?raw';
import { catalogIndicators } from '../catalog/index.ts';
import { municipalities } from '../data/municipalities';
import { groupStatisticalChanges, type EditionRef, type StatisticalChange } from './model';

const [header, ...records] = raw.trimEnd().split('\n');
const metadata: { version: number; editions: EditionRef[]; baselines: EditionRef[] } = JSON.parse(header);
if (metadata.version !== 1) throw new Error('Versión inesperada del historial estadístico.');
export const statisticalBaselines = metadata.baselines;
export const statisticalEditions = new Map(metadata.editions.map(edition => [edition.id, edition]));
const changes: StatisticalChange[] = records.map(record => JSON.parse(record));
const definitions = new Map(catalogIndicators.map(def => [def.id, def]));

export const statisticalGroups = groupStatisticalChanges(changes).map(group => {
  const { indicator, edition, previousEdition, period, kind } = group.events[0];
  const def = definitions.get(indicator);
  const later = statisticalEditions.get(edition), earlier = statisticalEditions.get(previousEdition);
  if (!def || !later || !earlier) throw new Error('Falta el indicador o una edición de ' + group.id);
  const byTown = new Map(group.events.map(event => [event.municipality, event]));
  const entries = municipalities.flatMap(town => {
    const event = byTown.get(town.code);
    return event ? [{ town, event }] : [];
  });
  if (entries.length !== group.events.length) throw new Error('Municipio inválido o duplicado en ' + group.id);
  return { id: group.id, def, period, kind, entries, later, earlier };
});

export const statisticalChangesPath = (code?: string) =>
  '/cambios/?ambito=estadisticas' + (code ? '&municipio=' + code : '') + '#estadisticas';
export const statisticalGroupPath = (id: string, code?: string) =>
  '/cambios/estadisticas/' + id + '/' + (code ? '#municipio-' + code : '');

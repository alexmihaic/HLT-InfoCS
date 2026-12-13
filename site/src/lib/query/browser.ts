/**
 * QUERY-01 · Motor de DATA-01 en el navegador. Usa el catálogo estático y descarga, solo cuando una consulta
 * lo necesita, los ficheros municipales ya publicados (/municipios/{ine}/observatorio/…). Los ficheros se
 * reutilizan entre consultas mediante una caché en memoria; las series no se incluyen en el JavaScript inicial.
 */
import { fromDebt, fromEmployment, fromFunctional, fromHousing, fromLiquidation, fromM17 } from '../catalog/convert.ts';
import { createStatistics } from '../catalog/engine.ts';
import type { CatalogFamily, DataProvider, IndicatorDef, Municipality, Observation } from '../catalog/types.ts';

export interface StaticCatalog {
  schema_version: string;
  municipalities: { count: number; list: Municipality[] };
  families: CatalogFamily[];
  indicators: IndicatorDef[];
}
/** Devuelve el JSON del recurso o null si no existe (404: el municipio no figura en esa distribución). */
export type FetchJson = (url: string) => Promise<unknown | null>;

export const catalogUrl = '/catalogo/indicadores.json';

export function createBrowserStatistics(catalog: StaticCatalog, fetchJson: FetchJson) {
  const byId = new Map(catalog.indicators.map(def => [def.id, def]));
  const rows = new Map<string, readonly Observation[]>();
  const files = new Map<string, Promise<unknown | null>>();
  const fileCount = { requested: 0, reused: 0 };

  const provider: DataProvider = {
    read(id, code) {
      const hit = rows.get(id + '|' + code);
      if (!hit) throw new Error(`Datos sin cargar: ${id} ${code}`);
      return hit;
    },
  };
  const statistics = createStatistics({ municipalities: catalog.municipalities.list, indicators: catalog.indicators, provider });

  function convert(def: IndicatorDef, code: string, data: unknown): readonly Observation[] {
    const edition = def.edition.label;
    switch (def.edition.family) {
      case 'observatorio-m17': return fromM17(code, def.id, data as never, edition, def.organization);
      case 'actividad-empleo': return fromEmployment(code, def.id, data as never, edition);
      case 'vivienda': return fromHousing(code, def.id, data as never, edition);
      case 'deuda-hacienda': return fromDebt(code, def.id, data as never, edition);
      case 'liquidaciones-conprel': return fromLiquidation(code, def.id, data as never, edition, def.periods);
      case 'gasto-funcional-conprel':
        return fromFunctional(code, def.id, def.id.replace('gasto-funcional-', ''), data as never, edition, def.periods);
      default: throw new Error('Familia de datos desconocida: ' + def.edition.family);
    }
  }

  async function ensure(indicators: readonly string[], municipalities: readonly string[]): Promise<void> {
    const jobs: Promise<void>[] = [];
    for (const id of indicators) {
      const def = byId.get(id);
      if (!def) continue;
      const template = def.distributions.find(d => d.path.includes('{ine}') && d.formats.includes('json'));
      if (!template) throw new Error('El indicador no tiene una distribución municipal: ' + id);
      for (const code of municipalities) {
        if (rows.has(id + '|' + code)) continue;
        const url = template.path.replace('{ine}', code) + 'json';
        let file = files.get(url);
        if (file) fileCount.reused++;
        else {
          fileCount.requested++;
          // Una descarga fallida no se conserva: la siguiente consulta vuelve a intentarla.
          const pending = fetchJson(url);
          files.set(url, file = pending);
          pending.catch(() => { if (files.get(url) === pending) files.delete(url); });
        }
        jobs.push(file.then(data => { rows.set(id + '|' + code, convert(def, code, data)); }));
      }
    }
    await Promise.all(jobs);
  }

  return { statistics, ensure, fileCount, loadedFiles: () => [...files.keys()] };
}

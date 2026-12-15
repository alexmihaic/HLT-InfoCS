// Proyecta un árbol aprobado con los mismos adaptadores DATA-01 que usa el portal.
// Cada edición se lee en un proceso propio para aislar la caché de módulos de Node.
import { execFileSync } from 'node:child_process';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import { installViteImports } from './ts-loader.mjs';
import registry from './statistical-editions.json' with { type: 'json' };

const [commit, ...families] = process.argv.slice(2);
const workspace = fileURLToPath(new URL('../../', import.meta.url));
if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('Commit estadístico inválido');
installViteImports();
registerHooks({
  load(url, context, next) {
    const file = /\/(site\/src\/data\/[a-z-]+\.json|config\/entities\/castellon\.json)(\?raw)?$/.exec(url);
    if (!file) return next(url, context);
    const source = execFileSync('git', ['show', commit + ':' + file[1]], { cwd: workspace, encoding: 'utf8', maxBuffer: 16 * 1024 ** 2 });
    return file[2] ? { format: 'module', source: 'export default ' + JSON.stringify(source), shortCircuit: true }
      : { format: 'json', source, shortCircuit: true };
  },
});

const { catalogIndicators, statistics } = await import('../src/lib/catalog/index.ts');
const { municipalities } = await import('../src/lib/data/municipalities.ts');
const employment = families.includes('actividad-empleo')
  ? (await import('../src/data/actividad-empleo-municipal.json', { with: { type: 'json' } })).default : null;
const deploymentIndex = registry.deployments.findIndex(entry => entry.commit === commit);
const annotations = (registry.annotations ?? []).map(annotation => ({
  ...annotation, index: registry.deployments.findIndex(entry => entry.id === annotation.deployment),
}));
if (annotations.some(annotation => annotation.index < 0)) throw new Error('Evidencia asignada a un despliegue no registrado');
const observations = Object.fromEntries(families.map(family => [family, []]));
for (const def of catalogIndicators) {
  const rows = observations[def.edition.family];
  if (!rows || def.kind === 'derivado') continue;
  for (const { code } of municipalities) {
    // Esta proyección DATA-01 también emite celdas vacías para municipios ausentes de la distribución.
    // Un municipio sin entrada no aporta evidencia de disponibilidad ni de una retirada.
    if (def.edition.family === 'actividad-empleo' && !Object.hasOwn(employment.series[def.id].municipios, code)) continue;
    const series = statistics.series(def.id, code, { includeUnpublished: true });
    if (!series.ok) continue;
    for (const row of series.data.observations) {
      const acquired = registry.acquisitions[row.provenance.sha256];
      const breaks = def.discontinuities.filter(rule => rule.before <= row.period).map(rule => [rule.before, rule.kind]);
      const adrh = row.notes.find(note => note.startsWith('Método ADRH: ')) ?? '';
      const evidence = annotations.filter(item => item.family === def.edition.family && item.indicator === def.id && item.period === row.period &&
        (!item.municipality || item.municipality === code) && item.index <= deploymentIndex);
      const method = evidence.findLast(item => item.methodology);
      const coverage = evidence.find(item => item.coverage && item.index === deploymentIndex)?.coverage;
      // La regla editorial identifica el régimen del periodo; el cambio de original por sí solo conserva el régimen.
      rows.push({ ...row, method: JSON.stringify([def.comparability.group, row.provenance.organization, breaks, adrh, method?.methodology.id ?? '']),
        ...(method?.index === deploymentIndex ? { methodology: method.methodology } : {}),
        ...(coverage ? { coverage } : {}),
        provenance: acquired ? { ...row.provenance, consultedAt: acquired, consultedScope: 'fichero' } : row.provenance });
    }
  }
}
process.stdout.write(JSON.stringify(observations));

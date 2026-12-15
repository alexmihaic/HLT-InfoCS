// node scripts/statistical-history.mjs [--check] · requiere los commits publicados en el clon.
// Reconstruye el historial desde el registro de ediciones. Es determinista e idempotente:
// la salida solo depende del registro y de los blobs de los commits registrados.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { detectStatisticalChanges } from '../src/lib/statisticalChanges/model.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const projector = fileURLToPath(new URL('./project-statistical-edition.mjs', import.meta.url));
export const registryFile = new URL('./statistical-editions.json', import.meta.url);
export const historyFile = new URL('../src/data/statistical-history.jsonl', import.meta.url);
export const families = {
  'observatorio-m17': 'observatorio',
  'actividad-empleo': 'actividad-empleo-municipal',
  vivienda: 'vivienda-municipal',
  'deuda-hacienda': 'hacienda-deuda',
  'liquidaciones-conprel': 'liquidaciones-municipales',
  'gasto-funcional-conprel': 'gasto-funcional-municipal',
};
export const defaultGit = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const defaultProject = (commit, changed) => JSON.parse(execFileSync(process.execPath, [projector, commit, ...changed],
  { encoding: 'utf8', maxBuffer: 128 * 1024 ** 2 }));
export const deploymentEvidence = id => 'https://api.github.com/repos/alexmihaic/HLT-InfoCS/deployments/' + id + '/statuses';

/** Blobs de las proyecciones de familia en un commit. */
export const familyBlobs = (commit, git = defaultGit) => Object.fromEntries(Object.entries(families)
  .map(([family, file]) => [family, git('rev-parse', commit + ':site/src/data/' + file + '.json')]));

export function validateRegistry(registry) {
  for (const annotation of registry.annotations) {
    const { family, deployment, indicator, period, municipality, methodology, coverage } = annotation;
    const proof = methodology?.evidence ?? coverage?.evidence;
    if (!Object.hasOwn(families, family) || !registry.deployments.some(entry => entry.id === deployment) ||
        !indicator || !period || (municipality && !/^12\d{3}$/.test(municipality)) ||
        !proof?.startsWith('https://') || Boolean(methodology) === Boolean(coverage) ||
        (methodology && (!methodology.id || !methodology.description)) ||
        (coverage && (!municipality || !['ampliacion', 'reduccion'].includes(coverage.direction)))) {
      throw new Error('Evidencia estadística incompleta en el registro');
    }
  }
  let previousTime = 0;
  const seen = new Set();
  for (const { id, commit, incorporatedAt, families: declared } of registry.deployments) {
    if (!/^\d+$/.test(id) || !/^[a-f0-9]{40}$/.test(commit) || !(Date.parse(incorporatedAt) > previousTime) ||
        seen.has(id) || seen.has(commit) || (declared && !declared.every(family => Object.hasOwn(families, family)))) {
      throw new Error('El registro de despliegues no es válido, está duplicado o fuera de orden');
    }
    seen.add(id); seen.add(commit);
    previousTime = Date.parse(incorporatedAt);
  }
}

export function rebuildHistory(registry, { git = defaultGit, project = defaultProject } = {}) {
  validateRegistry(registry);
  const blobs = new Map();
  const editions = [];
  let previousCommit = null;
  for (const { id, commit, incorporatedAt, families: declared } of registry.deployments) {
    git('merge-base', '--is-ancestor', commit, 'origin/main');
    if (previousCommit) git('merge-base', '--is-ancestor', previousCommit, commit);
    previousCommit = commit;
    const current = familyBlobs(commit, git);
    const changed = Object.keys(families).filter(family => {
      const differs = current[family] !== blobs.get(family) ||
        registry.annotations.some(annotation => annotation.deployment === id && annotation.family === family);
      blobs.set(family, current[family]);
      return differs;
    });
    if (declared && JSON.stringify([...declared].sort()) !== JSON.stringify([...changed].sort())) {
      throw new Error('Las familias declaradas para ' + id + ' no coinciden con los datos del commit');
    }
    if (!changed.length) continue;
    const result = project(commit, changed);
    for (const family of changed) {
      editions.push({ id: id + '-' + family, family, incorporatedAt, status: 'published',
        evidence: deploymentEvidence(id), observations: result[family] });
    }
  }
  const history = detectStatisticalChanges(editions);
  const { events, ...metadata } = history;
  const body = [JSON.stringify({ version: 1, ...metadata }), ...events.map(event => JSON.stringify(event))].join('\n') + '\n';
  return { history, body };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const { history, body } = rebuildHistory(JSON.parse(readFileSync(registryFile, 'utf8')));
  if (process.argv.includes('--check')) {
    if (readFileSync(historyFile, 'utf8').replaceAll('\r\n', '\n') !== body) throw new Error('El historial versionado difiere de su reconstrucción');
  } else writeFileSync(historyFile, body);
  console.log(`${history.baselines.length} líneas base · ${history.events.length} eventos estadísticos`);
}

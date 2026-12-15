// node scripts/statistical-history.mjs [--check] · requiere los commits publicados en el clon.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import registry from './statistical-editions.json' with { type: 'json' };
import { detectStatisticalChanges } from '../src/lib/statisticalChanges/model.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const projector = fileURLToPath(new URL('./project-statistical-edition.mjs', import.meta.url));
const output = new URL('../src/data/statistical-history.jsonl', import.meta.url);
const families = {
  'observatorio-m17': 'observatorio',
  'actividad-empleo': 'actividad-empleo-municipal',
  vivienda: 'vivienda-municipal',
  'deuda-hacienda': 'hacienda-deuda',
  'liquidaciones-conprel': 'liquidaciones-municipales',
  'gasto-funcional-conprel': 'gasto-funcional-municipal',
};
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const blobs = new Map();
const editions = [];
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
let previousCommit = null;
for (const { id, commit, incorporatedAt } of registry.deployments) {
  if (!/^\d+$/.test(id) || !/^[a-f0-9]{40}$/.test(commit) || !(Date.parse(incorporatedAt) > previousTime)) {
    throw new Error('El registro de despliegues no es válido o está fuera de orden');
  }
  git('merge-base', '--is-ancestor', commit, 'origin/main');
  if (previousCommit) git('merge-base', '--is-ancestor', previousCommit, commit);
  previousCommit = commit;
  previousTime = Date.parse(incorporatedAt);
  const changed = Object.entries(families).filter(([family, file]) => {
    const blob = git('rev-parse', commit + ':site/src/data/' + file + '.json');
    const differs = blob !== blobs.get(family) ||
      registry.annotations.some(annotation => annotation.deployment === id && annotation.family === family);
    blobs.set(family, blob);
    return differs;
  }).map(([family]) => family);
  if (!changed.length) continue;
  const result = JSON.parse(execFileSync(process.execPath, [projector, commit, ...changed],
    { encoding: 'utf8', maxBuffer: 128 * 1024 ** 2 }));
  for (const family of changed) {
    editions.push({ id: id + '-' + family, family, incorporatedAt, status: 'published',
      evidence: 'https://api.github.com/repos/alexmihaic/HLT-InfoCS/deployments/' + id + '/statuses',
      observations: result[family] });
  }
}
const history = detectStatisticalChanges(editions);
const { events, ...metadata } = history;
const body = [JSON.stringify({ version: 1, ...metadata }), ...events.map(event => JSON.stringify(event))].join('\n') + '\n';
if (process.argv.includes('--check')) {
  if (readFileSync(output, 'utf8').replaceAll('\r\n', '\n') !== body) throw new Error('El historial versionado difiere de su reconstrucción');
} else writeFileSync(output, body);
console.log(`${history.baselines.length} líneas base · ${events.length} eventos estadísticos`);

// Registra una edición estadística ya publicada y regenera el historial.
//   node scripts/register-statistical-edition.mjs <id-despliegue> [--evidence archivo.json]
//        [--acquisition <sha256>=<fecha-iso>] [--dry-run]
// Sin --evidence consulta la API de GitHub (lectura) con `gh`. El archivo de evidencia tiene la forma
// { "deployment": {id, sha, environment}, "statuses": [{state, created_at}] }.
// No hace commit ni push: deja el registro y el JSONL para su revisión.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { defaultGit, familyBlobs, historyFile, rebuildHistory, registryFile } from './statistical-history.mjs';
import { evaluateDeployment, serializeRegistry } from './statistical-registry.mjs';

const args = process.argv.slice(2);
const id = args.find(arg => /^\d+$/.test(arg));
const option = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
if (!id) throw new Error('Uso: register-statistical-edition.mjs <id-despliegue> [--evidence archivo] [--acquisition sha=fecha] [--dry-run]');

const gh = path => JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8' }));
const evidenceFile = option('--evidence');
const source = evidenceFile ? JSON.parse(readFileSync(evidenceFile, 'utf8'))
  : { deployment: gh(`repos/alexmihaic/HLT-InfoCS/deployments/${id}`), statuses: gh(`repos/alexmihaic/HLT-InfoCS/deployments/${id}/statuses`) };
if (String(source.deployment.id) !== id) throw new Error('La evidencia no corresponde al despliegue indicado');

const original = readFileSync(registryFile, 'utf8');
const registry = JSON.parse(original);
const decision = evaluateDeployment({ registry, ...source, git: {
  isAncestor: (a, b) => { try { defaultGit('merge-base', '--is-ancestor', a, b); return true; } catch { return false; } },
  blobs: commit => familyBlobs(commit),
} });
console.log(`${decision.status}: ${decision.reason}`);
if (decision.status === 'rechazada') process.exit(1);
if (decision.status !== 'registrar') process.exit(0);

const next = { ...registry, deployments: [...registry.deployments, decision.entry], acquisitions: { ...registry.acquisitions } };
const acquisition = option('--acquisition');
if (acquisition) {
  const [sha, date] = acquisition.split('=');
  if (!/^[a-f0-9]{64}$/.test(sha) || !Number.isFinite(Date.parse(date))) throw new Error('Adquisición inválida');
  next.acquisitions[sha] = date;
}
const previousBody = readFileSync(historyFile, 'utf8');
// El proyector lee el registro desde disco; si la regeneración falla se restaura el original.
writeFileSync(registryFile, serializeRegistry(next));
try {
  const { history, body } = rebuildHistory(next);
  const mine = history.events.filter(event => event.edition.startsWith(id + '-'));
  const counts = {};
  for (const event of mine) { const key = event.edition.slice(id.length + 1) + ' · ' + event.kind; counts[key] = (counts[key] ?? 0) + 1; }
  console.log(`Edición ${id} (${decision.entry.incorporatedAt}) · familias: ${decision.families.join(', ')} · ${mine.length} eventos`, counts);
  if (!mine.length) console.log('Aviso: no hay diferencias estadísticas respecto a la edición anterior (revisa antes de confirmar el registro).');
  if (args.includes('--dry-run')) { writeFileSync(registryFile, original); console.log('Simulación: no se ha modificado ningún archivo.'); }
  else writeFileSync(historyFile, body);
} catch (error) {
  writeFileSync(registryFile, original);
  writeFileSync(historyFile, previousBody);
  throw error;
}

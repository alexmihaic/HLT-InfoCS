// Evaluación pura de una edición estadística candidata a registrarse. No toca disco ni red.
import { families, deploymentEvidence, familyBlobs } from './statistical-history.mjs';

/** Mismo formato que el registro existente: una línea por despliegue. */
export function serializeRegistry(registry) {
  const entry = ({ id, commit, incorporatedAt, families: declared }) => '    { ' + [
    `"id": ${JSON.stringify(id)}`, `"commit": ${JSON.stringify(commit)}`, `"incorporatedAt": ${JSON.stringify(incorporatedAt)}`,
    ...(declared ? [`"families": ${JSON.stringify(declared)}`] : [])].join(', ') + ' }';
  const acquisitions = Object.entries(registry.acquisitions).map(([sha, date]) => `    ${JSON.stringify(sha)}: ${JSON.stringify(date)}`);
  return '{\n  "deployments": [\n' + registry.deployments.map(entry).join(',\n') + '\n  ],\n' +
    '  "acquisitions": {' + (acquisitions.length ? '\n' + acquisitions.join(',\n') + '\n  ' : '') + '},\n' +
    '  "annotations": ' + (registry.annotations.length ? JSON.stringify(registry.annotations, null, 2).replaceAll('\n', '\n  ') : '[]') + '\n}\n';
}

/**
 * Decide si un despliegue de GitHub Pages constituye una edición estadística registrable.
 * deployment: { id, sha, environment } · statuses: lista de estados de la API de despliegues.
 * git: { isAncestor(a, b), blobs(commit) } · devuelve { status, reason, entry? }.
 * Estados: registrar | ya-registrada | tecnica | rechazada.
 */
export function evaluateDeployment({ registry, deployment, statuses, git }) {
  const reject = reason => ({ status: 'rechazada', reason });
  const id = String(deployment.id), commit = deployment.sha;
  if (!/^\d+$/.test(id) || !/^[a-f0-9]{40}$/.test(commit ?? '')) return reject('Despliegue o commit con formato inválido');
  const existing = registry.deployments.find(entry => entry.id === id || entry.commit === commit);
  if (existing) {
    return existing.id === id && existing.commit === commit
      ? { status: 'ya-registrada', reason: 'La edición ya consta en el registro; no se modifica nada.' }
      : reject('El despliegue o el commit ya constan con otra pareja en el registro');
  }
  if (deployment.environment !== 'github-pages') return reject('El despliegue no corresponde a GitHub Pages');
  const successes = statuses.filter(status => status.state === 'success')
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  if (!successes.length) {
    const last = [...statuses].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0]?.state ?? 'sin estados';
    return reject('Despliegue no satisfactorio (último estado: ' + last + ')');
  }
  if (statuses.some(status => ['failure', 'error'].includes(status.state))) return reject('El despliegue registra un estado de error');
  const incorporatedAt = new Date(Date.parse(successes[0].created_at)).toISOString().replace('.000Z', 'Z');
  if (!git.isAncestor(commit, 'origin/main')) return reject('El commit no está en origin/main');
  const last = registry.deployments.at(-1);
  if (last && (!git.isAncestor(last.commit, commit) || !(Date.parse(incorporatedAt) > Date.parse(last.incorporatedAt)))) {
    return reject('La edición es anterior a la última registrada (el registro es cronológico)');
  }
  const current = git.blobs(commit);
  const previous = last ? git.blobs(last.commit) : {};
  const changed = Object.keys(families).filter(family => current[family] !== previous[family]);
  if (!changed.length) {
    return { status: 'tecnica', reason: 'Sin cambios en las proyecciones estadísticas: modificación técnica, documental o administrativa. No se registra.' };
  }
  return { status: 'registrar', reason: 'Despliegue satisfactorio con cambios en las proyecciones estadísticas',
    families: changed, evidence: deploymentEvidence(id), entry: { id, commit, incorporatedAt, families: changed } };
}

export { familyBlobs };

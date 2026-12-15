import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { detectStatisticalChanges, groupStatisticalChanges } from '../src/lib/statisticalChanges/model.ts';

const row = (fields = {}) => ({
  indicator: 'serie', municipality: '12040', period: '2026-10', value: 20, availability: 'directo',
  unit: 'personas', method: 'm1', raw: null, bound: null, notes: [],
  provenance: { organization: 'Fuente sintética', url: 'https://example.org/csv', documentation: null,
    sha256: 'a'.repeat(64), consultedAt: '2026-11-02T09:00:00Z', consultedScope: 'fichero',
    publishedAt: null, edition: 'Distribución sintética', line: 12 },
  ...fields,
});
const edition = (number, observations, status = 'published') => ({
  id: 'edicion-' + number, family: 'familia', status, incorporatedAt: `2026-12-0${number}T15:00:00Z`,
  evidence: 'https://example.org/despliegues/' + number, observations,
});
const compare = (before, after) => detectStatisticalChanges([edition(1, before), edition(2, after)]).events;

test('nuevo periodo conserva periodo, fecha oficial desconocida, adquisición y edición por separado', () => {
  const first = row();
  const second = row({ period: '2026-11', value: 22 });
  const result = detectStatisticalChanges([edition(1, [first]), edition(2, [first, second])]);
  assert.equal(result.events.length, 1);
  const [event] = result.events;
  assert.equal(event.kind, 'nuevo_periodo');
  assert.equal(event.period, '2026-11');
  assert.equal(event.before, null);
  assert.equal(event.variation, null);
  assert.equal(event.after.provenance.publishedAt, null);
  assert.equal(event.after.provenance.consultedAt, '2026-11-02T09:00:00Z');
  assert.equal(result.editions.find(ref => ref.id === event.edition).incorporatedAt, '2026-12-02T15:00:00Z');
});

test('revisión del mismo periodo conserva ambos valores, identidad, ediciones y variación compatible', () => {
  const [event] = compare([row()], [row({ value: 25 })]);
  assert.equal(event.kind, 'revision');
  assert.equal(event.after.period, event.before.period);
  assert.equal(event.before.value, 20);
  assert.equal(event.after.value, 25);
  assert.equal(event.previousEdition, 'edicion-1');
  assert.equal(event.edition, 'edicion-2');
  assert.deepEqual(event.variation, { absolute: 5, percent: 25 });
  const [fromZero] = compare([row({ value: 0, availability: 'cero_oficial' })], [row()]);
  assert.deepEqual(fromZero.variation, { absolute: 20, percent: null });
});

test('supresión y mínimos conservan sus marcas y nulos; un dato recuperado no genera variación', () => {
  const suppressed = row({ value: null, availability: 'suprimido', raw: '<5', bound: { op: '<', n: 5 } });
  const minimum = row({ value: null, availability: 'minimo', raw: '>=8', bound: { op: '>=', n: 8 } });
  const [change] = compare([row()], [suppressed]);
  assert.equal(change.kind, 'disponibilidad');
  assert.equal(change.after.value, null);
  assert.equal(change.after.raw, '<5');
  assert.equal(change.variation, null);
  assert.equal(compare([minimum], [row({ ...minimum, raw: '>=9', bound: { op: '>=', n: 9 } })])[0].kind, 'disponibilidad');
  const [recovered] = compare([suppressed], [row({ value: 7 })]);
  assert.equal(recovered.kind, 'recuperacion');
  assert.equal(recovered.variation, null);
  assert.equal(compare([row({ value: null, availability: 'ausente' })], [row()])[0].kind, 'recuperacion');
});

test('una revisión del fichero, fechas o referencias de procedencia deja idénticas las observaciones', () => {
  const first = row();
  assert.deepEqual(compare([first], [first]), []);
  const second = row({ provenance: { ...first.provenance, sha256: 'b'.repeat(64), line: 28, consultedAt: '2026-12-02' } });
  assert.deepEqual(compare([first], [second]), []);
});

test('el procesamiento repetido y el orden de entrada no duplican ni cambian los identificadores', () => {
  const older = edition(1, [row()]), newer = edition(2, [row({ value: 21 })]);
  const once = detectStatisticalChanges([older, newer]);
  assert.deepEqual(detectStatisticalChanges([newer, older, newer, older]), once);
  assert.equal(once.events.length, 1);
  assert.match(once.events[0].id, /^stats-v1\/edicion-2\/revision\/serie\/12040\/2026-10$/);
});

test('la primera publicación constituye una línea base, incluso si hay un candidato anterior con cifras', () => {
  const previous = edition(1, [row()], 'candidate');
  const current = edition(2, [row({ value: 25 })]);
  const result = detectStatisticalChanges([previous, current]);
  assert.equal(result.baselines[0].id, current.id);
  assert.deepEqual(result.events, []);
});

test('ni un candidato ni una edición aprobada sin publicar se comparan con una edición pública', () => {
  const previous = edition(1, [row()]);
  for (const status of ['candidate', 'approved']) {
    const staged = edition(2, [row({ value: 25 })], status);
    const actual = edition(3, [row({ value: 22 })]);
    const result = detectStatisticalChanges([previous, staged, actual]);
    assert.equal(result.events.length, 1);
    assert.equal(result.events[0].before.value, 20);
    assert.equal(result.events[0].edition, 'edicion-3');
  }
});

test('un cambio metodológico acreditado genera un evento aunque la cifra coincida', () => {
  const methodology = { description: 'Cambio documentado para el periodo', evidence: 'https://example.org/metodo' };
  const [event] = compare([row()], [row({ method: 'm2', methodology })]);
  assert.equal(event.kind, 'metodologia');
  assert.equal(event.variation, null);
  assert.equal(event.after.methodology.evidence, methodology.evidence);
  assert.equal(compare([row()], [row({ value: 30, method: 'm2' })])[0].variation, null);
  assert.equal(compare([row()], [row({ value: 30, unit: 'miles' })])[0].variation, null);
});

test('un municipio sin fila queda fuera de las novedades de periodo y nunca se infiere su retirada', () => {
  const old = row();
  const noRow = row({ municipality: '12121', period: '2026-11', value: null, availability: 'sin_fila' });
  assert.deepEqual(compare([old], []), []);
  assert.deepEqual(compare([old], [row({ value: null, availability: 'sin_fila' })]), []);
  assert.equal(compare([old], [old, noRow, row({ period: '2026-11' })]).length, 1);
  assert.deepEqual(compare([old], [old, row({ municipality: '12121' })]), []);
});

test('una ampliación o reducción requiere evidencia explícita', () => {
  const coverage = direction => ({ direction, evidence: 'https://example.org/cobertura' });
  const old = row();
  const addition = row({ municipality: '12121', coverage: coverage('ampliacion') });
  const removal = row({ value: null, availability: 'sin_fila', coverage: coverage('reduccion') });
  const events = compare([old], [addition, removal]);
  assert.deepEqual(events.map(event => event.kind), ['ampliacion', 'reduccion']);
  assert.ok(events.every(event => event.variation === null));
  assert.equal(events[1].before.value, 20);
  assert.equal(events[1].after.value, null);
});

test('135 incorporaciones del mismo indicador, periodo y edición forman un único grupo', () => {
  const before = Array.from({ length: 135 }, (_, n) => row({ municipality: String(12001 + n) }));
  const next = before.map(item => ({ ...item, period: '2026-11' }));
  const groups = groupStatisticalChanges(compare(before, [...before, ...next]));
  assert.equal(groups.length, 1);
  assert.equal(groups[0].events.length, 135);
  assert.equal(new Set(groups[0].events.map(event => event.id)).size, 135);
});

test('la compilación agrupa el histórico y enlaza las fichas y las cifras originales', async () => {
  const read = path => readFile(new URL('../dist/' + path, import.meta.url), 'utf8');
  const main = await read('cambios/index.html');
  assert.match(main, /Novedades administrativas/);
  const [, ...records] = (await readFile(new URL('../src/data/statistical-history.jsonl', import.meta.url), 'utf8')).trimEnd().split('\n');
  assert.equal([...main.matchAll(/data-change-scope="estadisticas"/g)].length, groupStatisticalChanges(records.map(JSON.parse)).length);
  const detail = await read('cambios/estadisticas/8484260455-observatorio-m17--nuevo_periodo--paro-registrado--2026-11/index.html');
  assert.match(detail, /id="municipio-12040"/);
  assert.match(detail, /12[.\s]120 personas/);
  assert.match(detail, /Adquisición del fichero · 10 de diciembre de 2026/);
  assert.match(detail, /Publicación oficial · No consta/);
  assert.match(detail, /Comprobar esta cifra/);
  assert.match(detail, /\/municipios\/12040\/#observatorio/);
  assert.match(await read('municipios/12040/index.html'), /municipio=12040#estadisticas/);
  assert.match(await read('seguimiento/index.html'), /guardados=1#estadisticas/);
});

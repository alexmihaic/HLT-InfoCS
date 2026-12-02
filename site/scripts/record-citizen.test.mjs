import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';

const dist = new URL('../dist/', import.meta.url);
const data = new URL('../../data/records/', import.meta.url);
const h2 = (html, id) => html.match(new RegExp('<h2 id="' + id + '">([^<]+)</h2>'))?.[1];

async function loadSource(source) {
  const dir = new URL(source + '/', data);
  const names = (await readdir(dir)).filter(name => name.endsWith('.json'));
  return Promise.all(names.map(async name => {
    const record = JSON.parse(await readFile(new URL(encodeURIComponent(name), dir), 'utf8'));
    const slug = 'r-' + Buffer.from(record.id).toString('hex');
    const page = await readFile(new URL('registro/' + slug + '/index.html', dist), 'utf8');
    return [record, page];
  }));
}

test('citizen fiches keep the source next to the title and expose only supplied dates and recipient types', async () => {
  const examples = new Map();
  for (const source of ['bdns', 'boe']) {
    for (const [record, html] of await loadSource(source)) {
      const bdns = record.source_data?.bdns;
      const start = html.indexOf('<h1');
      const official = html.indexOf('source-link-primary');
      const facts = html.indexOf('id="publication-dates"');
      assert.ok(start >= 0 && start < official && official < facts, record.id);
      assert.equal(h2(html, 'publication-verification'), '¿Dónde puedo comprobarlo?');
      assert.equal(h2(html, 'publication-dates'), '¿Qué fechas comunica?');
      assert.equal(h2(html, 'publication-recipients') !== undefined, !!bdns?.eligible_beneficiary_types?.length, record.id);
      for (const id of ['publication-dates', 'publication-source-data', 'history-title', 'source-panel-title']) {
        assert.equal(html.match(new RegExp('id="' + id + '"', 'g'))?.length, 1, record.id);
        assert.ok(html.includes('href="#' + id + '"'), record.id);
      }
      const dates = html.slice(facts, html.indexOf('class="detail-layout"'));
      assert.ok(dates.includes('Primera detección por InfoCs'), record.id);
      const application = bdns?.application;
      const shown = ['start_date', 'start_text', 'end_date', 'end_text'].some(key => application?.[key] !== undefined);
      assert.equal(dates.includes('Fechas de solicitud comunicadas por BDNS'), shown, record.id);
      for (const [label, date] of [['Publicación', record.dates.published_at], ['Recepción en BDNS', bdns?.received_date],
        ['Inicio de solicitud', application?.start_date], ['Fin de solicitud', application?.end_date]]) {
        if (date) assert.ok(dates.includes('<dt>' + label + '</dt>') && dates.includes('datetime="' + date + '"'), record.id);
      }
      assert.doesNotMatch(dates, /Plazo \(dato oficial\)|Días restantes|Plazo abierto|Fuera de plazo/i, record.id);
      if (source === 'boe') {
        assert.ok(html.includes('<dt>Sección del BOE</dt>'), record.id);
        assert.ok(!html.includes('id="publication-recipients"'), record.id);
      } else {
        assert.ok(html.includes('Abrir datos oficiales en la API de BDNS'), record.id);
        if (bdns.call_type) assert.ok(html.includes('Tipo según BDNS:</span> ' + bdns.call_type), record.id);
        if (['940328', '943165', '943734', '933457'].includes(record.grant?.call_id)) examples.set(record.grant.call_id, html);
      }
    }
  }
  assert.equal(examples.size, 4);
  assert.match(examples.get('940328'), /<h1[^>]*>ANULADA /u);
  assert.doesNotMatch(examples.get('943165'), /id="bdns-extracts-title"/u);
  const direct = examples.get('943734');
  assert.match(direct, /Concesión directa - instrumental/u);
  assert.match(direct, /datetime="2026-10-08"/u);
  assert.match(direct, /datetime="2026-12-09"/u);
  assert.doesNotMatch(direct, /id="bdns-office-title"/u);
  const competitive = examples.get('933457');
  assert.ok(competitive.includes('fin del plazo establecido en la convocatoria'));
  assert.ok(competitive.includes('datetime="2026-12-30"'));
});

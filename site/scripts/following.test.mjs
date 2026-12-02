import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import {
  FOLLOW_KEY, MAX_BACKUP_BYTES, VISIT_KEY, beginVisit, emptyPreferences, followsRecord, isNewObservation,
  markVisited, mergePreferences, parsePreferences, serializePreferences, togglePreference,
} from '../src/lib/presentation/followPreferences.ts';
import { RSS_LIMIT, buildPublicFeeds } from '../src/lib/presentation/rss.ts';

class Storage {
  values = new Map();
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, value); }
}

test('preferences store stable identities, merge backups and reject invalid structures atomically', () => {
  const clean = emptyPreferences();
  const saved = togglePreference(clean, 'records', 'r-6162');
  const municipality = togglePreference(clean, 'municipalities', '12027');
  assert.deepEqual(clean, emptyPreferences());
  assert.deepEqual(mergePreferences(saved, municipality), { version: 1, records: ['r-6162'], municipalities: ['12027'] });
  assert.deepEqual(mergePreferences(saved, saved), saved);
  assert.deepEqual(togglePreference(saved, 'records', 'r-6162'), clean);
  assert.equal(serializePreferences(saved), '{"version":1,"records":["r-6162"],"municipalities":[]}');
  assert.notEqual(FOLLOW_KEY, VISIT_KEY);
  assert.throws(() => parsePreferences('{'));
  assert.throws(() => parsePreferences(' '.repeat(MAX_BACKUP_BYTES + 1)));
  for (const payload of [
    { ...clean, version: 2 },
    { ...clean, records: ['https://outside.invalid/'] },
    { ...clean, municipalities: ['28079'] },
    { ...clean, municipalities: ['12027', 12028] },
    { ...clean, lastVisit: 135 },
  ]) assert.throws(() => parsePreferences(JSON.stringify(payload)));
});

test('first visit, subsequent tab, reload and explicit read mark retain a stable comparison', () => {
  const local = new Storage();
  const first = new Storage();
  assert.deepEqual(beginVisit(local, first, 1000), { since: null, openedAt: 1000 });
  assert.deepEqual(beginVisit(local, first, 2000), { since: null, openedAt: 1000 });
  assert.equal(local.getItem(VISIT_KEY), '1000');
  const next = new Storage();
  assert.deepEqual(beginVisit(local, next, 2000), { since: 1000, openedAt: 2000 });
  assert.deepEqual(beginVisit(local, next, 2100), { since: 1000, openedAt: 2000 });
  assert.deepEqual(markVisited(local, next, 2200), { since: 2200, openedAt: 2200 });
  assert.deepEqual(beginVisit(local, next, 2300), { since: 2200, openedAt: 2200 });
  assert.equal(isNewObservation('1970-01-01T00:00:02.201Z', 2200), true);
  assert.equal(isNewObservation('1970-01-01T00:00:02.200Z', 2200), false);
  assert.equal(isNewObservation('1970-01-01T00:00:02.201Z', null), false);
  assert.equal(beginVisit(local, null, 3000).since, 2200);
  assert.equal(local.getItem(VISIT_KEY), '2200');
});

test('following a municipality uses only an already accredited relationship', () => {
  const preferences = { version: 1, records: ['r-6162'], municipalities: ['12027'] };
  assert.ok(followsRecord(preferences, { slug: 'r-6162' }));
  assert.ok(followsRecord(preferences, { slug: 'r-6163', municipality: '12027' }));
  assert.ok(!followsRecord(preferences, { slug: 'r-6263', municipality: '12104' }));
  assert.ok(!followsRecord(preferences, { slug: 'r-6264', source: 'BDNS', title: 'Ayuntamiento de Benicarló' }));
});

const feedSite = new URL('https://infocs.hazlotuyo.pro/');
const testCatalog = () => ({
  records: [
    { slug: 'r-61', title: 'Fútbol & cultura <Benicarló>', source: 'BOE', municipality: '12027' },
    { slug: 'r-62', title: 'Benicarló (BDNS)', source: 'BDNS' },
  ],
  municipalities: [{ code: '12027', name: 'Benicarló' }, { code: '12002', name: 'Aín' }],
  events: [
    { slug: 'r-61', id: 'a', observedAt: '2026-10-19T13:03:00Z', kind: 'create', description: 'Incorporado' },
    { slug: 'r-62', id: 'b', observedAt: '2026-10-20T13:03:00Z', kind: 'create', description: 'Observado' },
    { slug: 'r-61', id: 'c', observedAt: '2026-10-21T13:03:00Z', kind: 'update', description: 'Cambios & campos <x>\u0001' },
  ],
});

test('RSS separates event types, uses stable GUIDs, and excludes unaffiliated records from municipal feeds', () => {
  const catalog = testCatalog();
  const feeds = new Map(buildPublicFeeds(catalog, feedSite).map(feed => [feed.path, feed.xml]));
  const additions = feeds.get('/rss/incorporaciones.xml');
  assert.ok(additions.indexOf('infocs:event:b') < additions.indexOf('infocs:event:a'));
  assert.ok(!additions.includes('infocs:event:c'));
  const updates = feeds.get('/rss/cambios.xml');
  assert.match(updates, /infocs:event:c/);
  assert.doesNotMatch(updates, /infocs:event:[ab]/);
  assert.match(updates, /Fútbol &amp; cultura &lt;Benicarló&gt;/u);
  assert.match(updates, /Cambios &amp; campos &lt;x&gt;�/u);
  assert.match(updates, /<pubDate>Wed, 21 Oct 2026 13:03:00 GMT<\/pubDate>/);
  const local = feeds.get('/rss/municipios/12027.xml');
  assert.match(local, /infocs:event:[ac]/);
  assert.doesNotMatch(local, /infocs:event:b/);
  assert.doesNotMatch(feeds.get('/rss/municipios/12002.xml'), /<item>/);
  assert.match(feeds.get('/rss/publicaciones/r-62.xml'), /infocs:event:b/);
  for (let i = 0; i < 80; i++) catalog.events.push({ ...catalog.events[0], id: 'x' + i });
  assert.equal((buildPublicFeeds(catalog, feedSite).find(feed => feed.path === '/rss/incorporaciones.xml').xml.match(/<item>/g) ?? []).length, RSS_LIMIT);
});

test('the build publishes RSS for public records and the full INE catalog without indexing tracking', async () => {
  const dist = new URL('../dist/', import.meta.url);
  const read = path => readFile(new URL(path, dist), 'utf8');
  assert.match(await read('seguimiento/index.html'), /data-follow-page/);
  const records = (await readdir(new URL('registro/', dist), { withFileTypes: true })).filter(entry => entry.isDirectory());
  const municipal = (await readdir(new URL('municipios/', dist), { withFileTypes: true })).filter(entry => entry.isDirectory());
  assert.equal(municipal.length, 135);
  assert.equal((await readdir(new URL('rss/municipios/', dist))).length, municipal.length);
  assert.equal((await readdir(new URL('rss/publicaciones/', dist))).length, records.length);
  assert.match(await read('rss/incorporaciones.xml'), /<rss version="2.0"/);
  assert.match(await read('rss/cambios.xml'), /<guid isPermaLink="false">infocs:event:/);
  assert.match(await read('rss/municipios/12027.xml'), /publicaciones BOE|Publicaciones BOE/);
  assert.doesNotMatch(await read('rss/municipios/12002.xml'), /<item>/);
  assert.match(await read('municipios/12027/index.html'), /href="(?:https:\/\/infocs\.hazlotuyo\.pro)?\/rss\/municipios\/12027\.xml"/);
  assert.equal(JSON.parse(await read('pagefind/pagefind-entry.json')).languages.es.page_count, records.length);
});

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { municipalChannels, officialResources, provincialDirectory, resourceCheckDate } from '../src/lib/presentation/officialResources.ts';
import { guideSections } from '../src/lib/presentation/guideConcepts.ts';
import { municipalityByCode } from '../src/lib/data/municipalities.ts';

const dist = new URL('../dist/', import.meta.url);
const html = path => readFile(new URL(path + '/index.html', dist), 'utf8');

function assertOfficialUrl(value) {
  const url = new URL(value);
  assert.equal(url.protocol, 'https:');
  assert.equal(url.username + url.password, '');
}

test('official directory is an editorial selection with INE identities and traceable HTTPS links', () => {
  const codes = Object.keys(municipalChannels);
  assert.ok(codes.length > 0 && codes.length < 135);
  assert.ok(codes.every(code => municipalityByCode.has(code)));
  assert.match(resourceCheckDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(new Date(resourceCheckDate).toISOString().slice(0, 10), resourceCheckDate);
  const links = [...Object.values(municipalChannels).flat(), ...officialResources.flatMap(entry => entry.channels)];
  assert.equal(new Set(links.map(channel => channel.href)).size, links.length);
  for (const channel of links) {
    assert.ok(channel.label.trim() && channel.purpose.trim());
    assertOfficialUrl(channel.href);
    if (channel.evidence) assertOfficialUrl(channel.evidence);
  }
  assert.ok(links.includes(provincialDirectory));
});

test('the guide renders each concept and its reference as a stable static destination', async () => {
  const guide = await html('guia');
  const ids = new Set();
  for (const section of guideSections) {
    for (const entry of [section, ...section.concepts]) {
      assert.ok(!ids.has(entry.id), entry.id);
      ids.add(entry.id);
      assert.match(guide, new RegExp('id="' + entry.id + '"'));
    }
    for (const concept of section.concepts) {
      assert.ok(concept.references.length > 0);
      for (const reference of concept.references) {
        if (reference.href === '/fuentes/') continue;
        assertOfficialUrl(reference.href);
        assert.match(guide, new RegExp(reference.href.split('#').at(-1)));
      }
    }
  }
});

test('a municipality receives its own documented channels or the official directory, never inferred ones', async () => {
  const [resources, present, missing, organisations, coverage] = await Promise.all(
    ['recursos','municipios/12027','municipios/12002','organismos','fuentes'].map(html),
  );
  for (const code of Object.keys(municipalChannels)) assert.match(resources, new RegExp('id="municipio-' + code + '"'));
  assert.doesNotMatch(resources, /id="municipio-12002"/);
  assert.match(present, /\/recursos\/#municipio-12027/);
  assert.match(present, /href="https:\/\/benicarlo\.sedipualba\.es\//);
  assert.match(missing, /datosabiertos\.dipcas\.es/);
  assert.doesNotMatch(missing, /href="https:\/\/benicarlo\.sedipualba\.es\//);
  assert.match(present, /href="\/guia\/#sede-electronica"/);
  assert.match(organisations, /Consultar sedes y otros recursos oficiales/);
  assert.match(coverage, /Consultar otros canales oficiales/);
});

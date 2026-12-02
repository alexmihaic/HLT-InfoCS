import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import reference from '../../config/entities/castellon.json' with { type: 'json' };
import { adaptRecord } from '../src/lib/data/canonical.ts';
import { municipalities, municipalityByCode, validateMunicipalities } from '../src/lib/data/municipalities.ts';
import { entityQuery, municipalityPath, municipalityTerms, readMunicipalContext } from '../src/lib/presentation/municipalityIdentity.ts';
import { municipalConvocation } from '../src/lib/presentation/municipalActivity.ts';
import { publicationCode, searchEntities } from '../src/lib/presentation/searchIdentity.ts';

const base = new URL('../dist/', import.meta.url);
const page = path => readFile(new URL(path + '/index.html', base), 'utf8');
const entity = place => ({ kind: 'municipio', href: municipalityPath(place.code), ...place, terms: municipalityTerms(place) });
const entities = municipalities.map(entity);

test('the current INE reference gives 135 unique canonical routes and official variants', () => {
  assert.equal(municipalities.length, 135);
  assert.equal(new Set(municipalities.map(municipality => municipalityPath(municipality.code))).size, 135);
  assert.ok(!municipalityByCode.has('12066'));
  assert.equal(municipalityByCode.get('12009').name, 'Almassora');
  assert.throws(() => validateMunicipalities(reference.municipalities.slice(1), 135), /incompleto/);
  assert.throws(() => validateMunicipalities([reference.municipalities[0], reference.municipalities[0]], 2), /duplicada/);
  assert.throws(() => validateMunicipalities([{ ...reference.municipalities[0], official_variants: ['Inventado'] }], 1), /inválida/);
});

test('exact names, approved variants and INE codes rank first while preserving ambiguity', () => {
  for (const [query, code] of [
    ['Aín', '12002'], ['Ain', '12002'], ['Castelló de la Plana', '12040'], ['Castellon de la Plana', '12040'],
    ['Benicarlo', '12027'], ['12027', '12027'], ['Segorbe', '12104'], ['Benicassim', '12028'], ['Benicasim', '12028'],
    ['Almassora', '12009'], ["l’Alcora", '12005'],
  ]) assert.equal(searchEntities(entities, query)[0]?.code, code, query);
  assert.equal(searchEntities(entities, 'Almazora').length, 0);
  const match = entity(municipalityByCode.get('12104'));
  const authority = { kind: 'organismo', name: 'SEGORBE', href: '/organismos/segorbe/', terms: ['SEGORBE'] };
  assert.deepEqual(new Set(searchEntities([match, authority], 'Segorbe').map(item => item.kind)), new Set(['municipio', 'organismo']));
  assert.equal(entityQuery('Peníscola'), 'peniscola');
  assert.equal(publicationCode('boe-a-2026-20420'), 'BOE-A-2026-20420');
  assert.equal(publicationCode('944003'), '944003');
  assert.equal(publicationCode('12027'), null);
});

test('municipal context requires exactly one known code and explicit selection', () => {
  const select = input => readMunicipalContext(new URLSearchParams(input), municipalities);
  assert.equal(select('q=Benicarló').kind, 'none');
  assert.equal(select('q=Benicarló&municipio=12027').value.code, '12027');
  for (const query of ['municipio=12066', 'municipio=Benicarlo', 'municipio=12027&municipio=12027', 'municipio=', 'municipio=012027'])
    assert.equal(select(query).kind, 'invalid', query);
});

const evidence = { reason: 'municipality_exact', field: 'title', entityCode: '12027', entityName: 'Benicarló',
  matchedText: 'Benicarló', method: 'official_variant_casefolded_diacritic_insensitive_boundary' };
const boeRecord = { sourceId: 'boe', id: 'sample', officialId: 'BOE-A-2026-20420', sourceUrl: 'https://www.boe.es/diario_boe/txt.php?id=BOE-A-2026-20420',
  title: 'Resolución de 24 de septiembre de 2026, del Ayuntamiento de Benicarló (Castellón/Castelló), referente a la convocatoria para proveer una plaza.',
  territorialMatches: [evidence] };
test('only an official municipal convocante in BOE is projected, never mere mentions or BDNS', () => {
  const check = record => municipalConvocation(record, municipalityByCode);
  assert.equal(check(boeRecord).evidenceLiteral, 'Ayuntamiento de Benicarló');
  assert.equal(check(boeRecord).officialUrl, boeRecord.sourceUrl);
  for (const item of [
    { sourceId: 'bdns' }, { title: 'Una convocatoria para Benicarló' }, { territorialMatches: [] },
    { territorialMatches: [{ ...evidence, field: 'department' }] },
    { territorialMatches: [{ ...evidence, matchedText: 'Benicarlo' }] },
    { territorialMatches: [evidence, { ...evidence, entityCode: '12040' }] },
    { territorialMatches: [{ ...evidence, entityCode: '12066' }] },
    { territorialMatches: [{ ...evidence, entityCode: '12009' }] },
  ]) assert.equal(check({ ...boeRecord, ...item }), null);
});

test('the build renders the whole catalog, evidence only for accepted records, and exact Pagefind facet scope', async () => {
  const directory = await page('municipios');
  const expected = new Map(municipalities.map(place => [place.code, []]));
  const recordCount = { boe: 0, bdns: 0 };
  for (const source of Object.keys(recordCount)) {
    const folder = new URL('../../data/records/' + source + '/', import.meta.url);
    for (const filename of (await readdir(folder)).filter(file => file.endsWith('.json'))) {
      const record = adaptRecord(JSON.parse(await readFile(new URL(encodeURIComponent(filename), folder), 'utf8')), filename);
      const slug = 'r-' + Buffer.from(record.id).toString('hex');
      const detail = await page('registro/' + slug);
      const link = municipalConvocation(record, municipalityByCode);
      const facets = [...detail.matchAll(/data-pagefind-filter="municipality\[data-value\]" data-value="([^"]+)"/g)].map(match => match[1]);
      assert.deepEqual(facets, link ? [link.municipalityCode] : [], source);
      if (link) expected.get(link.municipalityCode).push({ slug, link });
      recordCount[source]++;
    }
  }
  assert.ok(recordCount.boe > 0 && recordCount.bdns > 0);
  for (const [code, records] of expected) {
    const html = await page('municipios/' + code);
    assert.ok(directory.includes('href="/municipios/' + code + '/"'));
    assert.ok(html.includes('rel="canonical" href="https://infocs.hazlotuyo.pro/municipios/' + code + '/"'));
    const actual = new Set([...html.matchAll(/href="\/registro\/([^"/]+)\//g)].map(match => match[1]));
    assert.deepEqual(actual, new Set(records.map(item => item.slug)));
    for (const { link } of records) {
      assert.ok(html.includes(link.officialUrl) && html.includes(link.evidenceLiteral));
    }
    assert.equal(html.includes('data-municipal-empty'), records.length === 0);
    assert.ok(html.includes('href="/fuentes/"') && html.includes('href="/registros/"'));
  }
  const generated = (await readdir(new URL('municipios/', base), { withFileTypes: true }))
    .filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  assert.deepEqual(generated, [...expected.keys()].sort());
  const search = await page('buscar');
  assert.ok(search.includes('id="search-catalog"'));
  assert.ok(search.includes('id="search-municipalities-title"'));
  assert.ok(search.includes('id="search-organizations-title"'));
});

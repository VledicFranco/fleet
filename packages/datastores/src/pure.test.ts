// The package's pure parts, with no server: URL parsing and redaction, the input rules, the SQL built from them,
// reciprocal rank fusion and the vector helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatastoreError, pgReason } from './errors.ts';
import { reciprocalRankFusion } from './fusion.ts';
import { cosineSimilarity, normalize } from './math.ts';
import {
  checkCollectionOptions, checkEmbedding, checkFilter, checkIds, checkName, checkSearch, createCollectionSql, hasIterativeScan, scoreOf,
  dropLeftoversSql, reindexSql, searchSql, tableOf, textSearchSql, upsertSql,
} from './sql.ts';
import { parseStoreUrl, redactError, redactor } from './url.ts';

const refused = (f: () => unknown, reason: string) => assert.throws(f, (e: unknown) => e instanceof DatastoreError && e.reason === reason);

test('a connection string is read for its scheme, credentials and database, and a bad one is refused without being echoed', () => {
  assert.deepEqual(parseStoreUrl('postgres://us%40r:p%2Fw@db:5432/vectors?sslmode=disable', ['postgres', 'postgresql']),
    { scheme: 'postgres', user: 'us@r', password: 'p/w', database: 'vectors' });
  assert.deepEqual(parseStoreUrl('mongodb://a,b:27018/', ['mongodb']), { scheme: 'mongodb', user: '', password: '', database: '' });
  assert.equal(parseStoreUrl('mongodb://u:pw@h1:1,h2:2/app?authSource=admin', ['mongodb']).database, 'app');
  for (const bad of ['', 'not a url', 'mysql://u:hunter22@h/db', 'postgres:///db']) {
    assert.throws(() => parseStoreUrl(bad, ['postgres']), (e: unknown) => e instanceof DatastoreError && e.reason === 'bad_url' && !e.message.includes('hunter22'));
  }
  refused(() => parseStoreUrl(undefined, ['postgres']), 'bad_url');
});

test('redaction takes out every URL and the credentials, raw and percent-encoded, wherever they appear', () => {
  const url = 'postgres://fleetuser:s3cr%40t!x@dbhost:5432/fleet';
  const r = redactor(url);
  const text = `password authentication failed for user "fleetuser" (s3cr@t!x / s3cr%40t!x) at ${url} and mongodb://other:pw@x/y`;
  const out = r(text);
  for (const leak of ['fleetuser', 's3cr@t!x', 's3cr%40t!x', 'dbhost', 'other:pw']) assert.ok(!out.includes(leak), `${leak} leaked: ${out}`);
  assert.match(out, /postgres:\/\/<redacted>/);
  assert.match(out, /mongodb:\/\/<redacted>/);
  assert.equal(redactor(undefined)('nothing secret'), 'nothing secret');
  assert.equal(redactor('postgres://ab:cd@h/d')('ab cd'), 'ab cd', 'credentials under 3 characters are not searched for');
  assert.equal(redactError(new Error(''), url), 'Error');
  const q = redactor('postgres://dbhost/fleet?user=queryuser&password=qu%3Dery-pw&sslmode=require');
  assert.equal(q('failed for user "queryuser" with qu=ery-pw'), 'failed for user "<redacted>" with <redacted>', 'credentials given as query parameters too');
  const odd = redactor('postgres://dbhost/fleet?password=Secret=Tail99&user=my+user');
  const at = redactor('postgres://fleet:p@ssw0rd99@dbhost/fleet');
  assert.equal(at('auth p@ssw0rd99 for fleetx'), 'auth <redacted> for <redacted>x', 'a raw @ in a password: the user info runs to the last @');
  assert.deepEqual(parseStoreUrl('postgres://fleet:p@ss@dbhost/db', ['postgres']), { scheme: 'postgres', user: 'fleet', password: 'p@ss', database: 'db' });
  assert.equal(odd('pw Secret=Tail99 user my user / my+user'), 'pw <redacted> user <redacted> / <redacted>', 'split at the first =, + as a space');
  assert.ok(!redactError(new Error(`connect to ${url}`), url).includes('fleetuser'));
});

test('a collection name is a strict identifier: anything else, an injection included, is refused', () => {
  for (const ok of ['a', 'docs', 'my_docs_2', 'x'.repeat(48)]) assert.equal(checkName(ok), ok);
  for (const bad of ['', 'Docs', '1docs', '_docs', 'x'.repeat(49), 'a-b', 'a b', 'a"; DROP TABLE x; --', 'é', 'docs\n', undefined, 3]) {
    refused(() => checkName(bad), 'bad_name');
  }
  assert.deepEqual(tableOf('docs'), { table: '"vec_docs"', ann: '"vec_docs_ann"', tsv: '"vec_docs_tsv"', meta: '"vec_docs_meta"' });
  refused(() => upsertSql('x"y'), 'bad_name');
  refused(() => searchSql("x'; --", 'cosine'), 'bad_name');
  assert.equal(reindexSql('docs'), 'REINDEX INDEX CONCURRENTLY "vec_docs_ann"');
  refused(() => reindexSql('a"b'), 'bad_name');
  assert.deepEqual(dropLeftoversSql('docs', ['vec_docs_ann_ccnew', 'vec_docs_ann_ccnew2', 'vec_docs_ann_ccold', 'vec_docs_tsv', 'vec_docsx_ann_ccnew', 'vec_docs_ann_ccnew"; x']),
    ['DROP INDEX CONCURRENTLY IF EXISTS "vec_docs_ann_ccnew"', 'DROP INDEX CONCURRENTLY IF EXISTS "vec_docs_ann_ccnew2"', 'DROP INDEX CONCURRENTLY IF EXISTS "vec_docs_ann_ccold"'], 'only this collection\'s rebuild leftovers');
});

test('collection options default to cosine and HNSW, and refuse what pgvector cannot do', () => {
  assert.deepEqual(checkCollectionOptions({ dimensions: 3 }), { dimensions: 3, metric: 'cosine', index: 'hnsw', textSearch: 'simple', lists: 100, m: 16, efConstruction: 64 });
  refused(() => checkCollectionOptions({ dimensions: 0 }), 'bad_argument');
  refused(() => checkCollectionOptions({ dimensions: 2.5 }), 'bad_argument');
  refused(() => checkCollectionOptions({ dimensions: 16_001, index: 'none' }), 'bad_argument');
  refused(() => checkCollectionOptions({ dimensions: 2001 }), 'bad_dimensions');
  assert.equal(checkCollectionOptions({ dimensions: 3000, index: 'none' }).dimensions, 3000);
  refused(() => checkCollectionOptions({ dimensions: 3, metric: 'dot' as never }), 'bad_argument');
  refused(() => checkCollectionOptions({ dimensions: 3, index: 'btree' as never }), 'bad_argument');
  refused(() => checkCollectionOptions({ dimensions: 3, m: 1 }), 'bad_argument');
  refused(() => checkCollectionOptions({ dimensions: 3, lists: 1.5 }), 'bad_argument');
  refused(() => checkCollectionOptions({ dimensions: 3, textSearch: "english'::regconfig" as never }), 'bad_argument');
  refused(() => checkCollectionOptions(undefined), 'bad_argument');
});

test('the DDL: a typed vector column, a generated tsvector, and the index of the metric\'s operator class', () => {
  const hnsw = createCollectionSql('docs', checkCollectionOptions({ dimensions: 4, m: 8, efConstruction: 32 })).join(';\n');
  assert.match(hnsw, /CREATE TABLE IF NOT EXISTS "vec_docs" \(id text PRIMARY KEY, embedding vector\(4\) NOT NULL/);
  assert.match(hnsw, /GENERATED ALWAYS AS \(to_tsvector\('simple'::regconfig, coalesce\(content, ''\)\)\) STORED/);
  assert.match(hnsw, /USING gin \(tsv\)/);
  assert.match(hnsw, /USING hnsw \(embedding vector_cosine_ops\) WITH \(m = 8, ef_construction = 32\)/);
  const ivf = createCollectionSql('docs', checkCollectionOptions({ dimensions: 4, metric: 'l2', index: 'ivfflat', lists: 7 })).join(';');
  assert.match(ivf, /USING ivfflat \(embedding vector_l2_ops\) WITH \(lists = 7\)/);
  const none = createCollectionSql('docs', checkCollectionOptions({ dimensions: 4, metric: 'inner_product', index: 'none' })).join(';');
  assert.ok(!/hnsw|ivfflat/.test(none));
  assert.match(createCollectionSql('d', checkCollectionOptions({ dimensions: 2, metric: 'inner_product', textSearch: 'english' })).join(';'), /'english'::regconfig/);
});

test('searches use the metric\'s operator, take every value as a parameter, and score higher-is-better', () => {
  assert.match(searchSql('d', 'cosine'), /embedding <=> \$1::vector AS distance .* WHERE metadata @> \$2::jsonb ORDER BY embedding <=> \$1::vector LIMIT \$3$/);
  assert.match(searchSql('d', 'l2'), /<->/);
  assert.match(searchSql('d', 'inner_product'), /<#>/);
  assert.match(textSearchSql('d', 'simple'), /websearch_to_tsquery\('simple'::regconfig, \$1\)/);
  refused(() => textSearchSql('d', "simple'); --"), 'bad_argument');
  assert.equal(scoreOf('cosine', 0.25), 0.75);
  assert.equal(scoreOf('l2', 2), -2);
  assert.equal(scoreOf('inner_product', -3), 3, 'pgvector\'s <#> is the negated inner product');
});

test('search options: k, the filter as JSON, and transaction-local settings for exact and tuned searches', () => {
  assert.deepEqual(checkSearch(), { k: 10, filter: '{}', settings: [] });
  assert.deepEqual(checkSearch({ k: 3, filter: { a: 1 }, exact: true }).settings, [['enable_indexscan', 'off'], ['enable_bitmapscan', 'off']]);
  assert.deepEqual(checkSearch({ efSearch: 100, probes: 4 }).settings, [['hnsw.ef_search', '100'], ['ivfflat.probes', '4']]);
  assert.deepEqual(checkSearch({ k: 100 }).settings, [['hnsw.ef_search', '100']], 'k above 40 raises ef_search, or HNSW returns at most 40');
  assert.deepEqual(checkSearch({ k: 10 }, false, 80).settings, [['hnsw.ef_search', '80']], 'hybrid search raises it to its candidate depth');
  assert.deepEqual(checkSearch({ k: 100, efSearch: 50 }).settings, [['hnsw.ef_search', '50']], 'an explicit efSearch wins');
  assert.deepEqual(checkSearch({ filter: { tag: 'x' } }, true).settings, [['hnsw.iterative_scan', 'strict_order'], ['ivfflat.iterative_scan', 'relaxed_order']]);
  assert.deepEqual(checkSearch({}, true).settings, [['hnsw.iterative_scan', 'strict_order'], ['ivfflat.iterative_scan', 'relaxed_order']], 'iterative scans without a filter too');
  assert.deepEqual(checkSearch({ exact: true }, true).settings, [['enable_indexscan', 'off'], ['enable_bitmapscan', 'off']], 'none for an exact search');
  refused(() => checkSearch({ k: 0 }), 'bad_argument');
  refused(() => checkSearch({ k: 1001 }), 'bad_argument');
  refused(() => checkSearch({ efSearch: 0 }), 'bad_argument');
  for (const f of [null, [], 'x', 3]) refused(() => checkFilter(f), 'bad_argument');
  assert.equal(checkFilter({ a: { b: [1] } }), '{"a":{"b":[1]}}');
  assert.equal(hasIterativeScan('0.8.0'), true);
  assert.equal(hasIterativeScan('0.7.4'), false);
  assert.equal(hasIterativeScan(undefined), false);
});

test('embeddings must match the collection\'s dimensions and be finite numbers; ids are non-empty strings', () => {
  assert.deepEqual(checkEmbedding([1, 2, 3], 3), [1, 2, 3]);
  refused(() => checkEmbedding([1, 2], 3), 'bad_dimensions');
  refused(() => checkEmbedding([1, NaN, 3], 3), 'bad_argument');
  refused(() => checkEmbedding([1, '2', 3], 3), 'bad_argument');
  refused(() => checkEmbedding('[1,2,3]', 3), 'bad_argument');
  assert.deepEqual(checkIds(['a', 'b']), ['a', 'b']);
  for (const bad of [[''], [3], 'a', ['x'.repeat(513)]]) refused(() => checkIds(bad), 'bad_argument');
});

test('reciprocal rank fusion: sums 1/(k+rank), an id in both lists beats one in a single list, ties keep first appearance', () => {
  const f = reciprocalRankFusion([['a', 'b', 'c'], ['c', 'a', 'd']], 60);
  assert.deepEqual(f.map((x) => x.id), ['a', 'c', 'b', 'd']);
  assert.equal(f[0].score, 1 / 61 + 1 / 62);
  assert.deepEqual(f[0].ranks, [1, 2]);
  assert.deepEqual(f.find((x) => x.id === 'd')!.ranks, [undefined, 3]);
  assert.deepEqual(reciprocalRankFusion([['x', 'y'], ['y', 'x']]).map((x) => x.id), ['x', 'y'], 'a tie keeps the order first seen');
  assert.deepEqual(reciprocalRankFusion([['a', 'a', 'b']], 0).map((x) => [x.id, x.score]), [['a', 1], ['b', 1 / 3]], 'a repeat counts once, at its best rank');
  assert.deepEqual(reciprocalRankFusion([]), []);
  assert.throws(() => reciprocalRankFusion([['a']], -1), RangeError);
});

test('a Postgres error\'s code decides its reason: connection, auth and socket trouble are unreachable', () => {
  for (const c of ['08006', '28P01', '3D000', '57P01', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE', 'EPERM', 'EBUSY', undefined]) assert.equal(pgReason(c), 'unreachable', String(c));
  assert.equal(pgReason('42P01'), 'no_collection');
  for (const c of ['22P02', '23505', '42601', '57014']) assert.equal(pgReason(c), 'failed', c);
});

test('cosine similarity and normalize', () => {
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.ok(Math.abs(cosineSimilarity([1, 1], [2, 2]) - 1) < 1e-12);
  assert.equal(cosineSimilarity([0, 0], [1, 1]), 0);
  assert.throws(() => cosineSimilarity([1], [1, 2]), RangeError);
  assert.deepEqual(normalize([3, 4]), [0.6, 0.8]);
  assert.deepEqual(normalize([0, 0]), [0, 0]);
});

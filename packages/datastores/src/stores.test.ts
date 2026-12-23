// Against real servers: Postgres with pgvector when FLEET_TEST_PG_URL is set, MongoDB when FLEET_TEST_MONGO_URL is,
// each skipped otherwise (the test names say so). Point them at throwaway servers: the tests create and drop
// collections named t_<random>_* and write to a database named for the run.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { DatastoreError } from './errors.ts';
import { openMongo, type MongoHandle } from './mongo.ts';
import type { Metric } from './sql.ts';
import { openVectorStore, type VectorItem, type VectorStore } from './vector-store.ts';

const PG = process.env.FLEET_TEST_PG_URL;
const MONGO = process.env.FLEET_TEST_MONGO_URL;
const run = randomBytes(4).toString('hex');
const refused = async (p: Promise<unknown>, reason: string) => assert.rejects(p, (e: unknown) => e instanceof DatastoreError && e.reason === reason);

/** A seeded generator, so a failure reproduces. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 - 0.5; };
}
const DIMS = 8;
const rand = rng(42);
const vec = () => Array.from({ length: DIMS }, rand);
const ITEMS: VectorItem[] = Array.from({ length: 300 }, (_, i) => ({ id: `i${i}`, embedding: vec(), metadata: { group: i % 3 === 0 ? 'a' : 'b', n: i } }));
const QUERIES = Array.from({ length: 5 }, vec);

const dot = (a: readonly number[], b: readonly number[]) => a.reduce((s, x, i) => s + x * b[i], 0);
/** Brute force in JS: the true order, by the metric's distance. */
function truth(metric: Metric, q: number[]): string[] {
  const dist = (e: number[]) => {
    if (metric === 'cosine') return 1 - dot(q, e) / Math.sqrt(dot(q, q) * dot(e, e));
    if (metric === 'l2') return Math.hypot(...e.map((x, i) => x - q[i]));
    return -dot(e, q);
  };
  return [...ITEMS].sort((a, b) => dist(a.embedding) - dist(b.embedding)).map((x) => x.id);
}

describe(PG ? 'pgvector against a real Postgres (FLEET_TEST_PG_URL)' : 'pgvector against a real Postgres: skipped, FLEET_TEST_PG_URL is not set', { skip: !PG }, () => {
  let store: VectorStore;
  const name = (s: string) => `t_${run}_${s}`;
  before(async () => { store = await openVectorStore(PG!); });
  after(async () => {
    for (const s of ['cosine', 'l2', 'inner_product', 'ivf', 'hy', 'up', 'dims', 'left']) await store.dropCollection(name(s)).catch(() => undefined);
    await store.close();
  });

  test('ping answers the server and pgvector versions', async () => {
    await store.ensureCollection(name('cosine'), { dimensions: DIMS });
    const p = await store.ping();
    assert.match(p.version, /^\d+/);
    assert.match(p.vector ?? '', /^\d+\.\d+/);
  });

  for (const metric of ['cosine', 'l2', 'inner_product'] as const) {
    test(`kNN under ${metric}: exact search matches brute force, and HNSW agrees on the top hit`, async () => {
      await store.ensureCollection(name(metric), { dimensions: DIMS, metric });
      assert.equal(await store.upsert(name(metric), ITEMS), ITEMS.length);
      for (const q of QUERIES) {
        const want = truth(metric, q);
        const exact = await store.search(name(metric), q, { k: 5, exact: true });
        assert.deepEqual(exact.map((h) => h.id), want.slice(0, 5));
        for (let i = 1; i < exact.length; i++) assert.ok(exact[i - 1].distance <= exact[i].distance && exact[i - 1].score >= exact[i].score);
        const approx = await store.search(name(metric), q, { k: 5, efSearch: 100 });
        assert.equal(approx[0].id, exact[0].id, 'HNSW and exact agree on the nearest');
        assert.equal(approx.length, 5);
      }
      const many = await store.search(name(metric), QUERIES[0], { k: 100 });
      assert.equal(many.length, 100, 'k above HNSW\'s default ef_search (40) still returns k');
      const hit = (await store.search(name(metric), ITEMS[7].embedding, { k: 1, exact: true }))[0];
      if (metric !== 'inner_product') assert.equal(hit.id, 'i7', 'an item is its own nearest neighbour');
      assert.deepEqual(hit.embedding.map((x) => Math.round(x * 1e5)), ITEMS.find((x) => x.id === hit.id)!.embedding.map((x) => Math.round(x * 1e5)));
    });
  }

  test('IVFFlat: probing every list is exact; a metadata filter keeps only matching items, k of them', async () => {
    await store.ensureCollection(name('ivf'), { dimensions: DIMS, metric: 'l2', index: 'ivfflat', lists: 4 });
    await store.upsert(name('ivf'), ITEMS);
    assert.equal(await store.reindex(name('ivf')), true, 'IVFFlat trained on the rows now in');
    const q = QUERIES[0];
    assert.equal((await store.search(name('ivf'), q, { k: 50 })).length, 50, 'one probe (the default) still returns k: iterative scan');
    const all = await store.search(name('ivf'), q, { k: 5, probes: 4 });
    assert.deepEqual(all.map((h) => h.id), truth('l2', q).slice(0, 5));
    const onlyA = await store.search(name('ivf'), q, { k: 10, filter: { group: 'a' }, probes: 4 });
    assert.equal(onlyA.length, 10);
    assert.ok(onlyA.every((h) => h.metadata?.group === 'a'));
    assert.deepEqual(onlyA.map((h) => h.id), truth('l2', q).filter((id) => Number(id.slice(1)) % 3 === 0).slice(0, 10));
    const hnswFiltered = await store.search(name('cosine'), q, { k: 10, filter: { group: 'a' } });
    assert.equal(hnswFiltered.length, 10, 'HNSW with a filter still returns k (iterative scan)');
    assert.ok(hnswFiltered.every((h) => h.metadata?.group === 'a'));
    assert.deepEqual(await store.search(name('ivf'), q, { filter: { group: 'none' } }), []);
  });

  test('hybrid search fuses words and meaning: a hit in both lists ranks first, and each list alone still counts', async () => {
    const c = name('hy');
    await store.ensureCollection(c, { dimensions: 3, textSearch: 'english' });
    await store.upsert(c, [
      { id: 'both', embedding: [1, 0, 0], content: 'The keeper rolls a canary release back', metadata: { k: 1 } },
      { id: 'meaning', embedding: [0.99, 0.1, 0], content: 'Unrelated words about cooking', metadata: { k: 1 } },
      { id: 'words', embedding: [0, 0, 1], content: 'A canary release in the mines', metadata: { k: 2 } },
      { id: 'neither', embedding: [0, 1, 0], content: 'Nothing here' },
    ]);
    const hits = await store.hybridSearch(c, { text: 'canary releases', embedding: [1, 0, 0], k: 3 });
    assert.equal(hits[0].id, 'both');
    assert.deepEqual([hits[0].vectorRank, hits[0].textRank], [1, 1]);
    assert.ok(Math.abs(hits[0].score - 2 / 61) < 1e-12);
    assert.deepEqual(new Set(hits.slice(1).map((h) => h.id)), new Set(['meaning', 'words']));
    const filtered = await store.hybridSearch(c, { text: 'canary', embedding: [1, 0, 0], filter: { k: 2 } });
    assert.deepEqual(filtered.map((h) => h.id), ['words']);
    const big = await store.hybridSearch(name('cosine'), { text: 'x', embedding: QUERIES[1], k: 20 });
    assert.equal(big.length, 20, 'hybrid depth above 40 on HNSW');
    assert.deepEqual(big.map((h) => h.vectorRank), Array.from({ length: 20 }, (_, i) => i + 1));
    const noText = await store.hybridSearch(c, { text: '  ', embedding: [0, 1, 0], k: 1 });
    assert.deepEqual(noText.map((h) => [h.id, h.textRank]), [['neither', undefined]]);
  });

  test('upsert is idempotent and replaces; get keeps the order asked; delete counts; the last duplicate in a batch wins', async () => {
    const c = name('up');
    await store.ensureCollection(c, { dimensions: 2, metric: 'l2', index: 'none' });
    await store.ensureCollection(c, { dimensions: 2, metric: 'l2', index: 'none' }); // again: no error
    const items = [{ id: 'a', embedding: [0, 0], content: 'one', metadata: { v: 1 } }, { id: 'b', embedding: [1, 1] }];
    assert.equal(await store.upsert(c, items), 2);
    assert.equal(await store.upsert(c, items), 2);
    assert.equal((await store.search(c, [0, 0], { k: 100 })).length, 2, 'the same items twice are still two');
    assert.equal(await store.upsert(c, [{ id: 'a', embedding: [5, 5] }, { id: 'a', embedding: [2, 2], content: 'two' }]), 1);
    assert.deepEqual(await store.get(c, ['b', 'zz', 'a']), [{ id: 'b', embedding: [1, 1] }, { id: 'a', embedding: [2, 2], content: 'two' }]);
    assert.equal(await store.delete(c, ['a', 'zz']), 1);
    assert.equal(await store.delete(c, []), 0);
    assert.equal(await store.upsert(c, []), 0);
    assert.equal(await store.dropCollection(c), true);
    assert.equal(await store.dropCollection(c), false);
    await refused(store.search(c, [0, 0]), 'no_collection');
    // Another process (here, another store) makes it again with other dimensions and metric: this one follows.
    const other = await openVectorStore(PG!);
    await store.ensureCollection(c, { dimensions: 2, metric: 'l2', index: 'none' });
    await other.dropCollection(c);
    await other.ensureCollection(c, { dimensions: 3, metric: 'cosine' });
    await other.close();
    assert.equal(await store.upsert(c, [{ id: 'z', embedding: [1, 0, 0] }]), 1, 'the new spec, not a cached one');
    assert.equal(await store.reindex(c), true);
  });

  test('reindex drops the invalid index a failed concurrent rebuild leaves behind, and only that one', async () => {
    const c = name('left');
    await store.ensureCollection(c, { dimensions: 2, metric: 'l2' });
    await store.upsert(c, [{ id: 'a', embedding: [0, 0], content: 'same' }, { id: 'b', embedding: [1, 1], content: 'same' }]);
    // A concurrent build that fails (a unique index over duplicates) leaves an invalid index under the name given.
    const raw = new pg.Client({ connectionString: PG });
    await raw.connect();
    const invalid = async () => (await raw.query("SELECT c.relname FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE i.indrelid = to_regclass($1) AND NOT i.indisvalid ORDER BY 1", [`vec_${c}`])).rows.map((r) => r.relname);
    try {
      await assert.rejects(raw.query(`CREATE UNIQUE INDEX CONCURRENTLY "vec_${c}_ann_ccnew" ON "vec_${c}" (content)`));
      await assert.rejects(raw.query(`CREATE UNIQUE INDEX CONCURRENTLY "vec_${c}_other" ON "vec_${c}" (content)`));
      assert.deepEqual(await invalid(), [`vec_${c}_ann_ccnew`, `vec_${c}_other`]);
      assert.equal(await store.reindex(c), true);
      assert.deepEqual(await invalid(), [`vec_${c}_other`], 'the rebuild leftover is gone; an index that is not its own is left alone');
      // A reindex of the same collection already running (its session lock held elsewhere) is refused, not run into.
      await raw.query("SELECT pg_advisory_lock(hashtext('fleet_vector_reindex'), hashtext($1))", [c]);
      await refused(store.reindex(c), 'failed');
      await raw.query("SELECT pg_advisory_unlock(hashtext('fleet_vector_reindex'), hashtext($1))", [c]);
      assert.equal(await store.reindex(c), true, 'and runs once the other is done');
    } finally {
      await raw.end();
    }
    assert.equal((await store.search(c, [0, 0], { k: 2 })).length, 2);
  });

  test('refusals: bad names, wrong dimensions, a changed spec, and an injection attempt that reaches no SQL', async () => {
    const c = name('dims');
    await store.ensureCollection(c, { dimensions: 3 });
    await refused(store.upsert(c, [{ id: 'x', embedding: [1, 2] }]), 'bad_dimensions');
    await refused(store.search(c, [1, 2, 3, 4]), 'bad_dimensions');
    await refused(store.hybridSearch(c, { text: 'x', embedding: [1] }), 'bad_dimensions');
    await refused(store.ensureCollection(c, { dimensions: 4 }), 'mismatch');
    await refused(store.ensureCollection(c, { dimensions: 3, index: 'ivfflat' }), 'mismatch');
    assert.deepEqual((await store.search(c, [1, 0, 0], { exact: true })).length, 0, 'the refused ivfflat request added nothing');
    for (const bad of ['Bad', 'x; DROP TABLE fleet_vector_collections', 'a"b', '']) {
      await refused(store.ensureCollection(bad, { dimensions: 3 }), 'bad_name');
      await refused(store.search(bad, [1, 2, 3]), 'bad_name');
      await refused(store.dropCollection(bad), 'bad_name');
    }
    await refused(store.search(name('never'), [1, 2, 3]), 'no_collection');
    await refused(store.upsert(c, [{ id: '', embedding: [1, 2, 3] }]), 'bad_argument');
    // Values are parameters: quotes and SQL in ids, content and metadata are stored as they are.
    const evil = "x'); DROP TABLE fleet_vector_collections; --";
    assert.equal(await store.upsert(c, [{ id: evil, embedding: [1, 0, 0], content: evil, metadata: { evil } }]), 1);
    assert.deepEqual(await store.get(c, [evil]), [{ id: evil, embedding: [1, 0, 0], content: evil, metadata: { evil } }]);
    assert.ok((await store.ping()).version);
  });
});

describe('pgvector with a wrong password or no server: fails fast, redacted', { skip: !PG && 'FLEET_TEST_PG_URL is not set' }, () => {
  test('a wrong password and a closed port are refused without the URL, user or password in the error', async () => {
    const wrong = PG!.replace(/:\/\/([^:@/]+):([^@/]*)@/, '://$1:wrongpass-zzq9@');
    await assert.rejects(openVectorStore(wrong, { connectTimeoutMs: 3000 }), (e: unknown) => {
      assert.ok(e instanceof DatastoreError);
      const user = /:\/\/([^:@/]+):/.exec(PG!)?.[1] ?? '';
      for (const leak of ['wrongpass-zzq9', 'postgres://', ...(user.length >= 3 ? [user] : [])]) assert.ok(!e.message.includes(leak), `${leak} in ${e.message}`);
      return true;
    });
    const t0 = Date.now();
    await refused(openVectorStore('postgres://u:secretpw@127.0.0.1:1/db', { connectTimeoutMs: 1000 }), 'unreachable');
    assert.ok(Date.now() - t0 < 5000);
  });
});

describe(MONGO ? 'MongoDB against a real server (FLEET_TEST_MONGO_URL)' : 'MongoDB against a real server: skipped, FLEET_TEST_MONGO_URL is not set', { skip: !MONGO }, () => {
  let m: MongoHandle;
  before(async () => { m = await openMongo(MONGO!); });
  after(async () => { await m.client.db(`t_${run}`).dropDatabase().catch(() => undefined); await m.close(); });

  test('opens, pings with the server version, and uses the URL\'s database (fleet when it names none)', async () => {
    assert.match((await m.ping()).version, /^\d+\.\d+/);
    const named = /\/([^/?]+)(\?|$)/.exec(MONGO!.replace(/^mongodb(\+srv)?:\/\/[^/]*/, ''))?.[1];
    assert.equal(m.db.databaseName, named ?? 'fleet');
    const db = m.client.db(`t_${run}`);
    await db.collection('things').insertMany([{ _id: 'a' as never, n: 1 }, { _id: 'b' as never, n: 2 }]);
    assert.deepEqual(await db.collection('things').find({ n: { $gt: 1 } }).toArray(), [{ _id: 'b', n: 2 }]);
  });

  test('a wrong password and a closed port are refused fast, without the URL, user or password in the error', async () => {
    const wrong = MONGO!.replace(/:\/\/([^:@/]+):([^@/]*)@/, '://$1:wrongpass-zzq9@');
    await assert.rejects(openMongo(wrong, { timeoutMs: 3000 }), (e: unknown) => {
      assert.ok(e instanceof DatastoreError && e.reason === 'unreachable');
      assert.ok(!e.message.includes('wrongpass-zzq9') && !e.message.includes('mongodb://'), e.message);
      return true;
    });
    const t0 = Date.now();
    await refused(openMongo('mongodb://u:secretpw@127.0.0.1:1/x', { timeoutMs: 1000 }), 'unreachable');
    assert.ok(Date.now() - t0 < 5000);
  });
});

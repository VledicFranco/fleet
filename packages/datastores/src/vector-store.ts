// Postgres with pgvector as a vector store (ADR-012): collections of {id, embedding, content, metadata}, one table each
// (`vec_<name>`, listed in `fleet_vector_collections`), searched exactly or through an HNSW or IVFFlat index under
// cosine, L2 or inner-product distance, filtered by metadata, and searched by words and meaning at once (hybrid,
// reciprocal rank fusion). The SQL and every rule on input are in sql.ts; this file runs them on a `pg` pool. Errors
// leave as DatastoreError with the connection string's URL and credentials redacted.

import pg from 'pg';
import pgvector from 'pgvector';
import { DatastoreError, pgReason } from './errors.ts';
import { reciprocalRankFusion } from './fusion.ts';
import {
  CATALOG_EXISTS, CATALOG_GET, CATALOG_INSERT, LOCK_SQL, MAX_K, SETUP_SQL, checkCollectionOptions, checkEmbedding, checkFilter, checkIds, checkName,
  checkSearch, createCollectionSql, deleteSql, dropSql, getSql, hasIterativeScan, reindexSql, dropLeftoversSql, INVALID_INDEXES_SQL, REINDEX_LOCK_SQL, REINDEX_UNLOCK_SQL, scoreOf, searchSql, textSearchSql, upsertSql,
  type CollectionOptions, type CollectionSpec, type IndexKind, type Metric, type SearchOptions,
} from './sql.ts';
import { parseStoreUrl, redactError } from './url.ts';

export interface VectorItem {
  id: string;
  embedding: number[];
  content?: string;
  metadata?: Record<string, unknown>;
}
/** A search hit: `distance` is pgvector's (smaller is nearer); `score` is higher-is-better (see scoreOf). */
export type VectorHit = VectorItem & { distance: number; score: number };
/** A hybrid hit: `score` is its reciprocal-rank-fusion score; its rank and value in each list it came from. */
export type HybridHit = VectorItem & {
  score: number;
  vectorRank?: number;
  textRank?: number;
  distance?: number;
  textScore?: number;
};

export interface HybridOptions {
  text: string;
  embedding: number[];
  k?: number;
  /** RRF's constant (default 60): larger flattens the difference between ranks. */
  rrfK?: number;
  filter?: Record<string, unknown>;
  /** How many candidates each list contributes before fusion (default max(4k, 40), at most 1000). */
  candidates?: number;
  efSearch?: number;
  probes?: number;
}

export interface Collection { name: string; dimensions: number; metric: Metric; index: IndexKind; textSearch: string }

export interface VectorStore {
  ensureCollection(name: string, options: CollectionOptions): Promise<Collection>;
  upsert(name: string, items: VectorItem[]): Promise<number>;
  search(name: string, query: number[], options?: SearchOptions): Promise<VectorHit[]>;
  hybridSearch(name: string, options: HybridOptions): Promise<HybridHit[]>;
  get(name: string, ids: string[]): Promise<VectorItem[]>;
  delete(name: string, ids: string[]): Promise<number>;
  /**
   * Rebuilds the collection's ANN index from the rows it holds now; false when it has none (index 'none'). An IVFFlat
   * index trains its lists on the rows present when it is built, and ensureCollection builds it on an empty table: call
   * this once the bulk of the data is in (and again after the data changes a lot). HNSW needs it only to compact.
   */
  reindex(name: string): Promise<boolean>;
  /** Whether there was one to drop. */
  dropCollection(name: string): Promise<boolean>;
  /** The server's version and pgvector's (absent until the extension is created). */
  ping(): Promise<{ version: string; vector?: string }>;
  close(): Promise<void>;
}

export interface VectorStoreOptions {
  /** How long connecting may take (default 5000 ms). */
  connectTimeoutMs?: number;
  /** How long one statement may run (default 60000 ms). */
  statementTimeoutMs?: number;
  /** The pool's size (default 5). */
  max?: number;
  application?: string;
  /** How long one reindex call may run in all (default 3600000 ms, an hour; its cleanup after a failure 30 s more). */
  reindexTimeoutMs?: number;
}

const UPSERT_BATCH = 500;
/** How long the cleanup after a failed reindex may take, past its deadline. */
const CLEANUP_MS = 30_000;

interface Row { id: string; embedding: string; content: string | null; metadata: Record<string, unknown> | null }
const toItem = (r: Row): VectorItem => {
  const item: VectorItem = { id: r.id, embedding: pgvector.fromSql(r.embedding) as number[] };
  if (r.content !== null) item.content = r.content;
  if (r.metadata && Object.keys(r.metadata).length) item.metadata = r.metadata;
  return item;
};

/**
 * Opens a pool on `url` (postgres:// or postgresql://) and checks it with one round trip, so a wrong address or
 * password fails here, within `connectTimeoutMs`. Nothing is created until ensureCollection.
 */
export async function openVectorStore(url: string, opts: VectorStoreOptions = {}): Promise<VectorStore> {
  parseStoreUrl(url, ['postgres', 'postgresql']);
  const reindexTimeoutMs = opts.reindexTimeoutMs ?? 3_600_000;
  if (!Number.isInteger(reindexTimeoutMs) || reindexTimeoutMs < 1) throw new DatastoreError('bad_argument', 'reindexTimeoutMs is a whole number of milliseconds');
  const fail = (e: unknown): never => {
    if (e instanceof DatastoreError) throw e;
    // Only the server's own errors carry a SQLSTATE; anything else (a socket, a timeout) is the store being unreachable.
    throw new DatastoreError(e instanceof pg.DatabaseError ? pgReason(e.code) : 'unreachable', redactError(e, url));
  };
  const pool = new pg.Pool({
    connectionString: url,
    max: opts.max ?? 5,
    connectionTimeoutMillis: opts.connectTimeoutMs ?? 5000,
    statement_timeout: opts.statementTimeoutMs ?? 60_000,
    application_name: opts.application ?? 'fleet-datastores',
  });
  // An idle client losing its server must not become an uncaught 'error' that ends the process: the next query fails.
  pool.on('error', () => undefined);
  try {
    await pool.query('SELECT 1');
  } catch (e) {
    await pool.end().catch(() => undefined);
    fail(e);
  }

  let vectorVersion: string | undefined;

  async function extensionVersion(): Promise<string | undefined> {
    if (vectorVersion) return vectorVersion;
    const r = await pool.query<{ extversion: string }>("SELECT extversion FROM pg_extension WHERE extname = 'vector'");
    vectorVersion = r.rows[0]?.extversion;
    return vectorVersion;
  }

  /**
   * The collection's spec, read from the catalog on every call (one primary-key lookup): never cached, so a collection
   * another process dropped and made again with other dimensions or another metric is used as it is now.
   */
  async function collection(name: string): Promise<Collection> {
    checkName(name);
    const missing = () => new DatastoreError('no_collection', `no collection named ${name}; call ensureCollection first`);
    let row: { dimensions: number; metric: Metric; index_kind: IndexKind; text_search: string } | undefined;
    try {
      row = (await pool.query<{ dimensions: number; metric: Metric; index_kind: IndexKind; text_search: string }>(CATALOG_GET, [name])).rows[0];
    } catch (e) {
      if ((e as { code?: string })?.code === '42P01') throw missing(); // no catalog yet: no collection at all
      throw e;
    }
    if (!row) throw missing();
    return { name, dimensions: row.dimensions, metric: row.metric, index: row.index_kind, textSearch: row.text_search };
  }

  /** `f` in one transaction on one client, after `settings` (set_config, transaction-local). */
  async function inTransaction<T>(settings: Array<[string, string]>, f: (c: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const [k, v] of settings) await client.query('SELECT set_config($1, $2, true)', [k, v]);
      const out = await f(client);
      await client.query('COMMIT');
      return out;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  }

  /** A store method: its refusals and the server's errors leave as DatastoreError, redacted. */
  const wrap = <A extends unknown[], R>(f: (...a: A) => Promise<R>) => async (...a: A): Promise<R> => {
    try { return await f(...a); } catch (e) { return fail(e); }
  };

  const store: VectorStore = {
    ensureCollection: wrap(async (name: string, options: CollectionOptions) => {
      checkName(name);
      const s: CollectionSpec = checkCollectionOptions(options);
      const got: Collection = { name, dimensions: s.dimensions, metric: s.metric, index: s.index, textSearch: s.textSearch };
      await inTransaction([], async (c) => {
        await c.query(LOCK_SQL);
        for (const sql of SETUP_SQL) await c.query(sql);
        // Checked before any DDL: a request that differs must not add an index to the collection it is then refused.
        const was = (await c.query<{ dimensions: number; metric: Metric; index_kind: IndexKind; text_search: string }>(CATALOG_GET, [name])).rows[0];
        if (was && (was.dimensions !== s.dimensions || was.metric !== s.metric || was.index_kind !== s.index || was.text_search !== s.textSearch)) {
          throw new DatastoreError('mismatch',
            `collection ${name} exists with ${was.dimensions} dimensions, ${was.metric}, index ${was.index_kind}, text ${was.text_search}; drop it to change that`);
        }
        for (const sql of createCollectionSql(name, s)) await c.query(sql);
        await c.query(CATALOG_INSERT, [name, s.dimensions, s.metric, s.index, s.textSearch]);
      });
      vectorVersion = undefined;
      return got;
    }),

    upsert: wrap(async (name: string, items: VectorItem[]) => {
      const c = await collection(name);
      if (!Array.isArray(items)) throw new DatastoreError('bad_argument', 'items is an array');
      // One row per id, the last one given winning: Postgres refuses to update a row twice in one statement.
      const byId = new Map<string, VectorItem>();
      for (const it of items) {
        if (!it || typeof it !== 'object') throw new DatastoreError('bad_argument', 'an item is {id, embedding, content?, metadata?}');
        checkIds([it.id]);
        checkEmbedding(it.embedding, c.dimensions, `item ${it.id}'s embedding`);
        if (it.content !== undefined && it.content !== null && typeof it.content !== 'string') throw new DatastoreError('bad_argument', `item ${it.id}'s content is text`);
        checkFilter(it.metadata); // the same rule: a plain object
        byId.delete(it.id);
        byId.set(it.id, it);
      }
      const rows = [...byId.values()];
      if (!rows.length) return 0;
      let count = 0;
      await inTransaction([], async (client) => {
        for (let i = 0; i < rows.length; i += UPSERT_BATCH) {
          const batch = rows.slice(i, i + UPSERT_BATCH);
          const r = await client.query(upsertSql(name), [
            batch.map((x) => x.id),
            batch.map((x) => pgvector.toSql(x.embedding)),
            batch.map((x) => x.content ?? null),
            batch.map((x) => JSON.stringify(x.metadata ?? {})),
          ]);
          count += r.rowCount ?? 0;
        }
      });
      return count;
    }),

    search: wrap(async (name: string, query: number[], options: SearchOptions = {}) => {
      const c = await collection(name);
      checkEmbedding(query, c.dimensions, 'the query');
      const q = checkSearch(options, hasIterativeScan(await extensionVersion()));
      const rows = await inTransaction(q.settings, async (client) =>
        (await client.query<Row & { distance: number }>(searchSql(name, c.metric), [pgvector.toSql(query), q.filter, q.k])).rows);
      // relaxed_order (IVFFlat's iterative scan) may return rows slightly out of order: put them back.
      return rows.map((r) => ({ ...toItem(r), distance: Number(r.distance), score: scoreOf(c.metric, Number(r.distance)) }))
        .sort((a, b) => a.distance - b.distance);
    }),

    hybridSearch: wrap(async (name: string, o: HybridOptions) => {
      const c = await collection(name);
      if (!o || typeof o.text !== 'string') throw new DatastoreError('bad_argument', 'hybridSearch needs {text, embedding}');
      checkEmbedding(o.embedding, c.dimensions, 'the query');
      const k = checkSearch({ k: o.k }).k;
      const depth = checkSearch({ k: o.candidates ?? Math.min(MAX_K, Math.max(4 * k, 40)) }).k;
      const base = checkSearch({ k, filter: o.filter, efSearch: o.efSearch, probes: o.probes }, hasIterativeScan(await extensionVersion()), depth);
      const rrfK = o.rrfK ?? 60;
      if (typeof rrfK !== 'number' || !Number.isFinite(rrfK) || rrfK < 0 || rrfK > 10_000) throw new DatastoreError('bad_argument', 'rrfK is a number from 0 to 10000');
      const [vec, txt] = await inTransaction(base.settings, async (client) => [
        // Sorted by distance: IVFFlat's relaxed-order iterative scan may return rows slightly out of order.
        (await client.query<Row & { distance: number }>(searchSql(name, c.metric), [pgvector.toSql(o.embedding), base.filter, depth])).rows
          .sort((a, b) => Number(a.distance) - Number(b.distance)),
        o.text.trim() ? (await client.query<Row & { rank: number }>(textSearchSql(name, c.textSearch), [o.text, base.filter, depth])).rows : [],
      ] as const);
      const rows = new Map<string, Row>();
      for (const r of [...vec, ...txt]) rows.set(r.id, r);
      const vd = new Map(vec.map((r) => [r.id, Number(r.distance)]));
      const ts = new Map(txt.map((r) => [r.id, Number(r.rank)]));
      return reciprocalRankFusion([vec.map((r) => r.id), txt.map((r) => r.id)], rrfK).slice(0, base.k).map((f) => {
        const hit: HybridHit = { ...toItem(rows.get(f.id)!), score: f.score };
        if (f.ranks[0] !== undefined) { hit.vectorRank = f.ranks[0]; hit.distance = vd.get(f.id); }
        if (f.ranks[1] !== undefined) { hit.textRank = f.ranks[1]; hit.textScore = ts.get(f.id); }
        return hit;
      });
    }),

    get: wrap(async (name: string, ids: string[]) => {
      await collection(name);
      checkIds(ids);
      if (!ids.length) return [];
      const found = new Map((await pool.query<Row>(getSql(name), [ids])).rows.map((r) => [r.id, toItem(r)]));
      return [...new Set(ids)].flatMap((id) => (found.has(id) ? [found.get(id)!] : []));
    }),

    delete: wrap(async (name: string, ids: string[]) => {
      await collection(name);
      checkIds(ids);
      if (!ids.length) return 0;
      return (await pool.query(deleteSql(name), [ids])).rowCount ?? 0;
    }),

    reindex: wrap(async (name: string) => {
      const c = await collection(name);
      if (c.index === 'none') return false;
      // On one client, under a per-collection session lock (a second reindex is refused, never run into this one, whose
      // building index would look like a leftover). The whole call has one deadline, reindexTimeoutMs: each statement
      // gets what is left of it, the cleanup after a failure at most CLEANUP_MS more. A failed REINDEX CONCURRENTLY
      // leaves an invalid _ccnew or _ccold index every write would keep maintaining: those are dropped before and after.
      const deadline = Date.now() + reindexTimeoutMs;
      const client = await pool.connect();
      const budget = async (ms: number) => { await client.query("SELECT set_config('statement_timeout', $1, false)", [String(Math.max(1, Math.floor(ms)))]); };
      /** Each statement gets what is left until `until`, not a fresh budget of its own. */
      const dropLeftovers = async (until: number) => {
        await budget(until - Date.now());
        const invalid = (await client.query<{ relname: string }>(INVALID_INDEXES_SQL, [`vec_${name}`])).rows.map((r) => r.relname);
        for (const sql of dropLeftoversSql(name, invalid)) {
          await budget(until - Date.now());
          await client.query(sql);
        }
      };
      let locked = false;
      try {
        locked = (await client.query<{ ok: boolean }>(REINDEX_LOCK_SQL, [name])).rows[0]?.ok === true;
        if (!locked) throw new DatastoreError('failed', `collection ${name} is being reindexed already`);
        await dropLeftovers(deadline);
        try {
          await budget(deadline - Date.now());
          await client.query(reindexSql(name));
        } catch (e) {
          await dropLeftovers(Date.now() + CLEANUP_MS).catch(() => undefined);
          throw e;
        }
      } finally {
        // A client whose timeout or lock could not be undone is closed, not pooled: its session ends and takes them.
        let clean = await client.query('RESET statement_timeout').then(() => true, () => false);
        if (locked) clean = await client.query<{ ok: boolean }>(REINDEX_UNLOCK_SQL, [name]).then((r) => clean && r.rows[0]?.ok === true, () => false);
        client.release(!clean);
      }
      return true;
    }),

    dropCollection: wrap(async (name: string) => {
      checkName(name);
      const catalog = (await pool.query<{ ok: boolean }>(CATALOG_EXISTS)).rows[0]?.ok;
      if (!catalog) return false;
      const [drop, forget] = dropSql(name);
      return inTransaction([], async (c) => {
        await c.query(LOCK_SQL);
        await c.query(drop);
        return ((await c.query(forget, [name])).rowCount ?? 0) > 0;
      });
    }),

    ping: wrap(async () => {
      const r = await pool.query<{ version: string; vector: string | null }>(
        "SELECT current_setting('server_version') AS version, (SELECT extversion FROM pg_extension WHERE extname = 'vector') AS vector");
      const row = r.rows[0];
      vectorVersion = row.vector ?? undefined;
      return row.vector ? { version: row.version, vector: row.vector } : { version: row.version };
    }),

    close: async () => { await pool.end().catch(() => undefined); },
  };
  return store;
}

// The vector store's rules and SQL, pure: what a collection name, its options and a query may be, and the statements
// built from them. Identifiers are never taken from a caller as such: a collection name must match NAME_RE and becomes
// the table `vec_<name>`; the metric, index kind and text-search configuration come from closed lists; every value is
// a $n parameter. The only numbers written into SQL text are index options, checked to be whole numbers in range.

import { DatastoreError } from './errors.ts';

export type Metric = 'cosine' | 'l2' | 'inner_product';
export type IndexKind = 'hnsw' | 'ivfflat' | 'none';

export const METRICS: readonly Metric[] = ['cosine', 'l2', 'inner_product'];
export const INDEX_KINDS: readonly IndexKind[] = ['hnsw', 'ivfflat', 'none'];
/** Postgres's built-in text-search configurations; 'simple' (no stemming, any language) is the default. */
export const TEXT_SEARCH = ['simple', 'arabic', 'armenian', 'basque', 'catalan', 'danish', 'dutch', 'english', 'finnish', 'french', 'german', 'greek',
  'hindi', 'hungarian', 'indonesian', 'irish', 'italian', 'lithuanian', 'nepali', 'norwegian', 'portuguese', 'romanian', 'russian', 'serbian',
  'spanish', 'swedish', 'tamil', 'turkish', 'yiddish'] as const;

/** A collection name: a lower-case letter, then lower-case letters, digits or _, at most 48 in all. */
export const NAME_RE = /^[a-z][a-z0-9_]{0,47}$/;
/** pgvector's limits: a vector column holds up to 16,000 dimensions; HNSW and IVFFlat index up to 2,000. */
export const MAX_DIMENSIONS = 16_000;
export const MAX_INDEXED_DIMENSIONS = 2_000;
/** The catalog table: one row per collection, so a search knows its dimensions, metric and text configuration. */
export const CATALOG = 'fleet_vector_collections';

/** Per metric: pgvector's distance operator and the operator class its indexes use. */
export const OPS: Record<Metric, { op: '<=>' | '<->' | '<#>'; opclass: string }> = {
  cosine: { op: '<=>', opclass: 'vector_cosine_ops' },
  l2: { op: '<->', opclass: 'vector_l2_ops' },
  inner_product: { op: '<#>', opclass: 'vector_ip_ops' },
};

/**
 * A hit's score from its distance, higher is better: cosine similarity (1 - cosine distance) for cosine; for l2 the
 * negated distance; for inner product the inner product itself (pgvector's <#> is the negated inner product).
 */
export function scoreOf(metric: Metric, distance: number): number {
  return metric === 'cosine' ? 1 - distance : -distance;
}

export function checkName(name: unknown): string {
  if (typeof name !== 'string' || !NAME_RE.test(name)) {
    throw new DatastoreError('bad_name', 'a collection name is a lower-case letter, then lower-case letters, digits or _, at most 48 characters');
  }
  return name;
}

/** The table and index names of a collection, double-quoted (safe: the name matched NAME_RE). */
export function tableOf(name: string) {
  const n = checkName(name);
  return { table: `"vec_${n}"`, ann: `"vec_${n}_ann"`, tsv: `"vec_${n}_tsv"`, meta: `"vec_${n}_meta"` };
}

const whole = (v: unknown, min: number, max: number, what: string): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw new DatastoreError('bad_argument', `${what} is a whole number from ${min} to ${max}`);
  return v;
};

export interface CollectionOptions {
  dimensions: number;
  metric?: Metric;
  index?: IndexKind;
  /** IVFFlat's number of lists (default 100). */
  lists?: number;
  /** HNSW's connections per layer (default 16). */
  m?: number;
  /** HNSW's candidate list size while building (default 64). */
  efConstruction?: number;
  /** The text-search configuration for hybrid search (default 'simple'). */
  textSearch?: typeof TEXT_SEARCH[number];
}

export interface CollectionSpec {
  dimensions: number;
  metric: Metric;
  index: IndexKind;
  lists: number;
  m: number;
  efConstruction: number;
  textSearch: typeof TEXT_SEARCH[number];
}

export function checkCollectionOptions(o: CollectionOptions | undefined): CollectionSpec {
  if (!o || typeof o !== 'object') throw new DatastoreError('bad_argument', 'ensureCollection needs {dimensions}');
  const dimensions = whole(o.dimensions, 1, MAX_DIMENSIONS, 'dimensions');
  const metric = o.metric ?? 'cosine';
  if (!METRICS.includes(metric)) throw new DatastoreError('bad_argument', `metric is one of ${METRICS.join(', ')}`);
  const index = o.index ?? 'hnsw';
  if (!INDEX_KINDS.includes(index)) throw new DatastoreError('bad_argument', `index is one of ${INDEX_KINDS.join(', ')}`);
  if (index !== 'none' && dimensions > MAX_INDEXED_DIMENSIONS) {
    throw new DatastoreError('bad_dimensions', `an ${index} index takes at most ${MAX_INDEXED_DIMENSIONS} dimensions; use index: 'none' (exact search) for ${dimensions}`);
  }
  const textSearch = o.textSearch ?? 'simple';
  if (!(TEXT_SEARCH as readonly string[]).includes(textSearch)) throw new DatastoreError('bad_argument', `textSearch is one of ${TEXT_SEARCH.join(', ')}`);
  return {
    dimensions, metric, index, textSearch,
    lists: o.lists === undefined ? 100 : whole(o.lists, 1, 32_768, 'lists'),
    m: o.m === undefined ? 16 : whole(o.m, 2, 100, 'm'),
    efConstruction: o.efConstruction === undefined ? 64 : whole(o.efConstruction, 4, 1000, 'efConstruction'),
  };
}

/** What every collection needs first (idempotent): the extension and the catalog. */
export const SETUP_SQL = [
  'CREATE EXTENSION IF NOT EXISTS vector',
  `CREATE TABLE IF NOT EXISTS ${CATALOG} (name text PRIMARY KEY, dimensions integer NOT NULL, metric text NOT NULL, index_kind text NOT NULL, `
    + 'text_search text NOT NULL, created_at timestamptz NOT NULL DEFAULT now())',
];

/**
 * The statements that make a collection's table and indexes (each idempotent). Run after SETUP_SQL, in one transaction
 * under LOCK_SQL, and only once the catalog shows no collection of that name with another spec.
 */
export function createCollectionSql(name: string, s: CollectionSpec): string[] {
  const t = tableOf(name);
  const { opclass } = OPS[s.metric];
  const out = [
    `CREATE TABLE IF NOT EXISTS ${t.table} (id text PRIMARY KEY, embedding vector(${s.dimensions}) NOT NULL, content text, metadata jsonb NOT NULL DEFAULT '{}'::jsonb, `
      + `tsv tsvector GENERATED ALWAYS AS (to_tsvector('${s.textSearch}'::regconfig, coalesce(content, ''))) STORED)`,
    `CREATE INDEX IF NOT EXISTS ${t.tsv} ON ${t.table} USING gin (tsv)`,
    `CREATE INDEX IF NOT EXISTS ${t.meta} ON ${t.table} USING gin (metadata jsonb_path_ops)`,
  ];
  if (s.index === 'hnsw') out.push(`CREATE INDEX IF NOT EXISTS ${t.ann} ON ${t.table} USING hnsw (embedding ${opclass}) WITH (m = ${s.m}, ef_construction = ${s.efConstruction})`);
  if (s.index === 'ivfflat') out.push(`CREATE INDEX IF NOT EXISTS ${t.ann} ON ${t.table} USING ivfflat (embedding ${opclass}) WITH (lists = ${s.lists})`);
  return out;
}

/** A transaction-scoped advisory lock key, so two processes creating collections at once do not race. */
export const LOCK_SQL = `SELECT pg_advisory_xact_lock(hashtext('${CATALOG}'))`;
export const CATALOG_INSERT = `INSERT INTO ${CATALOG} (name, dimensions, metric, index_kind, text_search) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (name) DO NOTHING`;
export const CATALOG_GET = `SELECT dimensions, metric, index_kind, text_search FROM ${CATALOG} WHERE name = $1`;
export const CATALOG_EXISTS = `SELECT to_regclass('${CATALOG}') IS NOT NULL AS ok`;

export const upsertSql = (name: string) => `INSERT INTO ${tableOf(name).table} (id, embedding, content, metadata) `
  + 'SELECT * FROM unnest($1::text[], $2::text[]::vector[], $3::text[], $4::text[]::jsonb[]) '
  + 'ON CONFLICT (id) DO UPDATE SET embedding = excluded.embedding, content = excluded.content, metadata = excluded.metadata';
export const getSql = (name: string) => `SELECT id, embedding::text AS embedding, content, metadata FROM ${tableOf(name).table} WHERE id = ANY($1::text[])`;
export const deleteSql = (name: string) => `DELETE FROM ${tableOf(name).table} WHERE id = ANY($1::text[])`;
export const dropSql = (name: string) => [`DROP TABLE IF EXISTS ${tableOf(name).table}`, `DELETE FROM ${CATALOG} WHERE name = $1`];

/** k nearest by `metric`: $1 the query vector, $2 the metadata filter (jsonb containment, '{}' matches all), $3 k. */
export function searchSql(name: string, metric: Metric): string {
  const { op } = OPS[metric];
  return `SELECT id, embedding::text AS embedding, content, metadata, embedding ${op} $1::vector AS distance FROM ${tableOf(name).table} `
    + `WHERE metadata @> $2::jsonb ORDER BY embedding ${op} $1::vector LIMIT $3`;
}

/** Full-text matches by ts_rank, best first: $1 the query text (websearch syntax), $2 the filter, $3 how many. */
export function textSearchSql(name: string, textSearch: string): string {
  if (!(TEXT_SEARCH as readonly string[]).includes(textSearch)) throw new DatastoreError('bad_argument', 'unknown text-search configuration');
  return `SELECT id, embedding::text AS embedding, content, metadata, ts_rank(tsv, q) AS rank FROM ${tableOf(name).table}, `
    + `websearch_to_tsquery('${textSearch}'::regconfig, $1) q WHERE tsv @@ q AND metadata @> $2::jsonb ORDER BY rank DESC, id LIMIT $3`;
}

export interface SearchOptions {
  k?: number;
  /** Only items whose metadata contains this object (jsonb @>). */
  filter?: Record<string, unknown>;
  /** Exact search: index scans off, every row compared. */
  exact?: boolean;
  /** HNSW's candidate list while searching (pgvector's hnsw.ef_search, default 40); at least k for k hits. */
  efSearch?: number;
  /** IVFFlat's lists probed (ivfflat.probes, default 1). */
  probes?: number;
}

export interface CheckedSearch { k: number; filter: string; settings: Array<[string, string]> }

export const MAX_K = 1000;

/** The filter as a JSON object text; refuses anything but a plain object. */
export function checkFilter(filter: unknown): string {
  if (filter === undefined) return '{}';
  if (filter === null || typeof filter !== 'object' || Array.isArray(filter)) throw new DatastoreError('bad_argument', 'filter is an object of metadata to match');
  return JSON.stringify(filter);
}

/** pgvector's default hnsw.ef_search: an HNSW scan returns at most this many rows unless it is raised. */
export const DEFAULT_EF_SEARCH = 40;

/**
 * k, the filter and the session settings (set_config, transaction-local) a search runs with. `rows` is how many rows
 * the query asks for (k, or hybrid search's candidate depth): without an explicit efSearch, hnsw.ef_search is raised to
 * it when it is above pgvector's default 40, since HNSW would otherwise return at most 40.
 */
export function checkSearch(o: SearchOptions = {}, iterativeScan = false, rows?: number): CheckedSearch {
  const k = o.k === undefined ? 10 : whole(o.k, 1, MAX_K, 'k');
  const want = rows ?? k;
  const filter = checkFilter(o.filter);
  const settings: Array<[string, string]> = [];
  if (o.exact) settings.push(['enable_indexscan', 'off'], ['enable_bitmapscan', 'off']);
  const ef = o.efSearch !== undefined ? whole(o.efSearch, 1, 1000, 'efSearch') : want > DEFAULT_EF_SEARCH ? want : undefined;
  if (ef !== undefined) settings.push(['hnsw.ef_search', String(ef)]);
  if (o.probes !== undefined) settings.push(['ivfflat.probes', String(whole(o.probes, 1, 32_768, 'probes'))]);
  // pgvector 0.8+: keep scanning the index until enough rows come back: a filter drops rows after the scan, and an
  // IVFFlat probe of few lists holds few rows. HNSW keeps its order; IVFFlat's relaxed order is re-sorted by the caller.
  if (iterativeScan && !o.exact) settings.push(['hnsw.iterative_scan', 'strict_order'], ['ivfflat.iterative_scan', 'relaxed_order']);
  return { k, filter, settings };
}

/**
 * Rebuilds a collection's ANN index from the rows it holds now (IVFFlat trains its lists on them), CONCURRENTLY so
 * searches and writes go on meanwhile. Runs outside a transaction.
 */
export const reindexSql = (name: string) => `REINDEX INDEX CONCURRENTLY ${tableOf(name).ann}`;

/** One reindex per collection at a time, across processes: a session lock, $1 the collection's name; false if held. */
export const REINDEX_LOCK_SQL = "SELECT pg_try_advisory_lock(hashtext('fleet_vector_reindex'), hashtext($1)) AS ok";
export const REINDEX_UNLOCK_SQL = "SELECT pg_advisory_unlock(hashtext('fleet_vector_reindex'), hashtext($1)) AS ok";

/** The invalid indexes on a collection's table ($1: its unquoted table name), such as a failed REINDEX CONCURRENTLY leaves. */
export const INVALID_INDEXES_SQL = 'SELECT c.relname FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid '
  + 'WHERE i.indrelid = to_regclass($1) AND NOT i.indisvalid';

/**
 * The leftovers of a failed rebuild of `name`'s ANN index, as DROP statements: `vec_<name>_ann_ccnew…` (failed before
 * the swap) and `vec_<name>_ann_ccold…` (failed after it). Run only under REINDEX_LOCK_SQL, so no rebuild is in flight.
 */
export function dropLeftoversSql(name: string, invalid: string[]): string[] {
  const re = new RegExp(`^vec_${checkName(name)}_ann_cc(new|old)\\d*$`);
  return invalid.filter((n) => re.test(n)).map((n) => `DROP INDEX CONCURRENTLY IF EXISTS "${n}"`);
}

/** Whether pgvector `version` (such as '0.8.0') has iterative index scans (0.8.0 and later). */
export function hasIterativeScan(version: string | undefined): boolean {
  const m = /^(\d+)\.(\d+)/.exec(version ?? '');
  return !!m && (Number(m[1]) > 0 || Number(m[2]) >= 8);
}

/** An embedding checked against the collection's dimensions: an array of `dimensions` finite numbers. */
export function checkEmbedding(e: unknown, dimensions: number, what = 'embedding'): number[] {
  if (!Array.isArray(e)) throw new DatastoreError('bad_argument', `${what} is an array of numbers`);
  if (e.length !== dimensions) throw new DatastoreError('bad_dimensions', `${what} has ${e.length} dimensions; the collection takes ${dimensions}`);
  for (const x of e) if (typeof x !== 'number' || !Number.isFinite(x)) throw new DatastoreError('bad_argument', `${what} holds something that is not a finite number`);
  return e as number[];
}

export const MAX_ID_LENGTH = 512;

export function checkIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) throw new DatastoreError('bad_argument', 'ids is an array of strings');
  for (const id of ids) if (typeof id !== 'string' || id.length === 0 || id.length > MAX_ID_LENGTH) throw new DatastoreError('bad_argument', `an id is a string of 1 to ${MAX_ID_LENGTH} characters`);
  return ids as string[];
}

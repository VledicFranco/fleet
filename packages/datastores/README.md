# @fleet/datastores

The master's two datastores behind one door (ADR-012): MongoDB through the official driver, and Postgres with
pgvector as a vector store, with exact and approximate (HNSW, IVFFlat) nearest-neighbour search under cosine, L2 or
inner-product distance, a metadata filter, and hybrid search (Postgres full text and vectors, fused by reciprocal
rank). The hub opens both when `FLEET_MONGO_URL` and `FLEET_PG_URL` are set and reports their health; the package is
there for the owner's and the agents' own work. Level 1 ([`architecture.md`](../../docs/standards/architecture.md)),
kind adapter: it wraps two outside servers and imports no other Fleet package. Decided in
[ADR-012](../../docs/decisions/ADR-012-fleet-in-docker-and-the-master-datastores.md).

## Interface
`@fleet/datastores` (`src/index.ts`):
- `openMongo(url, {timeoutMs?, defaultDatabase?, appName?})` → `MongoHandle {client, db, ping() → {version}, close()}`.
  `url` is `mongodb://` or `mongodb+srv://`; `db` is the URL's path, `fleet` (`DEFAULT_MONGO_DATABASE`) when it has
  none. A root user made by the `mongo` image authenticates against `admin`: add `?authSource=admin`.
- `openVectorStore(url, {connectTimeoutMs?, statementTimeoutMs?, max?, application?, reindexTimeoutMs? (1 h)})` → `VectorStore`, `url`
  `postgres://` or `postgresql://`:
  - `ensureCollection(name, {dimensions, metric?: 'cosine'|'l2'|'inner_product' (cosine), index?: 'hnsw'|'ivfflat'|'none'
    (hnsw), lists? (100), m? (16), efConstruction? (64), textSearch? ('simple', or a Postgres language such as
    'english')})` → `Collection`. Idempotent; a different spec for an existing name is refused (`mismatch`).
  - `upsert(name, VectorItem[])` → rows written (an id given twice: the last wins). `VectorItem` is
    `{id, embedding: number[], content?, metadata?: object}`.
  - `search(name, query, {k? (10, ≤ 1000), filter?, exact?, efSearch?, probes?})` → `VectorHit[]`, nearest first:
    `VectorItem & {distance, score}`. `filter` matches metadata by containment (jsonb `@>`); `exact` turns index scans
    off; `efSearch`/`probes` tune HNSW/IVFFlat (without `efSearch`, `hnsw.ef_search` is raised to k when k is above
    pgvector's default 40, which would otherwise cap an HNSW search at 40 rows; on pgvector 0.8+ iterative index scans
    keep a filtered or few-probe search going until k rows are found). `score` is higher-is-better: cosine similarity (1 − distance) under
    cosine, −distance under L2, the inner product under inner product (pgvector's `<#>` is its negation).
  - `hybridSearch(name, {text, embedding, k? (10), rrfK? (60), filter?, candidates?, efSearch?, probes?})` →
    `HybridHit[]`: `VectorItem & {score (the RRF sum), vectorRank?, distance?, textRank?, textScore?}`. Each list
    gives `candidates` (max(4k, 40)) before fusion; `text` is read as web-search syntax (`websearch_to_tsquery`).
  - `reindex(name)` → whether there was an index to rebuild (`REINDEX … CONCURRENTLY`, one per collection at a time across processes (a second is refused), the whole call
    within `reindexTimeoutMs`, dropping the invalid `_ccnew`/`_ccold` index a failed rebuild leaves, so
    searches and writes go on meanwhile): an IVFFlat index trains its lists on the rows present
    when it is built, and `ensureCollection` builds it on an empty table, so call this once the bulk of the data is in.
  - `get(name, ids)` → items in the order asked; `delete(name, ids)` → count; `dropCollection(name)` → whether there
    was one; `ping()` → `{version, vector?}` (server and pgvector versions); `close()`. A collection's spec is read from
    the catalog on every call, so another process dropping and remaking it is seen at once.
- `DatastoreError` with `reason` one of `REASONS` (`bad_url`, `bad_name`, `bad_argument`, `bad_dimensions`,
  `no_collection`, `mismatch`, `unreachable`, `failed`).
- `redactor(url)` → `(text) => text` and `redactError(e, url)`: what every error goes through (every URL becomes
  `<scheme>://<redacted>`; the URL's user and password, raw and percent-encoded, become `<redacted>`, as do `user`/`password` given as query parameters). The user name is masked wherever it appears, as a word or
  inside one: with the compose files' default user `fleet`, every `fleet` in an error's text (a database name, a path)
  reads `<redacted>`. `parseStoreUrl`.
- Pure helpers: `reciprocalRankFusion(lists, k?)`, `cosineSimilarity(a, b)`, `normalize(v)`, `scoreOf(metric, d)`,
  and the limits `NAME_RE`, `MAX_DIMENSIONS` (16,000), `MAX_INDEXED_DIMENSIONS` (2,000), `MAX_K` (1,000).

## Boundary
Talks only to the two servers whose URLs it is given; reads no environment variable, no file, and nothing of
`~/.claude` (P-3). A collection is the table `vec_<name>` plus a row in `fleet_vector_collections`, in the connection's
default schema; it never touches another table, so `dropCollection('users')` drops `vec_users`, not `users`.
Connection strings, user names and passwords never leave it: not in an error (the drivers' errors are rewritten through
`redactError` and not kept as a cause), not in a log (it logs nothing).

## Ports
The servers themselves, reached through `mongodb` (the official driver) and `pg` with `pgvector` (its text format for
vectors). The URL and the timeouts are arguments; nothing is opened at import. A pool's idle-client errors and the
Mongo client's `error` events are swallowed so a server going away fails the next call rather than the process.

## Domain
Pure, in `sql.ts`: a collection name is a lower-case letter then lower-case letters, digits or `_`, at most 48
(`NAME_RE`), so a name can only ever become a quoted `"vec_<name>"`; the metric, index kind and text-search
configuration come from closed lists; index options are whole numbers in range; an embedding has exactly the
collection's dimensions of finite numbers; a filter is a plain object; every value is a `$n` parameter, and tuning
(`efSearch`, `probes`, `exact`, pgvector 0.8's iterative scans when filtering) is set with `set_config(…, true)` for
the one transaction. `scoreOf` per metric, `pgReason` (a SQLSTATE's class decides `unreachable` against `failed`),
`reciprocalRankFusion` (1/(k + rank) summed, ties by first appearance), and the redactor.

## Inside
Leaf files, in one direction: `errors.ts` ← `url.ts`, `math.ts`, `fusion.ts`, `sql.ts` ← `vector-store.ts` (the `pg`
pool, the catalog lookups, transactions), `mongo.ts` ← `index.ts`.

## Verification
`npm --workspace @fleet/datastores test`. `pure.test.ts` always runs: URL parsing and redaction, name and option
refusals (injections included), the DDL and search SQL per metric and index, search settings, dimension and id
checks, SQLSTATE reasons, rank fusion, the vector helpers. `stores.test.ts` runs against real servers when
`FLEET_TEST_PG_URL` (Postgres with pgvector, e.g. the `pgvector/pgvector:pg17` image) and `FLEET_TEST_MONGO_URL`
(e.g. `mongo:8`) are set, and its tests say they are skipped otherwise: exact search equals brute force and HNSW agrees
on the top hit under each metric, and k = 100 returns 100; IVFFlat after `reindex` returns k with one probe and is exact
probing every list; filtered searches keep k; hybrid fusion (depth past 40 included); upsert
idempotence and replacement; a collection remade by another store with other dimensions followed at once; a failed rebuild's leftover index dropped by `reindex`, a second reindex refused while one runs; refusals of bad names, wrong dimensions and changed specs; quotes and SQL in values stored
as they are; a wrong password and a closed port failing fast with nothing secret in the error. Use throwaway servers:
the tests make and drop `t_<random>_*` collections and a `t_<random>` Mongo database.

## Observability
None of its own: it logs nothing and emits no event. Its health is `ping()`; the hub asks both stores and reports them
at `GET /api/datastores`, logging only a change between up and down, redacted.

## Documentation
This README; [ADR-012](../../docs/decisions/ADR-012-fleet-in-docker-and-the-master-datastores.md) (why); `docs/spec.md`
«Datastores» (the hub's variables and route). Every source file opens with what it is.

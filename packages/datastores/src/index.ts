// @fleet/datastores' door (ADR-012): MongoDB (openMongo) and Postgres with pgvector as a vector store
// (openVectorStore), the error they throw, the redaction every error and log line about a store goes through, and the
// pure helpers (rank fusion, cosine, normalize) a caller can use on its own.
export { DatastoreError, REASONS, type DatastoreReason } from './errors.ts';
export { openMongo, DEFAULT_MONGO_DATABASE, type MongoHandle, type MongoOptions } from './mongo.ts';
export {
  openVectorStore, type Collection, type HybridHit, type HybridOptions, type VectorHit, type VectorItem, type VectorStore, type VectorStoreOptions,
} from './vector-store.ts';
export { NAME_RE, MAX_DIMENSIONS, MAX_INDEXED_DIMENSIONS, MAX_K, scoreOf, type CollectionOptions, type IndexKind, type Metric, type SearchOptions } from './sql.ts';
export { parseStoreUrl, redactError, redactor, type StoreUrl } from './url.ts';
export { reciprocalRankFusion, type Fused } from './fusion.ts';
export { cosineSimilarity, normalize } from './math.ts';

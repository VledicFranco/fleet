// @fleet/memory's door: the store (episodes and facts on node:sqlite), hybrid search, the live indexer, the words of
// memory, and the pure helpers a caller needs (the secret filter, RRF, cosine).
export { MemoryStore } from './store.ts';
export { search, ONLY } from './search.ts';
export { createIndexer } from './indexer.ts';
export type { Indexer } from './indexer.ts';
export { redact } from './text.ts';
export { rrf, cosine } from './rank.ts';
export { FACT_KINDS, MemoryRefused } from './types.ts';
export type { Embedder, Episode, Fact, FactKind, NewEpisode } from './types.ts';

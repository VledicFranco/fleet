// @fleet/memory's door: the store (episodes and facts on node:sqlite), where a note comes from, hybrid search, the facts nearest to a new one, the live indexer, the words of
// memory, and the pure helpers a caller needs (the secret filter, whether a text holds a quote, RRF, cosine).
export { MemoryStore } from './store.ts';
export { search, ONLY } from './search.ts';
export { nearest } from './nearest.ts';
export { createIndexer } from './indexer.ts';
export type { Indexer } from './indexer.ts';
export { readSource } from './source.ts';
export { holds, redact, subjectOf } from './text.ts';
export { rrf, cosine } from './rank.ts';
export { FACT_KINDS, MemoryRefused } from './types.ts';
export type { Embedder, Episode, Fact, FactKind, NewEpisode, NewFact, Source } from './types.ts';

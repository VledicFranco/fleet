// @fleet/memory's door: the store (episodes and facts on node:sqlite), hybrid search, the live indexer, the words of
// memory, and the pure helpers a caller needs (the secret filter, the invisible characters, the word list, RRF).
export { MemoryStore, FACT_LIMITS, EMBED_MAX_TRIES } from './store.ts';
export { search, queryVector, ONLY, SEARCH_DEFAULTS, SNIPPET } from './search.ts';
export type { Only, SearchOptions } from './search.ts';
export { createIndexer } from './indexer.ts';
export type { Indexer, IndexerOptions } from './indexer.ts';
export { redact, visible, words, fragments } from './text.ts';
export { rrf, cosine } from './rank.ts';
export { INTEGRITY, EPISODE_KINDS, FACT_KINDS, REFUSALS, MemoryRefused, atLeast, integrityOf, lower } from './types.ts';
export type { Author, Embedder, Episode, EpisodeKind, Fact, FactKind, Hit, Integrity, NewEpisode, NewFact, Refusal, SearchResult } from './types.ts';

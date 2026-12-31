// @fleet/memory's door: the store (episodes and facts on node:sqlite), where a note comes from, hybrid search, the facts nearest to a new one, the live indexer, the words of
// memory, and the helpers a caller needs: the secret filter, whether a text holds a quote, how words are compared, a text's vector, RRF, cosine.
export { MemoryStore } from './store.ts';
export { search, ONLY, vectorOf } from './search.ts';
export { nearest } from './nearest.ts';
export { createIndexer } from './indexer.ts';
export type { Indexer } from './indexer.ts';
export { readSource } from './source.ts';
export { fold, holds, redact, subjectOf, words, wordsHeld } from './text.ts';
export { rrf, cosine } from './rank.ts';
export { FACT_KINDS, MemoryRefused } from './types.ts';
export type { Embedder, Episode, Fact, FactKind, NewEpisode, NewFact, Source } from './types.ts';

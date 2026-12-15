// The door of @fleet/embed: a local embedder for Fleet's memory (EmbeddingGemma in a child process; nothing leaves
// the computer) and the pure parts a test or a caller needs.
export { localEmbedder } from './client.ts';
export type { LocalEmbedder, LocalEmbedderOptions } from './client.ts';
export { LOCAL_MODEL, cut, withPrefix } from './model.ts';
export type { EmbedTask } from './model.ts';

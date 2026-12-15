// The hub's memory door (RFC 002 §3): what of the fleet's events becomes memory (pure), the feed that records it, keeps
// vectors coming and prunes old episodes, and the Gemini embedder adapter. The store and search are @fleet/memory; the
// routes are api/memory.ts.
export { episodeOfEvent } from './episodes.ts';
export { MemoryFeed, geminiEmbedder, type MemoryConfig } from './feed.ts';

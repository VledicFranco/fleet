// The live indexer: on each tick it claims rows still missing a vector (facts first, then the newest episodes), embeds
// them in one batch through the Embedder port and stores each vector; a failed batch backs every row off. It never
// throws, and only one tick runs at a time, so the hub can call it from a timer and from every new episode.
import type { MemoryStore } from './store.ts';
import type { Embedder } from './types.ts';

export interface Indexer {
  /** Embeds one batch of pending rows. Resolves with what happened; never rejects. */
  tick(): Promise<{ embedded: number; failed: number; busy: boolean }>;
}

export interface IndexerOptions {
  store: MemoryStore;
  embedder: Embedder;
  /** Rows per call to the model (Gemini takes at most 100). */
  batch?: number;
  now?: () => number;
  /** Where a failure is told (the hub's log); its message never holds the text. */
  log?: (line: string) => void;
}

export function createIndexer(o: IndexerOptions): Indexer {
  const batch = Math.max(1, Math.min(o.batch ?? 32, 100));
  const now = o.now ?? Date.now;
  if (o.store.useEmbedder(o.embedder.model, o.embedder.dims)) o.log?.(`memory: embedder changed to ${o.embedder.model}@${o.embedder.dims}; vectors will be rebuilt`);
  let running = false;
  return {
    async tick() {
      if (running) return { embedded: 0, failed: 0, busy: true };
      running = true;
      try {
        const rows = o.store.claimPending(batch, now());
        if (!rows.length) return { embedded: 0, failed: 0, busy: false };
        let vectors: Float32Array[] | null = null;
        try {
          vectors = await o.embedder.embed(rows.map((r) => r.text.slice(0, 2000)), 'document', rows.map((r) => r.title));
        } catch (e) {
          o.log?.(`memory: embedding ${rows.length} rows failed (${e instanceof Error ? e.name : 'error'}); they back off`);
        }
        let embedded = 0;
        rows.forEach((r, i) => {
          const v = vectors?.[i];
          if (v && v.length === o.embedder.dims) { o.store.setVector(r.table, r.id, v); embedded++; } else o.store.failVector(r.table, r.id, now());
        });
        return { embedded, failed: rows.length - embedded, busy: false };
      } finally {
        running = false;
      }
    },
  };
}

// The standing facts nearest to one just kept (A-18), so that whoever kept it sees what it contradicts. By meaning and by
// words at once, fused by rank as a search is; by words alone while the model sleeps. No similarity floor and no share of the
// words asked for: the question is which are nearest, not whether one is near.
import type { MemoryStore } from './store.ts';
import { cosine, fromBlob, rrf, top } from './rank.ts';
import { SEARCH_DEFAULTS, vectorOf } from './search.ts';
import { ftsQuery, words } from './text.ts';
import type { Embedder, Fact } from './types.ts';

export const NEAREST = 3;

type Row = Record<string, unknown>;

/** Up to three, the nearest first, of every domain; fewer when so few stand, or, by words alone, share one. Never throws for the embedder. */
export async function nearest(store: MemoryStore, embedder: Embedder | null, to: Fact, o: { embedTimeoutMs?: number } = {}): Promise<Fact[]> {
  const v = await vectorOf(embedder, to.text, o.embedTimeoutMs ?? SEARCH_DEFAULTS.embedTimeoutMs, { title: to.subject });
  const byMeaning = !v ? [] : top(store.db.prepare('SELECT id, embedding FROM facts WHERE embedding IS NOT NULL AND valid_to IS NULL AND id <> ?').iterate(to.id) as Iterable<Row>,
    SEARCH_DEFAULTS.side, (r) => cosine(v, fromBlob(r.embedding as Uint8Array))).map((x) => x.item);
  const ws = words(`${to.subject} ${to.text}`);
  const byWords = !ws.length ? [] : store.db.prepare(`SELECT f.id FROM facts_fts JOIN facts f ON f.id = facts_fts.rowid
    WHERE facts_fts MATCH ? AND f.valid_to IS NULL AND f.id <> ? ORDER BY bm25(facts_fts, 2.0, 1.0) LIMIT ?`).all(ftsQuery(ws), to.id, SEARCH_DEFAULTS.side) as Row[];
  const ranked = [...rrf([byMeaning, byWords].map((l) => l.map((r) => String(r.id))))].sort((a, b) => b[1] - a[1]);
  return ranked.slice(0, NEAREST).map(([id]) => store.fact(Number(id))!);
}

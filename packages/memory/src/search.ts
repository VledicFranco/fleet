// Hybrid search over Fleet's memory: words (FTS5's BM25, keeping a hit only when it holds at least half the words looked
// for) and meaning (cosine over stored vectors, keeping a match only above a similarity floor), fused by reciprocal rank
// over four lists (facts and episodes, each side), then capped: at most `limit` hits, three from one session, and a
// character budget. With no embedder, or one that fails or is slow, it answers by words and says so (`mode`).
import type { MemoryStore } from './store.ts';
import { cosine, fromBlob, rrf, top } from './rank.ts';
import { fold, ftsQuery, words, wordsHeld } from './text.ts';
import type { Embedder, Hit, Integrity, SearchResult } from './types.ts';

export interface SearchOptions {
  limit?: number;
  /** Only this session's episodes (facts are always searched). */
  sessionId?: string;
  /** Only facts, or only episodes. */
  only?: 'facts' | 'episodes';
  /** Only episodes at or after this ISO time. */
  since?: string;
  /** Similarity floor for the meaning side (cosine); measured per model, see the README. */
  minSimilarity?: number;
  /** How long the query's vector may take before the search goes by words alone. */
  embedTimeoutMs?: number;
}

export const SEARCH_DEFAULTS = { limit: 8, perSession: 3, maxChars: 9000, side: 40, minSimilarity: 0.55, embedTimeoutMs: 3000 } as const;
/** A hit's text is cut to this many characters around the first word found. */
export const SNIPPET = 700;

type Row = Record<string, unknown>;
interface Candidate { key: string; source: 'episode' | 'fact'; row: Row }

/** The query's vector, or null: no embedder, an empty query, a failure or no answer in time. Never throws. */
export async function queryVector(embedder: Embedder | null, query: string, ms: number): Promise<Float32Array | null> {
  const q = query.replace(/\s+/g, ' ').trim().slice(0, 2000);
  if (!embedder || !q) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const out = await Promise.race([
      embedder.embed([q], 'query'),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms); }),
    ]);
    const v = out?.[0];
    return v && v.length === embedder.dims ? v : null;
  } catch {
    return null;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function snippet(text: string, ws: readonly string[]): string {
  if (text.length <= SNIPPET) return text;
  const f = fold(text);
  const at = ws.map((w) => f.indexOf(w)).filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? 0;
  const start = Math.max(0, Math.min(at - 120, text.length - SNIPPET));
  return `${start > 0 ? '…' : ''}${text.slice(start, start + SNIPPET)}${start + SNIPPET < text.length ? '…' : ''}`;
}

function wordSide(store: MemoryStore, ws: string[], o: SearchOptions): Candidate[][] {
  if (!ws.length) return [[], []];
  const need = Math.ceil(ws.length / 2);
  const match = ftsQuery(ws);
  const facts = o.only === 'episodes' ? [] : (store.db.prepare(`SELECT f.* FROM facts_fts JOIN facts f ON f.id = facts_fts.rowid
    WHERE facts_fts MATCH ? AND f.valid_to IS NULL ORDER BY bm25(facts_fts, 2.0, 1.0) LIMIT ?`).all(match, SEARCH_DEFAULTS.side * 2) as Row[])
    .filter((r) => wordsHeld(`${r.subject} ${r.text}`, ws) >= need).slice(0, SEARCH_DEFAULTS.side)
    .map((row) => ({ key: `f${row.id}`, source: 'fact' as const, row }));
  const filters: string[] = [];
  const args: string[] = [];
  if (o.sessionId) { filters.push('e.session_id = ?'); args.push(o.sessionId); }
  if (o.since) { filters.push('e.at >= ?'); args.push(o.since); }
  const episodes = o.only === 'facts' ? [] : (store.db.prepare(`SELECT e.* FROM episodes_fts JOIN episodes e ON e.id = episodes_fts.rowid
    WHERE episodes_fts MATCH ? ${filters.map((x) => `AND ${x}`).join(' ')} ORDER BY bm25(episodes_fts, 0.5, 1.0) LIMIT ?`)
    .all(match, ...args, SEARCH_DEFAULTS.side * 2) as Row[])
    .filter((r) => wordsHeld(`${r.context} ${r.text}`, ws) >= need).slice(0, SEARCH_DEFAULTS.side)
    .map((row) => ({ key: `e${row.id}`, source: 'episode' as const, row }));
  return [facts, episodes];
}

function meaningSide(store: MemoryStore, v: Float32Array, o: SearchOptions, modelFloor?: number): Candidate[][] {
  const floor = o.minSimilarity ?? modelFloor ?? SEARCH_DEFAULTS.minSimilarity;
  const scan = (sql: string, args: string[], source: 'fact' | 'episode'): Candidate[] =>
    top((store.db.prepare(sql).iterate(...args) as Iterable<Row>), SEARCH_DEFAULTS.side, (r) => cosine(v, fromBlob(r.embedding as Uint8Array)))
      .filter((x) => x.score >= floor)
      .map(({ item }) => ({ key: `${source === 'fact' ? 'f' : 'e'}${item.id}`, source, row: item }));
  const facts = o.only === 'episodes' ? [] : scan('SELECT * FROM facts WHERE embedding IS NOT NULL AND valid_to IS NULL', [], 'fact');
  const filters: string[] = ['embedding IS NOT NULL'];
  const args: string[] = [];
  if (o.sessionId) { filters.push('session_id = ?'); args.push(o.sessionId); }
  if (o.since) { filters.push('at >= ?'); args.push(o.since); }
  const episodes = o.only === 'facts' ? [] : scan(`SELECT * FROM episodes WHERE ${filters.join(' AND ')}`, args, 'episode');
  return [facts, episodes];
}

function hitOf(c: Candidate, score: number, by: Hit['by'], ws: readonly string[]): Hit {
  const r = c.row;
  if (c.source === 'fact') {
    return { source: 'fact', id: Number(r.id), at: String(r.valid_from), kind: String(r.kind), title: String(r.subject), context: `fact · ${r.author}`,
      text: String(r.text), integrity: r.integrity as Integrity, sessionId: null, score, by };
  }
  return { source: 'episode', id: Number(r.id), at: String(r.at), kind: String(r.kind), title: String(r.title), context: String(r.context),
    text: snippet(String(r.text), ws), integrity: r.integrity as Integrity, sessionId: (r.session_id as string) ?? null, score, by };
}

/** Searches facts and episodes by words and, when a vector is at hand, by meaning. Never throws for the embedder. */
export async function search(store: MemoryStore, embedder: Embedder | null, query: string, o: SearchOptions = {}): Promise<SearchResult> {
  const ws = words(query);
  const vector = await queryVector(embedder, query, o.embedTimeoutMs ?? SEARCH_DEFAULTS.embedTimeoutMs);
  const lexical = wordSide(store, ws, o);
  const semantic = vector ? meaningSide(store, vector, o, embedder?.floor) : [[], []];
  const lists = [...lexical, ...semantic];
  const scores = rrf(lists.map((l) => l.map((c) => c.key)));
  const byKey = new Map<string, Candidate>();
  const found = new Map<string, Set<'words' | 'meaning'>>();
  lists.forEach((l, i) => l.forEach((c) => {
    byKey.set(c.key, c);
    (found.get(c.key) ?? found.set(c.key, new Set()).get(c.key)!).add(i < 2 ? 'words' : 'meaning');
  }));
  const limit = Math.min(o.limit ?? SEARCH_DEFAULTS.limit, 25);
  const perSession = new Map<string, number>();
  const hits: Hit[] = [];
  let chars = 0;
  for (const [key, score] of [...scores].sort((a, b) => b[1] - a[1])) {
    const hit = hitOf(byKey.get(key)!, score, [...found.get(key)!], ws);
    if (hit.sessionId) {
      const n = perSession.get(hit.sessionId) ?? 0;
      if (n >= SEARCH_DEFAULTS.perSession) continue;
      perSession.set(hit.sessionId, n + 1);
    }
    if (chars + hit.text.length > SEARCH_DEFAULTS.maxChars) break;
    chars += hit.text.length;
    hits.push(hit);
    if (hits.length >= limit) break;
  }
  return { mode: vector ? 'hybrid' : 'words', hits };
}

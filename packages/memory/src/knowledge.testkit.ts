// What the tests of A-18 share: what the owner and a worker said, a note of Lysica's, a search's one hit, a file of the test's own, and
// the release before this one on it. That release knows nothing of the new columns, so its statements stand here as it writes
// them (34c41cb9, store.ts and search.ts).
import assert from 'node:assert/strict';
import type { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MemoryRefused, search, type MemoryStore, type NewEpisode, type Source } from './index.ts';
import type { NewFact, Refusal } from './types.ts';

export const DAY = '2026-12-20T09:00:00.000Z';
export const owner: Source = { kind: 'owner' };
export const session = (id = 's1'): Source => ({ kind: 'session', id });
/** What the owner told Lysica. */
export const told = (text: string, at = '2026-10-16T08:00:00.000Z'): NewEpisode => ({ at, kind: 'prompt', sessionId: 'l1', nodeId: 'n1', title: 'Lysica', where: 'laptop', text, integrity: 'principal' });
/** What a worker answered. */
export const answered = (text: string, over: Partial<NewEpisode> = {}): NewEpisode => ({ at: '2026-11-02T08:00:00.000Z', kind: 'reply', sessionId: 's1', nodeId: 'n1', title: 'oven', where: 'laptop', text, integrity: 'untrusted', ...over });
export const hers = (text: string, over: Partial<NewFact> = {}): NewFact => ({ kind: 'note', subject: 'deploys', text, author: 'lysica', ...over });
export const refusal = (reason: Refusal, says?: RegExp) => (e: unknown) => e instanceof MemoryRefused && e.reason === reason && (!says || says.test(e.message));

/** A search's one fact, its text line by line, and the hit's trust. */
export async function hit(m: MemoryStore, q: string, domain?: string): Promise<{ lines: string[]; integrity: string }> {
  const { hits } = await search(m, null, q, { only: 'facts', domain });
  assert.equal(hits.length, 1);
  return { lines: hits[0].text.split('\n'), integrity: hits[0].integrity };
}

/** Every column of a note as the file has it. */
export const row = (db: DatabaseSync, id: number) => ({ ...(db.prepare('SELECT * FROM facts WHERE id = ?').get(id) as Record<string, unknown>) });

/** The release before this one, by the statements it sends: it names its own columns and reads whole rows. */
export function before(db: DatabaseSync) {
  return {
    remember: (subject: string, text: string, at = DAY) => Number(db.prepare('INSERT INTO facts (kind, subject, text, author, integrity, valid_from, source) VALUES (?, ?, ?, ?, ?, ?, ?)').run('note', subject, text, 'lysica', 'model', at, 'lysica').lastInsertRowid),
    replace(id: number, subject: string, text: string) { const n = this.remember(subject, text); db.prepare("UPDATE facts SET valid_to = ?, closed = 'replaced', replaced_by = ? WHERE id = ?").run(DAY, n, id); return n; },
    forget: (id: number) => db.prepare("UPDATE facts SET valid_to = ?, closed = 'forgotten', subject = '', text = '', embedding = NULL, embed_after = ? WHERE id = ?").run(DAY, '9999-12-31T00:00:00.000Z', id),
    episode: (sessionId: string, text: string) => db.prepare('INSERT OR IGNORE INTO episodes (at, kind, session_id, node_id, title, context, text, integrity, hash, by_owner) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(DAY, 'reply', sessionId, 'n1', 't', 'c', text, 'untrusted', text, null),
    find: (word: string) => db.prepare('SELECT f.* FROM facts_fts JOIN facts f ON f.id = facts_fts.rowid WHERE facts_fts MATCH ? AND f.valid_to IS NULL ORDER BY bm25(facts_fts, 2.0, 1.0) LIMIT 80').all(`"${word}"*`).map((r) => Number(r.id)),
  };
}
export async function onFile(run: (file: string) => void | Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-knowledge-'));
  try { await run(path.join(dir, 'memory.db')); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

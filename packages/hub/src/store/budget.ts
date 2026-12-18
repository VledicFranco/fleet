// The supervisor's spending (V-4), on the hub's SQLite file and out of reach of the events table's prune: its starts
// and studio calls with their time (kept two days, past every window), and the workers started for it, by the spawn id
// the node keeps with the session for its whole life (or, for a session it restarted by a handoff, by the session's id),
// with where each runs and whether it was live when last seen, so a hub that has not heard from its node yet (a restart,
// a release) still counts it. Written for every supervisor spend whether a limit is set or not, so a limit set later
// counts what came before it.
import type { DatabaseSync } from 'node:sqlite';

type Row = Record<string, unknown>;

/** A spend counted in a window: a start (a session or a task) or a Gemini studio call. */
export type SpendKind = 'start' | 'studio';

/** Past every window (a day at most): spends older go, and so do workers last seen not running. */
export const BUDGET_KEEP_MS = 2 * 24 * 60 * 60 * 1000;

export class BudgetStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS supervisor_spends (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS supervisor_spends_kind ON supervisor_spends(kind, at);
      CREATE TABLE IF NOT EXISTS supervisor_workers (key TEXT PRIMARY KEY, at TEXT NOT NULL, node_id TEXT, session_id TEXT, live INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS supervisor_workers_session ON supervisor_workers(session_id);
    `);
  }

  /** Records a spend; returns its id, so one that never happened can be taken back. Records past every window go. */
  spend(kind: SpendKind, at = new Date()): number {
    const old = new Date(at.getTime() - BUDGET_KEEP_MS).toISOString();
    this.db.prepare('DELETE FROM supervisor_spends WHERE at < ?').run(old);
    this.db.prepare('DELETE FROM supervisor_workers WHERE live = 0 AND at < ?').run(old);
    return Number(this.db.prepare('INSERT INTO supervisor_spends (kind, at) VALUES (?, ?)').run(kind, at.toISOString()).lastInsertRowid);
  }

  /** Takes back a spend that never happened. */
  unspend(id: number): void { this.db.prepare('DELETE FROM supervisor_spends WHERE id = ?').run(id); }

  /** How many spends of this kind since `since` (ISO), and when the oldest of them was. */
  since(kind: SpendKind, since: string): { count: number; oldest: string | null } {
    const r = this.db.prepare('SELECT COUNT(*) AS n, MIN(at) AS oldest FROM supervisor_spends WHERE kind = ? AND at >= ?').get(kind, since) as Row;
    return { count: Number(r.n), oldest: (r.oldest as string) ?? null };
  }

  /** A worker started for the supervisor: `spawn:<spawnId>` or `session:<sessionId>`. False if it was hers already. */
  worker(key: string, at = new Date()): boolean {
    return Number(this.db.prepare('INSERT OR IGNORE INTO supervisor_workers (key, at) VALUES (?, ?)').run(key, at.toISOString()).changes) > 0;
  }

  /** Forgets a worker that was never started. */
  notWorker(key: string): void { this.db.prepare('DELETE FROM supervisor_workers WHERE key = ?').run(key); }

  /** Of these keys, those started for the supervisor. */
  workers(keys: readonly string[]): Set<string> {
    if (!keys.length) return new Set();
    const rows = this.db.prepare(`SELECT key FROM supervisor_workers WHERE key IN (${keys.map(() => '?').join(', ')})`).all(...keys) as Row[];
    return new Set(rows.map((r) => String(r.key)));
  }

  /** What a node said of a session: where it runs and whether it is live, on the rows these keys name. */
  seen(keys: readonly string[], nodeId: string, sessionId: string, live: boolean, at = new Date()): void {
    if (!keys.length) return;
    this.db.prepare(`UPDATE supervisor_workers SET node_id = ?, session_id = ?, live = ?, at = ? WHERE key IN (${keys.map(() => '?').join(', ')})`)
      .run(nodeId, sessionId, live ? 1 : 0, at.toISOString(), ...keys);
  }

  /** None of a node's sessions is live until it says so (its inventory follows). */
  nodeReported(nodeId: string): void { this.db.prepare('UPDATE supervisor_workers SET live = 0 WHERE node_id = ?').run(nodeId); }

  /** A session its node removed is no longer live. */
  gone(sessionId: string): void { this.db.prepare('UPDATE supervisor_workers SET live = 0 WHERE session_id = ?').run(sessionId); }

  /** Her sessions last seen live on nodes this hub has not heard from yet. */
  liveElsewhere(heard: ReadonlySet<string>): Array<{ nodeId: string; sessionId: string }> {
    const rows = this.db.prepare('SELECT DISTINCT node_id, session_id FROM supervisor_workers WHERE live = 1 AND node_id IS NOT NULL AND session_id IS NOT NULL').all() as Row[];
    return rows.map((r) => ({ nodeId: String(r.node_id), sessionId: String(r.session_id) })).filter((r) => !heard.has(r.nodeId));
  }
}

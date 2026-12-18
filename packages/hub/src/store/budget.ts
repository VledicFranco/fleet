// The supervisor's spending (V-4), on the hub's SQLite file and out of reach of the events table's prune: its starts
// and studio calls with their time (kept two days, past every window), and the workers started for it, by the spawn id
// the node keeps with the session for its whole life (or, for a session it restarted by a handoff, by the session's id).
// Written for every supervisor spend whether a limit is set or not, so a limit set later counts what came before it.
import type { DatabaseSync } from 'node:sqlite';

type Row = Record<string, unknown>;

/** A spend counted in a window: a start (a session or a task) or a Gemini studio call. */
export type SpendKind = 'start' | 'studio';

const KEEP_MS = 2 * 24 * 60 * 60 * 1000;

export class BudgetStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS supervisor_spends (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS supervisor_spends_kind ON supervisor_spends(kind, at);
      CREATE TABLE IF NOT EXISTS supervisor_workers (key TEXT PRIMARY KEY, at TEXT NOT NULL);
    `);
  }

  /** Records a spend; returns its id, so one the node refused can be taken back. Spends past every window go. */
  spend(kind: SpendKind, at = new Date()): number {
    this.db.prepare('DELETE FROM supervisor_spends WHERE at < ?').run(new Date(at.getTime() - KEEP_MS).toISOString());
    return Number(this.db.prepare('INSERT INTO supervisor_spends (kind, at) VALUES (?, ?)').run(kind, at.toISOString()).lastInsertRowid);
  }

  /** Takes back a spend that never happened (the node refused the start). */
  unspend(id: number): void { this.db.prepare('DELETE FROM supervisor_spends WHERE id = ?').run(id); }

  /** How many spends of this kind since `since` (ISO), and when the oldest of them was. */
  since(kind: SpendKind, since: string): { count: number; oldest: string | null } {
    const r = this.db.prepare('SELECT COUNT(*) AS n, MIN(at) AS oldest FROM supervisor_spends WHERE kind = ? AND at >= ?').get(kind, since) as Row;
    return { count: Number(r.n), oldest: (r.oldest as string) ?? null };
  }

  /** A worker started for the supervisor: `spawn:<spawnId>` or `session:<sessionId>`. */
  worker(key: string, at = new Date()): void {
    this.db.prepare('INSERT OR IGNORE INTO supervisor_workers (key, at) VALUES (?, ?)').run(key, at.toISOString());
  }

  /** Forgets a worker that was never started (the node refused it). */
  notWorker(key: string): void { this.db.prepare('DELETE FROM supervisor_workers WHERE key = ?').run(key); }

  /** Of these keys, those started for the supervisor. */
  workers(keys: readonly string[]): Set<string> {
    if (!keys.length) return new Set();
    const rows = this.db.prepare(`SELECT key FROM supervisor_workers WHERE key IN (${keys.map(() => '?').join(', ')})`).all(...keys) as Row[];
    return new Set(rows.map((r) => String(r.key)));
  }
}

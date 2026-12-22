// The supervisor's spending (V-4), on the hub's SQLite file and out of reach of the events table's prune: its starts
// and studio calls with their time (kept two days, past every window), and the workers started for it, by the spawn id
// the node keeps with the session for its whole life (or, for a session it restarted by a handoff, by the session's id),
// with where each runs, whether it was live when last seen, and whether a start of it is unsure (the node may have
// started it without answering), so a hub that has not heard from its node yet (a restart, a release, a lost link)
// still counts it. Written for every supervisor spend whether a limit is set or not, so a limit set later counts what
// came before it.
import type { DatabaseSync, StatementSync } from 'node:sqlite';

type Row = Record<string, unknown>;

/** A spend counted in a window: a start (a session or a task) or a Gemini studio call. */
export type SpendKind = 'start' | 'studio';

/** Past every window (a day at most): spends older go, and so do workers last seen not running. */
export const BUDGET_KEEP_MS = 2 * 24 * 60 * 60 * 1000;

/** A worker of the supervisor's that runs, or may run, where the hub cannot see it from its own map. */
export interface WorkerRecord { nodeId: string; sessionId: string | null; live: boolean; unsure: boolean; at: string; leftAt: string | null }

const WORKERS = `CREATE TABLE IF NOT EXISTS supervisor_workers (key TEXT PRIMARY KEY, at TEXT NOT NULL, node_id TEXT, session_id TEXT,
  live INTEGER NOT NULL DEFAULT 0, unsure INTEGER NOT NULL DEFAULT 0, left_at TEXT)`;

export class BudgetStore {
  /** Prepared once per number of keys (a session has one or two). */
  private readonly seenBy = new Map<number, StatementSync>();

  constructor(private readonly db: DatabaseSync) {
    // A table of an earlier shape (only a branch build ever wrote one) is made again: it holds nothing worth keeping.
    const cols = (db.prepare("SELECT name FROM pragma_table_info('supervisor_workers')").all() as Row[]).map((r) => String(r.name));
    if (cols.length && !cols.includes('left_at')) db.exec('DROP TABLE supervisor_workers');
    db.exec(`
      CREATE TABLE IF NOT EXISTS supervisor_spends (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS supervisor_spends_kind ON supervisor_spends(kind, at);
      ${WORKERS};
      CREATE INDEX IF NOT EXISTS supervisor_workers_session ON supervisor_workers(session_id);
      CREATE INDEX IF NOT EXISTS supervisor_workers_node ON supervisor_workers(node_id);
    `);
  }

  /** Records a spend; returns its id, so one that never happened can be taken back. Records past every window go. */
  spend(kind: SpendKind, at = new Date()): number {
    const old = new Date(at.getTime() - BUDGET_KEEP_MS).toISOString();
    this.db.prepare('DELETE FROM supervisor_spends WHERE at < ?').run(old);
    this.db.prepare('DELETE FROM supervisor_workers WHERE live = 0 AND unsure = 0 AND at < ?').run(old);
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

  /**
   * A start of it the node did not answer: it may run on `nodeId` (as `sessionId`, if known) until the node says. `away`:
   * the node's link was already down (a lost link answers the start after it closes), so it counts as left from now.
   */
  unsure(key: string, nodeId: string, sessionId: string | null, at = new Date(), away = false): void {
    this.db.prepare('UPDATE supervisor_workers SET node_id = ?, session_id = COALESCE(?, session_id), unsure = 1, at = ?, left_at = ? WHERE key = ?')
      .run(nodeId, sessionId, at.toISOString(), away ? at.toISOString() : null, key);
  }

  /** Of these keys, those started for the supervisor. */
  workers(keys: readonly string[]): Set<string> {
    if (!keys.length) return new Set();
    const rows = this.db.prepare(`SELECT key FROM supervisor_workers WHERE key IN (${keys.map(() => '?').join(', ')})`).all(...keys) as Row[];
    return new Set(rows.map((r) => String(r.key)));
  }

  /** What a node said of a session, on the rows these keys name; written only when it changes something. */
  seen(keys: readonly string[], nodeId: string, sessionId: string, live: boolean, at = new Date()): void {
    if (!keys.length) return;
    let st = this.seenBy.get(keys.length);
    if (!st) {
      st = this.db.prepare(`UPDATE supervisor_workers SET node_id = ?, session_id = ?, live = ?, unsure = 0, left_at = NULL, at = ? WHERE key IN (${keys.map(() => '?').join(', ')})
        AND (node_id IS NOT ? OR session_id IS NOT ? OR live <> ? OR unsure <> 0 OR left_at IS NOT NULL)`);
      this.seenBy.set(keys.length, st);
    }
    const l = live ? 1 : 0;
    st.run(nodeId, sessionId, l, at.toISOString(), ...keys, nodeId, sessionId, l);
  }

  /** A node's inventory: none of its sessions is live, nor its unsure starts, until it says so (its sessions follow). */
  nodeReported(nodeId: string): void { this.db.prepare('UPDATE supervisor_workers SET live = 0, unsure = 0, left_at = NULL WHERE node_id = ? AND (live = 1 OR unsure = 1)').run(nodeId); }

  /** Starts its node says it is still making (they follow its inventory, which had settled them): held from `at`. */
  stillStarting(keys: readonly string[], nodeId: string, at: Date): void {
    const st = this.db.prepare('UPDATE supervisor_workers SET node_id = ?, unsure = 1, left_at = NULL, at = ? WHERE key = ? AND live = 0');
    for (const k of keys) st.run(nodeId, at.toISOString(), k);
  }

  /**
   * A node's link closed: what runs there counts as last seen from now. A start it did not answer longer than `unsureMs`
   * ago while linked (one written while its link was down carries `left_at`; a drop in between was followed by a new
   * link's inventory, which settles it, or is stamped by `nodeLeft` itself) was never started: it is let go.
   */
  nodeLeft(nodeId: string, at = new Date(), unsureMs = 0): void {
    this.db.prepare('UPDATE supervisor_workers SET unsure = 0 WHERE node_id = ? AND unsure = 1 AND left_at IS NULL AND at < ?')
      .run(nodeId, new Date(at.getTime() - unsureMs).toISOString());
    this.db.prepare('UPDATE supervisor_workers SET left_at = ? WHERE node_id = ? AND (live = 1 OR unsure = 1)').run(at.toISOString(), nodeId);
  }

  /**
   * A hub starts: what ran on a node still linked to the hub before it (no close was recorded, as after a crash) counts
   * as last seen from now, but for the nodes in `linked` (still linked to this hub). Only once: a node already gone keeps
   * the time it left, whatever hubs start after it.
   */
  hubStarted(at = new Date(), linked: readonly string[] = []): void {
    const keep = linked.length ? ` AND node_id NOT IN (${linked.map(() => '?').join(', ')})` : '';
    this.db.prepare(`UPDATE supervisor_workers SET left_at = ? WHERE (live = 1 OR unsure = 1) AND left_at IS NULL${keep}`).run(at.toISOString(), ...linked);
  }

  /** A session its node removed is no longer live. */
  gone(sessionId: string): void { this.db.prepare('UPDATE supervisor_workers SET live = 0 WHERE session_id = ? AND live = 1').run(sessionId); }

  /** Her workers last seen live, and her unsure starts, with where and since when. */
  running(): WorkerRecord[] {
    const rows = this.db.prepare('SELECT node_id, session_id, live, unsure, at, left_at FROM supervisor_workers WHERE (live = 1 OR unsure = 1) AND node_id IS NOT NULL').all() as Row[];
    return rows.map((r) => ({
      nodeId: String(r.node_id), sessionId: r.session_id === null ? null : String(r.session_id), live: Number(r.live) === 1, unsure: Number(r.unsure) === 1,
      at: String(r.at), leftAt: r.left_at === null ? null : String(r.left_at),
    }));
  }
}

// State any hub feature can keep across restarts, crashes and releases (ADR-016): a feature takes its own named
// collection (`db.state('registry.sessions', parse)`) of JSON values by key, on the hub's SQLite file, and needs no
// table of its own. Two releases of the hub share the file during a canary (ADR-006) and a rollback reads what the newer
// one wrote: `parse` checks every value read, and one it refuses reads as absent and is left in the file (the other
// release may understand it). So a shape only grows by optional fields; a different shape is a new collection name.
// A value both hubs change at once is changed with `update`, never read on one and written back from what it read.
import type { DatabaseSync } from 'node:sqlite';

type Row = Record<string, unknown>;

export class FeatureState<T> {
  private warned = false;

  /** `parse` returns the value, or throws when it is not one (a Zod schema's `parse` fits). */
  constructor(private readonly db: DatabaseSync, readonly feature: string, private readonly parse: (v: unknown) => T) {}

  /** The table every collection lives in (the Db makes it once). */
  static create(db: DatabaseSync): void {
    db.exec('CREATE TABLE IF NOT EXISTS feature_state (feature TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (feature, key)) WITHOUT ROWID');
  }

  get(key: string): T | null {
    const r = this.db.prepare('SELECT value FROM feature_state WHERE feature = ? AND key = ?').get(this.feature, key) as Row | undefined;
    return r ? this.read(key, r.value) : null;
  }

  /** Stored when this returns: a hub killed right after still has it. */
  set(key: string, value: T): void {
    this.db.prepare('INSERT INTO feature_state (feature, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(feature, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
      .run(this.feature, key, JSON.stringify(value), new Date().toISOString());
  }

  delete(key: string): void {
    this.db.prepare('DELETE FROM feature_state WHERE feature = ? AND key = ?').run(this.feature, key);
  }

  /** Every key of the collection, the values that do not read included. */
  clear(): void { this.db.prepare('DELETE FROM feature_state WHERE feature = ?').run(this.feature); }

  /**
   * Changes one value in a single step that the other hub sharing the file (ADR-006) cannot come between, as get, then
   * set or delete would let it: `change` is given what is stored (null: nothing, or a value that does not read) and
   * returns what to store (null: nothing). What it returns unchanged is not written, so a value this release cannot read
   * stays in the file. `change` must not use the database.
   */
  update(key: string, change: (v: T | null) => T | null): T | null {
    this.db.exec('BEGIN IMMEDIATE'); // the file's write lock first: what is read below is what is changed
    try {
      const was = this.get(key);
      const next = change(was);
      if (next !== was) { if (next === null) this.delete(key); else this.set(key, next); }
      this.db.exec('COMMIT');
      return next;
    } catch (e) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK');
      throw e;
    }
  }

  /** Every value of the collection that reads, by key. */
  all(): Map<string, T> {
    const out = new Map<string, T>();
    for (const r of this.db.prepare('SELECT key, value FROM feature_state WHERE feature = ? ORDER BY key').all(this.feature) as Row[]) {
      const v = this.read(String(r.key), r.value);
      if (v !== null) out.set(String(r.key), v);
    }
    return out;
  }

  /** How many keys it holds, the ones that do not read included. */
  count(): number {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM feature_state WHERE feature = ?').get(this.feature) as Row).n);
  }

  private read(key: string, raw: unknown): T | null {
    try { return this.parse(JSON.parse(String(raw))); } catch {
      // Never the value: it may be the owner's text.
      if (!this.warned) console.error(`[fleet-hub] state ${this.feature}: ${JSON.stringify(key)} does not read in this release; left as it is`);
      this.warned = true;
      return null;
    }
  }
}

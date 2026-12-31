// The outside events' records (ADR-020), on the hub's SQLite file: what a source brought, once per source and key (the
// table's own rule, so two hubs or two deliveries keep one), and what was decided about it. Not the `events` table,
// which is the log of what Fleet did. Pure storage: what may be kept and who may decide is the hub's `events/`.
import type { DatabaseSync } from 'node:sqlite';
import { EVENT_TURNED_AWAY, type Actor, type EventOutcome, type EventState, type OutsideEvent, type WholeOutsideEvent } from '@fleet/protocol';

type Row = Record<string, unknown>;

/** An event ready to keep. `payload` is JSON, or null when there was none or it was too large. */
export interface KeptEvent {
  source: string;
  key: string;
  kind: string;
  domain?: string;
  at: string;
  receivedAt: string;
  summary: string;
  payload: string | null;
  payloadBytes: number;
}

const LISTED = 'id, source, key, kind, domain, at, received_at, summary, payload_bytes, state, decided_by, decided_at, ref, turned_away, turned_away_at';

export class OutsideStore {
  constructor(private readonly db: DatabaseSync) {
    // The payload is the last column: SQLite then reads a row's other fields without it.
    db.exec(`
      CREATE TABLE IF NOT EXISTS outside_events (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, key TEXT NOT NULL, kind TEXT NOT NULL,
        domain TEXT, at TEXT NOT NULL, received_at TEXT NOT NULL, summary TEXT NOT NULL, payload_bytes INTEGER NOT NULL, state TEXT NOT NULL,
        decided_by TEXT, decided_at TEXT, ref TEXT, turned_away INTEGER, turned_away_at TEXT, payload TEXT, UNIQUE (source, key));
      CREATE INDEX IF NOT EXISTS outside_events_state ON outside_events(state, source);
    `);
  }

  has(source: string, key: string): boolean {
    return this.db.prepare('SELECT 1 FROM outside_events WHERE source = ? AND key = ?').get(source, key) !== undefined;
  }

  /** Keeps an event as waiting; its id, or null when that key of that source is there already. */
  add(e: KeptEvent): number | null {
    const r = this.db.prepare(`INSERT INTO outside_events (source, key, kind, domain, at, received_at, summary, payload_bytes, state, payload)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?) ON CONFLICT (source, key) DO NOTHING`)
      .run(e.source, e.key, e.kind, e.domain ?? null, e.at, e.receivedAt, e.summary, e.payloadBytes, e.payload);
    return r.changes ? Number(r.lastInsertRowid) : null;
  }

  /** Counts one more turned away in the source's waiting mark; false when it has none. */
  countTurnedAway(source: string, at: string): boolean {
    return this.db.prepare(`UPDATE outside_events SET turned_away = COALESCE(turned_away, 0) + 1, turned_away_at = ? WHERE state = 'waiting' AND source = ? AND kind = ?`)
      .run(at, source, EVENT_TURNED_AWAY).changes > 0;
  }

  /** How many wait, by source; `brought` leaves out the hub's own marks (EVENT_TURNED_AWAY). */
  waiting(): Map<string, { waiting: number; brought: number }> {
    const rows = this.db.prepare(`SELECT source, COUNT(*) AS n, SUM(kind <> ?) AS brought FROM outside_events WHERE state = 'waiting' GROUP BY source ORDER BY source`).all(EVENT_TURNED_AWAY) as Row[];
    return new Map(rows.map((r) => [String(r.source), { waiting: Number(r.n), brought: Number(r.brought) }]));
  }

  /** Of those that wait and came after the event `id`: the newest, and when the first of them arrived; null when there is none. */
  waitingAfter(id: number): { newest: number; since: string } | null {
    const r = this.db.prepare("SELECT MAX(id) AS newest, MIN(received_at) AS since FROM outside_events WHERE state = 'waiting' AND id > ?").get(id) as Row;
    return r.newest === null ? null : { newest: Number(r.newest), since: String(r.since) };
  }

  get(id: number): WholeOutsideEvent | null {
    const r = this.db.prepare('SELECT * FROM outside_events WHERE id = ?').get(id) as Row | undefined;
    return r ? { ...toEvent(r), ...(r.payload === null ? {} : { payload: JSON.parse(String(r.payload)) as Record<string, unknown> }) } : null;
  }

  /** Waiting ones the oldest first; decided ones the one decided last first. Without payloads. */
  list(o: { state: EventState; source?: string; limit: number }): OutsideEvent[] {
    const order = o.state === 'waiting' ? 'id' : 'decided_at DESC, id DESC';
    const rows = this.db.prepare(`SELECT ${LISTED} FROM outside_events WHERE state = ?${o.source === undefined ? '' : ' AND source = ?'} ORDER BY ${order} LIMIT ?`)
      .all(...[o.state, ...(o.source === undefined ? [] : [o.source]), o.limit]) as Row[];
    return rows.map(toEvent);
  }

  /** Every event settled to the decision card `id`, whichever source brought it. */
  cardedTo(id: string): OutsideEvent[] {
    return (this.db.prepare(`SELECT ${LISTED} FROM outside_events WHERE state = 'carded' AND ref = ?`).all(`card:${id}`) as Row[]).map(toEvent);
  }

  decide(id: number, d: { state: EventOutcome; by: Actor; at: string; ref?: string }): void {
    this.db.prepare('UPDATE outside_events SET state = ?, decided_by = ?, decided_at = ?, ref = ? WHERE id = ?').run(d.state, d.by, d.at, d.ref ?? null, id);
  }

  /** Forgets decided events: those decided before `before`, and all but the `keep` decided last. A waiting one never goes. */
  prune(before: string, keep: number): void {
    this.db.prepare(`DELETE FROM outside_events WHERE state <> 'waiting' AND (decided_at < ? OR id NOT IN
      (SELECT id FROM outside_events WHERE state <> 'waiting' ORDER BY decided_at DESC, id DESC LIMIT ?))`).run(before, keep);
  }
}

function toEvent(r: Row): OutsideEvent {
  return {
    id: Number(r.id), source: String(r.source), kind: String(r.kind), ...(r.domain === null ? {} : { domain: String(r.domain) }), key: String(r.key),
    at: String(r.at), receivedAt: String(r.received_at), summary: String(r.summary), payloadBytes: Number(r.payload_bytes), state: r.state as EventState,
    ...(r.decided_at === null ? {} : { decided: { by: r.decided_by as Actor, at: String(r.decided_at), ...(r.ref === null ? {} : { ref: String(r.ref) }) } }),
    ...(r.turned_away === null ? {} : { turnedAway: { count: Number(r.turned_away), last: String(r.turned_away_at) } }),
  };
}

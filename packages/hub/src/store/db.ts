// Hub persistence: node:sqlite (built into Node 24; no native dependency). Events (incl. audit),
// known nodes (so offline nodes still show after a hub restart), supervisor suggestions, the owner's settings
// (key/value, such as whether Lysica drives every worker), the index of Lysica's media (the bytes are files), the
// task records (tasks.ts, RFC 002 A-4), sessions' vault grants (grants.ts, ADR-010) and the browser profiles on record
// with whether agents may use each (profiles.ts, ADR-010), what the supervisor spent (budget.ts, V-4), and any other
// feature's state (state.ts, ADR-016).
import path from 'node:path';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { LAST_SEEN, type Actor, type FleetEvent, type NewFleetEvent, type NodeInfo, type Suggestion, type WrittenWith } from '@fleet/protocol';
import { TaskStore } from './tasks.ts';
import { GrantStore } from './grants.ts';
import { ProfileStore } from './profiles.ts';
import { BudgetStore } from './budget.ts';
import { FeatureState } from './state.ts';
import { OutsideStore } from './outside.ts';
import { addColumns, writtenWith } from './columns.ts';

type Row = Record<string, unknown>;

/** What Claude Code's hooks and a session's computer tell of its turns: a prompt it took, a turn that ended or that an error broke off, and its claude started, for the first time or again, or taken up after a restart of its computer. */
const TURNS = ['hook.UserPromptSubmit', 'hook.Stop', 'hook.StopFailure', 'session.started', 'session.resumed'];
/** `by`: who sent the prompt through Fleet, null for nobody. `text`: what the turn ended with. `fresh`: taken up without its conversation. */
export interface LoggedTurn { id: number; at: string; kind: string; prompt: string | null; by: string | null; text: string | null; fresh: boolean }

export class Db {
  private readonly db: DatabaseSync;
  private inserts = 0;
  readonly tasks: TaskStore;
  readonly grants: GrantStore;
  readonly profiles: ProfileStore;
  readonly budget: BudgetStore;
  /** What happened outside Fleet (ADR-020); `events` is the log of what Fleet did. */
  readonly outside: OutsideStore;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.db = new DatabaseSync(path.join(dataDir, 'fleet.db'));
    // busy_timeout: during a release (ADR-006) the old hub, in standby, and the new one share this file for a moment.
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, node_id TEXT, session_id TEXT, account_id TEXT, kind TEXT NOT NULL, actor TEXT, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS events_session ON events(session_id, id);
      CREATE INDEX IF NOT EXISTS events_kind ON events(kind, id);
      CREATE TABLE IF NOT EXISTS nodes (id TEXT PRIMARY KEY, info TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS suggestions (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, resolved_at TEXT);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS media (id TEXT PRIMARY KEY, file TEXT NOT NULL, mime TEXT NOT NULL, kind TEXT NOT NULL, prompt TEXT, parent TEXT, actor TEXT, created_at TEXT NOT NULL);
    `);
    addColumns(this.db, 'suggestions', { integrity: 'TEXT' }); // since A-17
    // A suggestion left `sending` by a hub that stopped mid-delivery may have reached its worker: it counts as accepted.
    this.db.prepare("UPDATE suggestions SET status = 'accepted', resolved_at = ? WHERE status = 'sending'").run(new Date().toISOString());
    this.tasks = new TaskStore(this.db);
    this.grants = new GrantStore(this.db);
    this.profiles = new ProfileStore(this.db);
    this.budget = new BudgetStore(this.db);
    FeatureState.create(this.db);
    this.outside = new OutsideStore(this.db);
  }

  /** A feature's own state, kept across restarts and releases (state.ts): `parse` checks what is read. */
  state<T>(feature: string, parse: (v: unknown) => T): FeatureState<T> { return new FeatureState(this.db, feature, parse); }

  /** Everything `write` writes here, or nothing of it when it throws. It waits for nothing, and tells nobody before this returns. */
  atomic<T>(write: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out = write();
      this.db.exec('COMMIT');
      return out;
    } catch (e) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK'); // a full disk may have ended it already
      throw e;
    }
  }

  addEvent(e: NewFleetEvent): FleetEvent {
    const r = this.db.prepare('INSERT INTO events (at, node_id, session_id, account_id, kind, actor, data) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(e.at, e.nodeId ?? null, e.sessionId ?? null, e.accountId ?? null, e.kind, e.actor ?? null, JSON.stringify(e.data ?? {}));
    if (++this.inserts % 1000 === 0) this.db.prepare('DELETE FROM events WHERE id < (SELECT MAX(id) - 100000 FROM events)').run();
    return { ...e, id: Number(r.lastInsertRowid) };
  }

  private toEvent(r: Row): FleetEvent {
    return { id: Number(r.id), at: String(r.at), nodeId: (r.node_id as string) ?? null, sessionId: (r.session_id as string) ?? null, accountId: (r.account_id as string) ?? null, kind: String(r.kind), actor: (r.actor as FleetEvent['actor']) ?? null, data: JSON.parse(String(r.data)) };
  }

  /** The event by this number; null: the log has it no more, or never had. */
  event(id: number): FleetEvent | null {
    const r = this.db.prepare('SELECT * FROM events WHERE id = ?').get(id) as Row | undefined;
    return r ? this.toEvent(r) : null;
  }

  /** An event of `kind` with this `data.id` is kept, or may have been: the log dropped events newer than `at` (addEvent). */
  mayHold(kind: string, id: string, at: string): boolean {
    if (this.db.prepare("SELECT 1 FROM events WHERE kind = ? AND json_extract(data, '$.id') = ? LIMIT 1").get(kind, id)) return true;
    const oldest = this.db.prepare('SELECT id, at FROM events ORDER BY id LIMIT 1').get() as Row | undefined;
    return oldest !== undefined && Number(oldest.id) > 1 && String(oldest.at) > at;
  }

  recentEvents(limit = 200, without = ''): FleetEvent[] {
    return (this.db.prepare('SELECT * FROM events WHERE kind != ? ORDER BY id DESC LIMIT ?').all(without, limit) as Row[]).map((r) => this.toEvent(r)).reverse();
  }

  /** The newest of a session, `limit` at most, oldest first; none of the kind `without`. */
  sessionEvents(sessionId: string, limit = 100, without = ''): FleetEvent[] {
    return (this.db.prepare('SELECT * FROM events WHERE session_id = ? AND kind != ? ORDER BY id DESC LIMIT ?').all(sessionId, without, limit) as Row[]).map((r) => this.toEvent(r)).reverse();
  }

  /** The newest events of one kind the log got after the one numbered `id`, `most` of them at most, oldest first. */
  eventsAfter(kind: string, id: number, most: number): FleetEvent[] {
    return (this.db.prepare('SELECT * FROM events WHERE kind = ? AND id > ? ORDER BY id DESC LIMIT ?').all(kind, id, most) as Row[]).map((r) => this.toEvent(r)).reverse();
  }

  /** The id the log had this very event of a session's by first: another than its own where its computer was killed before it knew that it was heard, and told it again. */
  firstTold(e: FleetEvent): number {
    const first = this.db.prepare('SELECT id FROM events WHERE session_id = ? AND id < ? AND kind = ? AND at = ? AND node_id = ? ORDER BY id LIMIT 1').get(e.sessionId ?? null, e.id, e.kind, e.at, e.nodeId ?? null) as Row | undefined;
    return Number(first?.id ?? e.id);
  }
  /** Whether the log had it already. */
  toldBefore(e: FleetEvent): boolean { return this.firstTold(e) !== e.id; }

  /** The newest event of one of these kinds in this session's log, of those before the one numbered `before` and after `after` (no older one is looked at); null when there is none. */
  lastOf(sessionId: string, kinds: readonly string[], before = Number.MAX_SAFE_INTEGER, after = 0): FleetEvent | null {
    const r = this.db.prepare(`SELECT * FROM events WHERE session_id = ? AND id < ? AND id > ? AND kind IN (${kinds.map(() => '?').join(',')}) ORDER BY id DESC LIMIT 1`).get(sessionId, before, after, ...kinds) as Row | undefined;
    return r ? this.toEvent(r) : null;
  }

  /** The id of the newest event of one session; 0 when it has none. */
  newestOf(sessionId: string): number { return Number((this.db.prepare('SELECT MAX(id) AS id FROM events WHERE session_id = ?').get(sessionId) as Row).id ?? 0); }

  /** The id of the newest event there is; 0 when there is none. */
  newest(): number { return Number((this.db.prepare('SELECT MAX(id) AS id FROM events').get() as Row).id ?? 0); }

  /** The newest event of these kinds in one session by this actor; null when it has none. `done`: none that says it was `refused`. */
  lastBy(sessionId: string, actor: Actor, kinds: readonly string[], done = false): FleetEvent | null {
    const r = this.db.prepare(`SELECT * FROM events WHERE session_id = ? AND actor = ? AND kind IN (${kinds.map(() => '?').join(',')})${done ? " AND json_extract(data, '$.refused') IS NULL" : ''} ORDER BY id DESC LIMIT 1`).get(sessionId, actor, ...kinds) as Row | undefined;
    return r ? this.toEvent(r) : null;
  }

  /** The newest answer a session gave in words, as far back as events are kept (addEvent); null when it gave none. */
  lastReply(sessionId: string): { id: number; at: string; text: string } | null {
    const r = this.db.prepare("SELECT id, at, json_extract(data, '$.lastMessage') AS text FROM events WHERE session_id = ? AND kind = 'hook.Stop' AND trim(json_extract(data, '$.lastMessage'), char(9, 10, 13, 32)) <> '' ORDER BY id DESC LIMIT 1").get(sessionId) as Row | undefined;
    return r ? { id: Number(r.id), at: String(r.at), text: String(r.text) } : null;
  }

  /** The newest reply of Lysica's the owner saw on any of their devices, as their page keeps it here (api/state.ts); 0: none that is known. */
  ownerSaw(): number { const seen = this.state<unknown>('page', (v) => v).get(LAST_SEEN); return Number.isSafeInteger(seen) ? Number(seen) : 0; }

  /** The prompts Claude Code took in this session that hold `words`, however much it did since (a decision card's note, cards/). */
  promptsHolding(sessionId: string, words: string): string[] {
    return (this.db.prepare("SELECT json_extract(data, '$.prompt') AS prompt FROM events WHERE session_id = ? AND kind = 'hook.UserPromptSubmit' AND instr(json_extract(data, '$.prompt'), ?) > 0").all(sessionId, words) as Row[]).map((r) => String(r.prompt));
  }

  /** What this session's log says of its turns (`TURNS`) from the event numbered `from` on, oldest first; no more than `most`, where that is given (notes/turn.ts). */
  turnsFrom(sessionId: string, from: number, most = -1): LoggedTurn[] {
    return (this.db.prepare(`SELECT id, at, kind, json_extract(data, '$.prompt') AS prompt, json_extract(data, '$.sentBy') AS sent_by, json_extract(data, '$.lastMessage') AS text, json_extract(data, '$.fresh') AS fresh
      FROM events WHERE session_id = ? AND id >= ? AND kind IN (${TURNS.map(() => '?').join(',')}) ORDER BY id LIMIT ?`).all(sessionId, from, ...TURNS, most) as Row[])
      .map((r) => ({ id: Number(r.id), at: String(r.at), kind: String(r.kind), prompt: r.kind === 'hook.UserPromptSubmit' ? String(r.prompt ?? '') : null, by: (r.sent_by as string) ?? null, text: r.text === null ? null : String(r.text), fresh: Boolean(r.fresh) }));
  }

  /** The same from the first prompt that holds `words`. Empty: it took none. */
  turnsSince(sessionId: string, words: string): LoggedTurn[] {
    const { id } = this.db.prepare("SELECT MIN(id) AS id FROM events WHERE session_id = ? AND kind = 'hook.UserPromptSubmit' AND instr(json_extract(data, '$.prompt'), ?) > 0").get(sessionId, words) as Row;
    return id === null ? [] : this.turnsFrom(sessionId, Number(id));
  }

  auditEvents(limit = 200): FleetEvent[] {
    return (this.db.prepare("SELECT * FROM events WHERE kind LIKE 'audit.%' ORDER BY id DESC LIMIT ?").all(limit) as Row[]).map((r) => this.toEvent(r));
  }

  saveNode(n: NodeInfo): void {
    this.db.prepare('INSERT INTO nodes (id, info) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET info = excluded.info').run(n.id, JSON.stringify(n));
  }

  nodes(): NodeInfo[] {
    return (this.db.prepare('SELECT info FROM nodes').all() as Row[]).map((r) => ({ ...JSON.parse(String(r.info)), online: false }));
  }

  /** `integrity`: how far whoever wrote the text could be trusted then (the digest shows no words of an untrusted one). */
  addSuggestion(sessionId: string, text: string, integrity?: WrittenWith): Suggestion {
    const createdAt = new Date().toISOString();
    const r = this.db.prepare("INSERT INTO suggestions (session_id, text, status, created_at, integrity) VALUES (?, ?, 'pending', ?, ?)").run(sessionId, text, createdAt, integrity ?? null);
    return { id: Number(r.lastInsertRowid), sessionId, text, integrity, status: 'pending', createdAt, resolvedAt: null };
  }

  suggestion(id: number): Suggestion | null {
    const r = this.db.prepare('SELECT * FROM suggestions WHERE id = ?').get(id) as Row | undefined;
    return r ? { id: Number(r.id), sessionId: String(r.session_id), text: String(r.text), integrity: writtenWith(r.integrity), status: r.status as Suggestion['status'], createdAt: String(r.created_at), resolvedAt: (r.resolved_at as string) ?? null } : null;
  }

  /** Settles a pending suggestion (dismissed), or a sending one (accepted, once delivered); null when it was not in that state. */
  resolveSuggestion(id: number, status: 'accepted' | 'dismissed'): Suggestion | null {
    const from = status === 'accepted' ? 'sending' : 'pending';
    const r = this.db.prepare('UPDATE suggestions SET status = ?, resolved_at = ? WHERE id = ? AND status = ?').run(status, new Date().toISOString(), id, from);
    return r.changes ? this.suggestion(id) : null;
  }

  /** The owner accepted a pending suggestion: it is `sending` while its text goes to the worker; null when it was not pending. */
  claimSuggestion(id: number): Suggestion | null {
    const r = this.db.prepare("UPDATE suggestions SET status = 'sending' WHERE id = ? AND status = 'pending'").run(id);
    return r.changes ? this.suggestion(id) : null;
  }

  /** Withdraws a suggestion that is pending or on its way (its task ended): a late refusal cannot reopen it. */
  withdrawSuggestion(id: number): Suggestion | null {
    const r = this.db.prepare("UPDATE suggestions SET status = 'dismissed', resolved_at = ? WHERE id = ? AND status IN ('pending', 'sending')").run(new Date().toISOString(), id);
    return r.changes ? this.suggestion(id) : null;
  }

  /** Puts a sending suggestion back to pending (its text surely did not reach the worker). */
  reopenSuggestion(id: number): Suggestion | null {
    const r = this.db.prepare("UPDATE suggestions SET status = 'pending' WHERE id = ? AND status = 'sending'").run(id);
    return r.changes ? this.suggestion(id) : null;
  }

  pendingSuggestions(): Suggestion[] {
    return (this.db.prepare("SELECT id FROM suggestions WHERE status IN ('pending', 'sending') ORDER BY id").all() as Row[]).map((r) => this.suggestion(Number(r.id))!);
  }

  setting(key: string): string | null {
    const r = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as Row | undefined;
    return r ? String(r.value) : null;
  }

  setSetting(key: string, value: string): void {
    this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  addMedia(m: MediaRow): void {
    this.db.prepare('INSERT INTO media (id, file, mime, kind, prompt, parent, actor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(m.id, m.file, m.mime, m.kind, m.prompt ?? null, m.parent ?? null, m.actor ?? null, m.createdAt);
  }

  media(id: string): MediaRow | null {
    const r = this.db.prepare('SELECT * FROM media WHERE id = ?').get(id) as Row | undefined;
    return r ? toMedia(r) : null;
  }

  recentMedia(limit = 60): MediaRow[] {
    return (this.db.prepare('SELECT * FROM media ORDER BY created_at DESC, rowid DESC LIMIT ?').all(limit) as Row[]).map(toMedia);
  }

  close(): void { this.db.close(); }
}

/** One stored picture or recording: what it is, where its bytes are (a file name in the media folder), how it was made. */
export interface MediaRow { id: string; file: string; mime: string; kind: string; prompt?: string | null; parent?: string | null; actor?: string | null; createdAt: string }

function toMedia(r: Row): MediaRow {
  return { id: String(r.id), file: String(r.file), mime: String(r.mime), kind: String(r.kind), prompt: (r.prompt as string) ?? null, parent: (r.parent as string) ?? null, actor: (r.actor as string) ?? null, createdAt: String(r.created_at) };
}

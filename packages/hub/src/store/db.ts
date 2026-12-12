// Hub persistence: node:sqlite (built into Node 24; no native dependency). Events (incl. audit),
// known nodes (so offline nodes still show after a hub restart) and supervisor suggestions.
import path from 'node:path';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { FleetEvent, NewFleetEvent, NodeInfo, Suggestion } from '@fleet/protocol';

type Row = Record<string, unknown>;

export class Db {
  private readonly db: DatabaseSync;
  private inserts = 0;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.db = new DatabaseSync(path.join(dataDir, 'fleet.db'));
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, node_id TEXT, session_id TEXT, account_id TEXT, kind TEXT NOT NULL, actor TEXT, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS events_session ON events(session_id, id);
      CREATE INDEX IF NOT EXISTS events_kind ON events(kind, id);
      CREATE TABLE IF NOT EXISTS nodes (id TEXT PRIMARY KEY, info TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS suggestions (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, resolved_at TEXT);
    `);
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

  recentEvents(limit = 200): FleetEvent[] {
    return (this.db.prepare('SELECT * FROM events ORDER BY id DESC LIMIT ?').all(limit) as Row[]).map((r) => this.toEvent(r)).reverse();
  }

  sessionEvents(sessionId: string, limit = 100): FleetEvent[] {
    return (this.db.prepare('SELECT * FROM events WHERE session_id = ? ORDER BY id DESC LIMIT ?').all(sessionId, limit) as Row[]).map((r) => this.toEvent(r)).reverse();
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

  addSuggestion(sessionId: string, text: string): Suggestion {
    const createdAt = new Date().toISOString();
    const r = this.db.prepare("INSERT INTO suggestions (session_id, text, status, created_at) VALUES (?, ?, 'pending', ?)").run(sessionId, text, createdAt);
    return { id: Number(r.lastInsertRowid), sessionId, text, status: 'pending', createdAt, resolvedAt: null };
  }

  suggestion(id: number): Suggestion | null {
    const r = this.db.prepare('SELECT * FROM suggestions WHERE id = ?').get(id) as Row | undefined;
    return r ? { id: Number(r.id), sessionId: String(r.session_id), text: String(r.text), status: r.status as Suggestion['status'], createdAt: String(r.created_at), resolvedAt: (r.resolved_at as string) ?? null } : null;
  }

  resolveSuggestion(id: number, status: 'accepted' | 'dismissed'): Suggestion | null {
    this.db.prepare('UPDATE suggestions SET status = ?, resolved_at = ? WHERE id = ?').run(status, new Date().toISOString(), id);
    return this.suggestion(id);
  }

  pendingSuggestions(): Suggestion[] {
    return (this.db.prepare("SELECT id FROM suggestions WHERE status = 'pending' ORDER BY id").all() as Row[]).map((r) => this.suggestion(Number(r.id))!);
  }

  close(): void { this.db.close(); }
}

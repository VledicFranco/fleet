// Sessions' vault grants (ADR-009), on the hub's SQLite file: which secret names a session may read with its vault
// token. Only the token's SHA-256 is kept, never the token; a grant is dropped when its session is removed. Pure
// storage: issuing and checking tokens is done in vault/.
import type { DatabaseSync } from 'node:sqlite';

type Row = Record<string, unknown>;

export interface VaultGrant { sessionId: string; nodeId: string; names: string[] }

export class GrantStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec('CREATE TABLE IF NOT EXISTS vault_grants (token_hash TEXT PRIMARY KEY, session_id TEXT NOT NULL, node_id TEXT NOT NULL, names TEXT NOT NULL, created_at TEXT NOT NULL)');
    db.exec('CREATE INDEX IF NOT EXISTS vault_grants_session ON vault_grants(session_id)');
  }

  add(tokenHash: string, g: VaultGrant, at = new Date()): void {
    this.db.prepare('INSERT INTO vault_grants (token_hash, session_id, node_id, names, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(tokenHash, g.sessionId, g.nodeId, JSON.stringify(g.names), at.toISOString());
  }

  byHash(tokenHash: string): VaultGrant | null {
    const r = this.db.prepare('SELECT session_id, node_id, names FROM vault_grants WHERE token_hash = ?').get(tokenHash) as Row | undefined;
    return r ? { sessionId: String(r.session_id), nodeId: String(r.node_id), names: JSON.parse(String(r.names)) as string[] } : null;
  }

  /** Every session that holds a grant, with its node. */
  sessions(): Array<{ sessionId: string; nodeId: string }> {
    return (this.db.prepare('SELECT DISTINCT session_id, node_id FROM vault_grants').all() as Row[]).map((r) => ({ sessionId: String(r.session_id), nodeId: String(r.node_id) }));
  }

  /** Drops every grant of a session; how many there were. */
  dropSession(sessionId: string): number {
    return Number(this.db.prepare('DELETE FROM vault_grants WHERE session_id = ?').run(sessionId).changes);
  }
}

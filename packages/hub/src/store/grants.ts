// Sessions' vault grants (ADR-010), on the hub's SQLite file: which secret names a session may read with its vault
// token, and who granted them (the owner, or the supervisor, whose grants hold only while a secret stays open to
// agents). Only the token's SHA-256 is kept, never the token; a grant is dropped when its session is removed, and a
// name added anew (after a delete) leaves every grant. Pure storage: issuing and checking tokens is done in vault/.
import type { DatabaseSync } from 'node:sqlite';

type Row = Record<string, unknown>;

export interface VaultGrant { sessionId: string; nodeId: string; names: string[]; by: 'human' | 'supervisor' }

export class GrantStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec('CREATE TABLE IF NOT EXISTS vault_grants (token_hash TEXT PRIMARY KEY, session_id TEXT NOT NULL, node_id TEXT NOT NULL, names TEXT NOT NULL, granted_by TEXT NOT NULL, created_at TEXT NOT NULL)');
    db.exec('CREATE INDEX IF NOT EXISTS vault_grants_session ON vault_grants(session_id)');
  }

  add(tokenHash: string, g: VaultGrant, at = new Date()): void {
    this.db.prepare('INSERT INTO vault_grants (token_hash, session_id, node_id, names, granted_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(tokenHash, g.sessionId, g.nodeId, JSON.stringify(g.names), g.by, at.toISOString());
  }

  byHash(tokenHash: string): VaultGrant | null {
    const r = this.db.prepare('SELECT session_id, node_id, names, granted_by FROM vault_grants WHERE token_hash = ?').get(tokenHash) as Row | undefined;
    if (!r) return null;
    return { sessionId: String(r.session_id), nodeId: String(r.node_id), names: JSON.parse(String(r.names)) as string[], by: r.granted_by === 'human' ? 'human' : 'supervisor' };
  }

  /** Every secret name granted to this session, by anyone. */
  namesOf(sessionId: string): string[] {
    const rows = this.db.prepare('SELECT names FROM vault_grants WHERE session_id = ?').all(sessionId) as Row[];
    return [...new Set(rows.flatMap((r) => JSON.parse(String(r.names)) as string[]))];
  }

  /** Every session that holds a grant, with its node. */
  sessions(): Array<{ sessionId: string; nodeId: string }> {
    return (this.db.prepare('SELECT DISTINCT session_id, node_id FROM vault_grants').all() as Row[]).map((r) => ({ sessionId: String(r.session_id), nodeId: String(r.node_id) }));
  }

  /** Takes a name out of every grant: a secret added anew under a deleted one's name is not granted by the old grants. */
  dropName(name: string): void {
    const rows = this.db.prepare('SELECT token_hash, names FROM vault_grants').all() as Row[];
    for (const r of rows) {
      const names = JSON.parse(String(r.names)) as string[];
      if (!names.includes(name)) continue;
      this.db.prepare('UPDATE vault_grants SET names = ? WHERE token_hash = ?').run(JSON.stringify(names.filter((n) => n !== name)), String(r.token_hash));
    }
  }

  /** Drops every grant of a session; how many there were. */
  dropSession(sessionId: string): number {
    return Number(this.db.prepare('DELETE FROM vault_grants WHERE session_id = ?').run(sessionId).changes);
  }
}

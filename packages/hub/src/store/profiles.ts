// Browser profiles on record (ADR-009), on the hub's SQLite file: one row per node and profile, made when a session
// first uses the profile, with whether the owner opened it to agents (off until the owner says so). Rows are keyed by
// the folded name the caller gives (rules' profileKey: `Gmail`, `gmail` and `gmail.` are one folder) and keep the name
// as first used. Also who chose each live session's profile at spawn (the owner or the supervisor), dropped with the
// session: a profile Lysica chose is not started again on a relaunch once the owner closes it; and the chooser of a
// spawn under way (or one the node did not answer), adopted by the session that turns up with that profile. Pure storage: who may set the flag and what it allows are decided in api/ and rules/.
import type { DatabaseSync } from 'node:sqlite';

type Row = Record<string, unknown>;

export interface ProfileRow { nodeId: string; name: string; agents: boolean; createdAt: string }

export class ProfileStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec('CREATE TABLE IF NOT EXISTS browser_profiles (node_id TEXT NOT NULL, key TEXT NOT NULL, name TEXT NOT NULL, agents INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, PRIMARY KEY (node_id, key))');
    db.exec('CREATE TABLE IF NOT EXISTS browser_choices (session_id TEXT PRIMARY KEY, node_id TEXT NOT NULL, chosen_by TEXT NOT NULL)');
    db.exec('CREATE TABLE IF NOT EXISTS browser_choosing (node_id TEXT NOT NULL, key TEXT NOT NULL, chosen_by TEXT NOT NULL, PRIMARY KEY (node_id, key))');
  }

  private toRow(r: Row): ProfileRow {
    return { nodeId: String(r.node_id), name: String(r.name), agents: Number(r.agents) === 1, createdAt: String(r.created_at) };
  }

  get(nodeId: string, key: string): ProfileRow | null {
    const r = this.db.prepare('SELECT node_id, name, agents, created_at FROM browser_profiles WHERE node_id = ? AND key = ?').get(nodeId, key) as Row | undefined;
    return r ? this.toRow(r) : null;
  }

  /** Records a profile a session used, closed to agents; one already on record is left as it is. */
  ensure(nodeId: string, key: string, name: string, at = new Date()): void {
    this.db.prepare('INSERT INTO browser_profiles (node_id, key, name, agents, created_at) VALUES (?, ?, ?, 0, ?) ON CONFLICT(node_id, key) DO NOTHING')
      .run(nodeId, key, name, at.toISOString());
  }

  /** Opens or closes a profile to agents, recording it first if it is not yet. */
  setAgents(nodeId: string, key: string, name: string, agents: boolean, at = new Date()): ProfileRow {
    this.db.prepare('INSERT INTO browser_profiles (node_id, key, name, agents, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(node_id, key) DO UPDATE SET agents = excluded.agents')
      .run(nodeId, key, name, agents ? 1 : 0, at.toISOString());
    return this.get(nodeId, key)!;
  }

  /** Records who chose this session's browser profile. */
  chose(sessionId: string, nodeId: string, by: 'human' | 'supervisor'): void {
    this.db.prepare('INSERT INTO browser_choices (session_id, node_id, chosen_by) VALUES (?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET chosen_by = excluded.chosen_by').run(sessionId, nodeId, by);
  }

  /** Who chose this session's browser profile, or null when the hub has no record (the caller fails closed). */
  chosenBy(sessionId: string): 'human' | 'supervisor' | null {
    const r = this.db.prepare('SELECT chosen_by FROM browser_choices WHERE session_id = ?').get(sessionId) as Row | undefined;
    return !r ? null : r.chosen_by === 'human' ? 'human' : 'supervisor';
  }

  /**
   * Who is starting a session with this profile, recorded before the node is asked: a spawn the node did not answer
   * (it may still start it) leaves it, and the session that turns up with the profile adopts it (adoptChoosing).
   */
  choosing(nodeId: string, key: string, by: 'human' | 'supervisor'): void {
    this.db.prepare('INSERT INTO browser_choosing (node_id, key, chosen_by) VALUES (?, ?, ?) ON CONFLICT(node_id, key) DO UPDATE SET chosen_by = excluded.chosen_by').run(nodeId, key, by);
  }

  /** The spawn with this profile is settled (answered, or refused by the node): nothing is left to adopt. */
  settled(nodeId: string, key: string): void {
    this.db.prepare('DELETE FROM browser_choosing WHERE node_id = ? AND key = ?').run(nodeId, key);
  }

  /** A session seen with this profile and no choice on record takes the pending one, if any (one live session per profile). */
  adoptChoosing(sessionId: string, nodeId: string, key: string): void {
    if (this.chosenBy(sessionId) !== null) return;
    const r = this.db.prepare('SELECT chosen_by FROM browser_choosing WHERE node_id = ? AND key = ?').get(nodeId, key) as Row | undefined;
    if (!r) return;
    this.chose(sessionId, nodeId, r.chosen_by === 'human' ? 'human' : 'supervisor');
    this.settled(nodeId, key);
  }

  /** Forgets a removed session's choice. */
  forgetSession(sessionId: string): void {
    this.db.prepare('DELETE FROM browser_choices WHERE session_id = ?').run(sessionId);
  }

  all(): ProfileRow[] {
    return (this.db.prepare('SELECT node_id, name, agents, created_at FROM browser_profiles ORDER BY node_id, key').all() as Row[]).map((r) => this.toRow(r));
  }
}

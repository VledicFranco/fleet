// Browser profiles on record (ADR-010), on the hub's SQLite file: one row per node and profile, made when a session
// first uses the profile, with whether the owner opened it to agents (off until the owner says so). Rows are keyed by
// the folded name the caller gives (rules' profileKey: `Gmail`, `gmail` and `gmail.` are one folder) and keep the name
// as first used. Also who chose each live session's profile at spawn (the owner or the supervisor), dropped with the
// session or once its node's inventory no longer lists it: a profile Lysica chose is not started again on a relaunch
// once the owner closes it; and the chooser of each spawn under way (or one the node did not answer), by the hub's id
// for that spawn, adopted only by the session that carries that id. Pure storage: who may set the flag and what it
// allows are decided in api/ and rules/.
import type { DatabaseSync } from 'node:sqlite';
import { addColumns } from './columns.ts';

type Row = Record<string, unknown>;

/** `used`: a session ever had it, as far as this record says. The owner's switch alone puts one on record too. */
export interface ProfileRow { nodeId: string; name: string; agents: boolean; createdAt: string; used: boolean }

export class ProfileStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec('CREATE TABLE IF NOT EXISTS browser_profiles (node_id TEXT NOT NULL, key TEXT NOT NULL, name TEXT NOT NULL, agents INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, PRIMARY KEY (node_id, key))');
    addColumns(db, 'browser_profiles', { used: 'INTEGER' }); // since E-5; empty: from before, or an older hub's, which wrote one at a first use
    db.exec('CREATE TABLE IF NOT EXISTS browser_choices (session_id TEXT PRIMARY KEY, node_id TEXT NOT NULL, chosen_by TEXT NOT NULL)');
    db.exec('CREATE TABLE IF NOT EXISTS browser_spawns (spawn_id TEXT PRIMARY KEY, node_id TEXT NOT NULL, chosen_by TEXT NOT NULL, expires_at INTEGER NOT NULL)');
  }

  private toRow(r: Row): ProfileRow {
    return { nodeId: String(r.node_id), name: String(r.name), agents: Number(r.agents) === 1, createdAt: String(r.created_at), used: r.used !== 0 };
  }

  get(nodeId: string, key: string): ProfileRow | null {
    const r = this.db.prepare('SELECT node_id, name, agents, created_at, used FROM browser_profiles WHERE node_id = ? AND key = ?').get(nodeId, key) as Row | undefined;
    return r ? this.toRow(r) : null;
  }

  /** Records a profile a session used, closed to agents; one already on record is left as it is, but for that it was used. */
  ensure(nodeId: string, key: string, name: string, at = new Date()): void {
    this.db.prepare('INSERT INTO browser_profiles (node_id, key, name, agents, created_at, used) VALUES (?, ?, ?, 0, ?, 1) ON CONFLICT(node_id, key) DO UPDATE SET used = 1')
      .run(nodeId, key, name, at.toISOString());
  }

  /** Opens or closes a profile to agents, recording it first if it is not yet. */
  setAgents(nodeId: string, key: string, name: string, agents: boolean, at = new Date()): ProfileRow {
    this.db.prepare('INSERT INTO browser_profiles (node_id, key, name, agents, created_at, used) VALUES (?, ?, ?, ?, ?, 0) ON CONFLICT(node_id, key) DO UPDATE SET agents = excluded.agents')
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
   * Who is starting a session with a named profile, by the hub's id for that one spawn (SpawnParams.spawnId), recorded
   * before the node is asked and kept until `until` (ms since the epoch): a spawn the node did not answer (it may
   * still start it) leaves it, and only the session that turns up with that spawn id adopts it (adopt). Rows past
   * their time are dropped here.
   */
  pending(spawnId: string, nodeId: string, by: 'human' | 'supervisor', until: number, now = Date.now()): void {
    this.db.prepare('DELETE FROM browser_spawns WHERE expires_at <= ?').run(now);
    this.db.prepare('INSERT INTO browser_spawns (spawn_id, node_id, chosen_by, expires_at) VALUES (?, ?, ?, ?)').run(spawnId, nodeId, by, until);
  }

  /** The spawn is settled (answered, or never reached the node): nothing is left to adopt. */
  settled(spawnId: string): void {
    this.db.prepare('DELETE FROM browser_spawns WHERE spawn_id = ?').run(spawnId);
  }

  /**
   * A session seen with a named profile and no choice on record: it takes the chooser of the spawn whose id it carries,
   * on its node and in time; else (no id, an id the hub does not know, or one past its time) it is recorded as the
   * supervisor's, so the hub never relaunches it onto a profile the owner has closed (ADR-010 §7: it fails closed).
   */
  adopt(s: { id: string; nodeId: string; spawnId?: string }, now = Date.now()): void {
    if (this.chosenBy(s.id) !== null) return;
    const r = s.spawnId
      ? this.db.prepare('SELECT chosen_by FROM browser_spawns WHERE spawn_id = ? AND node_id = ? AND expires_at > ?').get(s.spawnId, s.nodeId, now) as Row | undefined
      : undefined;
    this.chose(s.id, s.nodeId, r?.chosen_by === 'human' ? 'human' : 'supervisor');
    if (r) this.settled(s.spawnId!);
  }

  /** Forgets a removed session's choice. */
  forgetSession(sessionId: string): void {
    this.db.prepare('DELETE FROM browser_choices WHERE session_id = ?').run(sessionId);
  }

  /** Drops the choices of this node's sessions that its inventory (`live`, every session it has) no longer lists. */
  prune(nodeId: string, live: ReadonlySet<string>): void {
    const rows = this.db.prepare('SELECT session_id FROM browser_choices WHERE node_id = ?').all(nodeId) as Row[];
    const del = this.db.prepare('DELETE FROM browser_choices WHERE session_id = ?');
    for (const r of rows) if (!live.has(String(r.session_id))) del.run(String(r.session_id));
  }

  all(): ProfileRow[] {
    return (this.db.prepare('SELECT node_id, name, agents, created_at, used FROM browser_profiles ORDER BY node_id, key').all() as Row[]).map((r) => this.toRow(r));
  }
}

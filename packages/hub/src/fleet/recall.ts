// What the hub remembers of its registry across restarts (ADR-016): each session and account as last reported, so a
// computer that is away when the hub comes back is listed as it is when it goes offline under a running hub: offline,
// with its sessions as they were. What a node reports always wins; a recalled session's first report counts as news
// (`known` is false), so one that ran out of usage while the hub was down is still rotated. A hub on standby shares
// the database with the one that replaced it (ADR-006) and writes nothing.
import { AccountInfo, SessionInfo, type NodeInfo } from '@fleet/protocol';
import type { Db, FeatureState } from '../store/index.ts';

/** Changes that only refresh a session's preview or message are written together this much later. */
const SAVE_MS = 1000;
/** A computer away this long is no longer listed with its sessions after a restart (it reports them if it returns). */
export const RECALL_DAYS = 30;

export interface Registry {
  nodes: ReadonlyMap<string, NodeInfo>;
  accounts: Map<string, AccountInfo>;
  sessions: Map<string, SessionInfo>;
  reported: ReadonlySet<string>;
}

/** What others decide on: a change here is written at once. */
const weighty = (s: SessionInfo): string => JSON.stringify([s.state, s.gate, s.accountId, s.name, s.grant, s.autoRotate, s.limitHit?.at]);

export class Recall {
  private readonly storedSessions: FeatureState<SessionInfo>;
  private readonly storedAccounts: FeatureState<AccountInfo>;
  /** Ids known only from the database: their computer has not reported them to this hub. */
  private readonly unseen = new Set<string>();
  private readonly dirty = new Map<string, SessionInfo>();
  private timer: NodeJS.Timeout | null = null;

  constructor(db: Db, private readonly reg: Registry, private readonly writes: () => boolean) {
    this.storedSessions = db.state('registry.sessions', (v) => SessionInfo.parse(v));
    this.storedAccounts = db.state('registry.accounts', (v) => AccountInfo.parse(v));
  }

  /**
   * Fills the registry with what computers that have not reported last said. Read at the start, and again when this hub
   * gets the port: the hub it replaces went on writing meanwhile. What this hub heard itself is left as it is.
   */
  load(now = Date.now()): void {
    this.fill(this.storedSessions.all(), this.reg.sessions, now);
    this.fill(this.storedAccounts.all(), this.reg.accounts, now);
  }

  private fill<T extends { id: string; nodeId: string }>(stored: Map<string, T>, into: Map<string, T>, now: number): void {
    for (const [id, x] of into) if (this.unseen.has(id) && !this.reg.reported.has(x.nodeId) && !stored.has(id)) { into.delete(id); this.unseen.delete(id); }
    for (const [id, x] of stored) {
      const node = this.reg.nodes.get(x.nodeId);
      if (!node || this.reg.reported.has(x.nodeId) || (into.has(id) && !this.unseen.has(id))) continue;
      if (now - Date.parse(node.lastSeen) > RECALL_DAYS * 86_400_000) continue;
      into.set(id, x);
      this.unseen.add(id);
    }
  }

  /** Whether this hub has heard of it from its computer; asking counts as hearing (call it when a report arrives). */
  known(id: string): boolean { return !this.unseen.delete(id); }

  session(prev: SessionInfo | undefined, s: SessionInfo): void {
    // Login and usage-check sessions do not outlive their node's restart: nothing to remember.
    if (!this.writes() || (s.role !== 'worker' && s.role !== 'supervisor')) return;
    if (!prev || weighty(prev) !== weighty(s)) { this.dirty.delete(s.id); this.storedSessions.set(s.id, s); return; }
    this.dirty.set(s.id, s);
    if (!this.timer) { this.timer = setTimeout(() => this.flush(), SAVE_MS); this.timer.unref(); }
  }

  account(prev: AccountInfo | undefined, a: AccountInfo): void {
    this.unseen.delete(a.id);
    if (this.writes() && JSON.stringify(prev) !== JSON.stringify(a)) this.storedAccounts.set(a.id, a);
  }

  forgetSession(id: string): void {
    this.unseen.delete(id);
    this.dirty.delete(id);
    if (this.writes()) this.storedSessions.delete(id);
  }

  forgetAccount(id: string): void {
    this.unseen.delete(id);
    if (this.writes()) this.storedAccounts.delete(id);
  }

  /** Writes what waits: on the timer, when the hub stops, and just before it goes to standby. */
  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.writes()) for (const s of this.dirty.values()) this.storedSessions.set(s.id, s);
    this.dirty.clear();
  }
}

// What the hub remembers of its registry across restarts (ADR-016): each session and account as last reported, so a
// computer that is away when the hub comes back is listed as it is when it goes offline under a running hub: offline,
// with its sessions as they were. What a node reports always wins; a recalled session's first report counts as news
// (`known` is false), so one that ran out of usage while the hub was down is still rotated. A hub on standby shares
// the database with the one that replaced it (ADR-006) and writes nothing.
import { AccountInfo, SessionInfo, type NodeInfo } from '@fleet/protocol';
import type { Db, FeatureState } from '../store/index.ts';
import { writtenDown } from '../rules/index.ts';

/** Changes that only refresh a session's preview or message are written together this much later. */
const SAVE_MS = 1000;
/** How often the active hub records that its computers are still here, and drops what is past RECALL_DAYS. */
const TOUCH_MS = 3_600_000;
/** A computer away this long is no longer listed with its sessions after a restart (it reports them if it returns). */
export const RECALL_DAYS = 30;
const expired = (n: NodeInfo, now: number) => now - Date.parse(n.lastSeen) > RECALL_DAYS * 86_400_000;

export interface Registry {
  nodes: Map<string, NodeInfo>;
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

  private readonly hourly: NodeJS.Timeout;

  constructor(private readonly db: Db, private readonly reg: Registry, private readonly writes: () => boolean) {
    this.storedSessions = db.state('registry.sessions', (v) => SessionInfo.parse(v));
    this.storedAccounts = db.state('registry.accounts', (v) => AccountInfo.parse(v));
    this.hourly = setInterval(() => this.touch(), TOUCH_MS);
    this.hourly.unref();
  }

  /**
   * Fills the registry with what computers that have not reported last said. Read at the start, and again when this hub
   * gets the port: another hub wrote meanwhile (the one it replaces, or after a rollback the one that replaced it), so
   * only computers still linked to this one keep what it heard itself.
   */
  load(now = Date.now()): void {
    this.flush();
    this.fill(this.storedSessions.all(), this.reg.sessions, now);
    this.fill(this.storedAccounts.all(), this.reg.accounts, now);
  }

  private fill<T extends { id: string; nodeId: string }>(stored: Map<string, T>, into: Map<string, T>, now: number): void {
    for (const [id, x] of into) if (!this.reg.reported.has(x.nodeId)) { into.delete(id); this.unseen.delete(id); }
    for (const [id, x] of stored) {
      const node = this.reg.nodes.get(x.nodeId);
      if (!node || this.reg.reported.has(x.nodeId) || expired(node, now)) continue;
      into.set(id, x);
      this.unseen.add(id);
    }
  }

  /** Whether this hub has heard of it from its computer; asking counts as hearing (call it when a report arrives). */
  known(id: string): boolean { return !this.unseen.delete(id); }

  session(prev: SessionInfo | undefined, s: SessionInfo): void {
    // Login and usage-check sessions do not outlive their node's restart: nothing to remember.
    if (!this.writes() || (s.role !== 'worker' && s.role !== 'supervisor')) return;
    if (!prev || weighty(prev) !== weighty(s)) { this.dirty.delete(s.id); this.store(s); return; }
    this.dirty.set(s.id, s);
    if (!this.timer) { this.timer = setTimeout(() => this.flush(), SAVE_MS); this.timer.unref(); }
  }

  /** Its question is stored without what may not be written down: its computer tells it whole when it is back, and answers none before. */
  private store(s: SessionInfo): void {
    const p = s.pendingPermission;
    // When its dialog was first read stays too: after a restart it is the same question for who counts them (measure/).
    this.storedSessions.set(s.id, p ? { ...s, pendingPermission: { ...writtenDown(p), ...(p.seenAt ? { seenAt: p.seenAt } : {}) } } : s);
  }

  account(prev: AccountInfo | undefined, a: AccountInfo): void {
    this.unseen.delete(a.id);
    if (this.writes() && JSON.stringify(prev) !== JSON.stringify(a)) this.storedAccounts.set(a.id, a);
  }

  /** A computer said all it has: what is stored of it and not among these goes, the rows never recalled included. */
  inventory(nodeId: string, sessions: ReadonlySet<string>, accounts: ReadonlySet<string>): void {
    for (const [id, s] of this.dirty) if (s.nodeId === nodeId && !sessions.has(id)) this.dirty.delete(id);
    if (!this.writes()) return;
    for (const [id, s] of this.storedSessions.all()) if (s.nodeId === nodeId && !sessions.has(id)) this.storedSessions.delete(id);
    for (const [id, a] of this.storedAccounts.all()) if (a.nodeId === nodeId && !accounts.has(id)) this.storedAccounts.delete(id);
  }

  /** Linked computers were seen now (a hub that is killed records no goodbye); what is too old to recall is dropped. */
  touch(now = Date.now()): void {
    if (!this.writes()) return;
    try {
      for (const n of [...this.reg.nodes.values()]) if (n.online) { const seen = { ...n, lastSeen: new Date(now).toISOString() }; this.reg.nodes.set(n.id, seen); this.db.saveNode(seen); }
      for (const kept of [this.storedSessions, this.storedAccounts]) for (const [id, x] of kept.all()) { const n = this.reg.nodes.get(x.nodeId); if (n && !n.online && expired(n, now)) kept.delete(id); }
    } catch (e) { this.failed(e); }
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

  /**
   * Writes what waits: on the timer, when the hub stops, and just before it goes to standby. It never throws: a busy or
   * full disk must not stop a hand-over, and the computer's next report brings the same back.
   */
  flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    try { if (this.writes()) for (const s of this.dirty.values()) this.store(s); } catch (e) { this.failed(e); }
    this.dirty.clear();
  }

  stop(): void { clearInterval(this.hourly); this.flush(); }

  private failed(e: unknown): void { console.error('[fleet-hub] the registry was not saved:', e instanceof Error ? e.message : e); }
}

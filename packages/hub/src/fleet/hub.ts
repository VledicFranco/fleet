// The hub's core: the registry of nodes, accounts and sessions (rebuilt from what nodes report), events and the
// audit log, node RPCs with read-after-write, and rotation when a session's account runs out (RFC §4.6). It wires the
// node links (nodes.ts) and the browsers' terminal relay (relay.ts); the rules it applies are in rules/.
import { EventEmitter } from 'node:events';
import type { WebSocket } from 'ws';
import type { AccountInfo, NodeInfo, SessionInfo, FleetEvent, NewFleetEvent, HubToBrowser, FleetState, RpcMethod, RpcParams, RpcResults, Actor, Suggestion, NodeToHub } from '@fleet/protocol';
import type { Db } from '../store/index.ts';
import { HttpError } from '../errors.ts';
import { pickAccount } from '../rules/index.ts';
import { NodeLinks, type NodeHello } from './nodes.ts';
import { ReleaseDesk } from './releases.ts';
import { TermRelay } from './relay.ts';

export interface HubConfig {
  publicUrl: string;
  allowedPermissionModes: string[];
  rotateResumePrompt: string;
  humanActiveMs: number;
  /** WebSocket keep-alive: ping interval; a socket that misses a whole interval is terminated. */
  heartbeatMs: number;
  /** The release this hub runs (ADR-006), or null for a source checkout. */
  release?: string | null;
  /** What a release defaults to, and all the supervisor may release (the keeper enforces it). */
  releaseBranch?: string;
}

/** After the public port is routed to this hub, how long an RPC waits for a known node to redial before saying it is offline. */
const RECONNECT_GRACE_MS = 5000;
/** Handing over, how long a node link stays open for the answers to RPCs in flight. Under the keeper's reconnect wait. */
const HAND_OVER_MS = 5000;

const SESSION_RESULTS = new Set<string>(['session.spawn', 'session.handoff', 'session.update', 'account.login']);
const ACCOUNT_RESULTS = new Set<string>(['account.create', 'account.refresh', 'account.probe']);

export class Hub {
  readonly nodes = new Map<string, NodeInfo>();
  readonly accounts = new Map<string, AccountInfo>();
  readonly sessions = new Map<string, SessionInfo>();
  private readonly humanActive = new Map<string, number>();
  private readonly rotating = new Set<string>();
  /** Replaced by a new release (ADR-006): peers are being handed over, so a closing link is not a node going offline. */
  private standingBy = false;
  /** When the public port was last routed here: the owner may have been typing on the hub before (humanIsActive). */
  private activatedAt = 0;
  readonly bus = new EventEmitter();
  private readonly links: NodeLinks;
  private readonly relay: TermRelay;
  readonly releases: ReleaseDesk;

  constructor(readonly db: Db, readonly cfg: HubConfig) {
    for (const n of db.nodes()) this.nodes.set(n.id, n);
    this.bus.setMaxListeners(1000);
    this.links = new NodeLinks({
      hello: (m) => this.nodeHello(m),
      message: (nodeId, m) => this.onNodeMessage(nodeId, m),
      frame: (raw) => this.relay.frame(raw),
      closed: (nodeId) => this.nodeClosed(nodeId),
    }, cfg.heartbeatMs, (id) => this.nodes.get(id)?.name ?? id);
    this.relay = new TermRelay({
      session: (id) => this.sessions.get(id),
      state: () => this.state(),
      rpc: (nodeId, method, params) => this.rpc(nodeId, method, params),
      toNode: (nodeId, m) => this.links.send(nodeId, m),
      markHuman: (id) => this.markHuman(id),
    }, cfg.heartbeatMs);
    this.releases = new ReleaseDesk({
      setting: (k) => this.db.setting(k),
      setSetting: (k, v) => this.db.setSetting(k, v),
      nodes: () => [...this.nodes.values()],
      sessions: () => [...this.sessions.values()],
      update: (nodeId, release) => this.rpc(nodeId, 'node.update', { release, humanActiveMs: cfg.humanActiveMs }),
      event: (e) => this.event(e),
      changed: (hub) => this.broadcast({ t: 'hub', hub }),
      onEvent: (fn) => { this.bus.on('event', fn); return () => { this.bus.off('event', fn); }; },
    }, cfg.release ?? null, cfg.releaseBranch ?? 'origin/main');
  }

  // ================================================================== state, events, audit
  state(): FleetState {
    return {
      nodes: [...this.nodes.values()],
      accounts: [...this.accounts.values()],
      sessions: [...this.sessions.values()],
      events: this.db.recentEvents(200),
      suggestions: this.db.pendingSuggestions(),
      hub: this.releases.info(),
    };
  }

  private broadcast(m: HubToBrowser): void { this.relay.broadcast(m); }

  event(e: Omit<NewFleetEvent, 'at'> & { at?: string }): FleetEvent {
    const ev = this.db.addEvent({ ...e, at: e.at ?? new Date().toISOString() });
    this.broadcast({ t: 'event', event: ev });
    this.bus.emit('event', ev);
    return ev;
  }

  audit(actor: Actor, action: string, refs: { sessionId?: string | null; accountId?: string | null; nodeId?: string | null }, data: Record<string, unknown> = {}): void {
    this.event({ kind: `audit.${action}`, actor, sessionId: refs.sessionId ?? null, accountId: refs.accountId ?? null, nodeId: refs.nodeId ?? null, data });
  }

  suggestionChanged(s: Suggestion): void { this.broadcast({ t: 'suggestion', suggestion: s }); }

  markHuman(sessionId: string): void { this.humanActive.set(sessionId, Date.now()); }
  /** The owner typed in this session within humanActiveMs; right after a hand-over, every session counts (unknown). */
  humanIsActive(sessionId: string): boolean {
    return Date.now() - Math.max(this.humanActive.get(sessionId) ?? 0, this.activatedAt) < this.cfg.humanActiveMs;
  }

  /** This hub is handing its peers over to a new release: a new socket is told to go there (1012). */
  get handingOver(): boolean { return this.standingBy; }

  // ================================================================== sockets
  acceptNode(ws: WebSocket): void { this.links.accept(ws); }
  acceptBrowser(ws: WebSocket): void { this.relay.accept(ws); }

  /** Hub shutdown: tell every peer, so nodes redial at once and browsers show "reconnecting". */
  closeAll(): void {
    this.links.closeAll(1001, 'hub shutting down');
    this.relay.closeAll(1001, 'hub shutting down');
  }

  /**
   * Another hub took the public port (ADR-006): close every socket with 1012 (service restart) so nodes and browsers
   * redial it at once, and end the long polls (they answer timedOut and the caller asks the new hub).
   */
  standby(): void {
    this.standingBy = true;
    this.releases.standby();
    this.links.handOver(1012, 'hub replaced by a new release', HAND_OVER_MS);
    this.relay.closeAll(1012, 'hub replaced by a new release');
    this.bus.emit('standby');
  }

  /** The public port is routed here: nodes are redialling, so an RPC waits a moment for its node before failing. */
  activate(): void {
    this.standingBy = false;
    this.activatedAt = Date.now();
    this.releases.resume();
    this.links.expectReconnects(RECONNECT_GRACE_MS);
  }

  /** The ids of the nodes linked to this hub right now. */
  linkedNodes(): string[] { return this.links.linked(); }

  // ================================================================== nodes
  private nodeHello(m: NodeHello): void {
    const t = new Date().toISOString();
    const info: NodeInfo = { id: m.nodeId, name: m.name, hostname: m.hostname, os: m.os, version: m.version, claudeVersion: m.claudeVersion, roots: m.roots, online: true, connectedAt: t, lastSeen: t, release: m.release ?? null, keeper: m.keeper ?? false };
    this.nodes.set(info.id, info);
    this.db.saveNode(info);
    this.broadcast({ t: 'node', node: info });
    this.event({ kind: 'node.connected', nodeId: info.id, actor: 'system', data: { name: info.name, claudeVersion: info.claudeVersion, release: info.release } });
  }

  private nodeClosed(nodeId: string): void {
    const n = this.nodes.get(nodeId);
    if (n) this.nodes.set(n.id, { ...n, online: false, lastSeen: new Date().toISOString() });
    this.relay.nodeGone(nodeId);
    // Handed over to the hub that replaced this one: not offline. The database is shared with that hub, which records
    // the node as linked; writing here would undo it.
    if (this.standingBy) return;
    if (n) { this.db.saveNode(this.nodes.get(n.id)!); this.broadcast({ t: 'node', node: this.nodes.get(n.id)! }); }
    const release = this.releases.updating(nodeId);
    this.event({ kind: 'node.disconnected', nodeId, actor: 'system', data: { name: n?.name, ...(release ? { update: true, reason: `restarting into release ${release.slice(0, 12)}` } : {}) } });
  }

  private onNodeMessage(nodeId: string, m: NodeToHub): void {
    switch (m.t) {
      case 'inventory': {
        for (const [id, a] of this.accounts) if (a.nodeId === nodeId && !m.accounts.some((x) => x.id === id)) { this.accounts.delete(id); this.broadcast({ t: 'account.removed', accountId: id }); }
        for (const [id, s] of this.sessions) if (s.nodeId === nodeId && !m.sessions.some((x) => x.id === id)) { this.sessions.delete(id); this.broadcast({ t: 'session.removed', sessionId: id }); }
        for (const a of m.accounts) this.setAccount(a);
        for (const s of m.sessions) this.setSession(s);
        this.relay.reattach(m.sessions.map((s) => s.id));
        break;
      }
      case 'account': this.setAccount(m.account); break;
      case 'account.removed': this.accounts.delete(m.accountId); this.broadcast({ t: 'account.removed', accountId: m.accountId }); break;
      case 'session': this.setSession(m.session); break;
      case 'session.removed': {
        this.sessions.delete(m.sessionId);
        this.broadcast({ t: 'session.removed', sessionId: m.sessionId });
        this.bus.emit(`session:${m.sessionId}`);
        break;
      }
      case 'event': this.event(m.event); break;
      default: break; // hello again, or rpc.result (the links settle those)
    }
  }

  private setAccount(a: AccountInfo): void {
    this.accounts.set(a.id, a);
    this.broadcast({ t: 'account', account: a });
  }

  private setSession(s: SessionInfo): void {
    const prev = this.sessions.get(s.id);
    this.sessions.set(s.id, s);
    this.broadcast({ t: 'session', session: s });
    this.bus.emit(`session:${s.id}`, s);
    if (s.state === 'limited' && prev?.state !== 'limited' && s.autoRotate && (s.role === 'worker' || s.role === 'supervisor')) void this.autoRotate(s.id);
  }

  rpc<M extends RpcMethod>(nodeId: string, method: M, params: RpcParams<M>, timeoutMs = 30_000): Promise<RpcResults[M]> {
    // Register returned entities right away: the node's own (batched) update may arrive a few ms later,
    // and API callers (UI navigation, supervisor) expect read-after-write.
    return this.links.rpc(nodeId, method, params, timeoutMs).then((r) => {
      if (SESSION_RESULTS.has(method)) this.setSession(r as SessionInfo);
      else if (ACCOUNT_RESULTS.has(method)) this.setAccount(r as AccountInfo);
      return r;
    });
  }

  // ================================================================== rotation (RFC §4.6)
  /** Ready account on the node with the most headroom (rules/rotation.ts). */
  pickAccount(nodeId: string, exclude: string[] = []): AccountInfo | null {
    return pickAccount(this.accounts.values(), nodeId, exclude);
  }

  async handoff(sessionId: string, toAccountId: string | undefined, actor: Actor): Promise<SessionInfo> {
    const s = this.sessions.get(sessionId);
    if (!s) throw new HttpError(404, 'no such session');
    const target = toAccountId ? this.accounts.get(toAccountId) : this.pickAccount(s.nodeId, [s.accountId]);
    if (!target) throw new HttpError(409, 'no ready account with headroom on this node');
    if (target.nodeId !== s.nodeId) throw new HttpError(400, 'handoff only works between accounts on the same node');
    this.audit(actor, 'handoff', { sessionId, accountId: target.id, nodeId: s.nodeId }, { from: s.accountId, to: target.id });
    return this.rpc(s.nodeId, 'session.handoff', { sessionId, toAccountId: target.id }, 60_000);
  }

  private async autoRotate(sessionId: string): Promise<void> {
    if (this.rotating.has(sessionId)) return;
    this.rotating.add(sessionId);
    try {
      const s = this.sessions.get(sessionId)!;
      const target = this.pickAccount(s.nodeId, [s.accountId]);
      if (!target) { this.event({ kind: 'rotation.unavailable', sessionId, nodeId: s.nodeId, accountId: s.accountId, actor: 'system', data: { reason: 'no ready account with headroom' } }); return; }
      await this.handoff(sessionId, target.id, 'system');
      const ok = await this.waitSession(sessionId, (x) => x.state === 'idle', 120_000);
      if (ok && this.cfg.rotateResumePrompt) {
        const r = await this.rpc(s.nodeId, 'session.submit', { sessionId, text: this.cfg.rotateResumePrompt });
        this.audit('system', 'prompt', { sessionId, nodeId: s.nodeId }, { text: this.cfg.rotateResumePrompt, reason: 'auto-rotate resume', accepted: r.accepted });
      }
      this.event({ kind: 'rotation.complete', sessionId, nodeId: s.nodeId, accountId: target.id, actor: 'system', data: { from: s.accountId, to: target.id, resumed: ok } });
    } catch (e) {
      this.event({ kind: 'rotation.failed', sessionId, actor: 'system', data: { error: e instanceof Error ? e.message : String(e) } });
    } finally {
      this.rotating.delete(sessionId);
    }
  }

  /** Resolves true when pred holds, false on timeout, removal or abort (the caller went away). */
  waitSession(sessionId: string, pred: (s: SessionInfo) => boolean, timeoutMs: number, signal?: AbortSignal): Promise<boolean> {
    const cur = this.sessions.get(sessionId);
    if (!cur || signal?.aborted) return Promise.resolve(false);
    if (pred(cur)) return Promise.resolve(true);
    return new Promise((resolve) => {
      const key = `session:${sessionId}`;
      const on = () => {
        const s = this.sessions.get(sessionId);
        if (!s) { done(false); return; }
        if (pred(s)) done(true);
      };
      const abort = () => done(false);
      const done = (v: boolean) => { clearTimeout(t); this.bus.off(key, on); this.bus.off('standby', abort); signal?.removeEventListener('abort', abort); resolve(v); };
      const t = setTimeout(() => done(false), timeoutMs);
      this.bus.on(key, on);
      this.bus.on('standby', abort);
      signal?.addEventListener('abort', abort, { once: true });
    });
  }
}

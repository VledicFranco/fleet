// The hub's core: the registry of nodes, accounts and sessions (rebuilt from what nodes report), events and the
// audit log, node RPCs with read-after-write, and rotation when a session's account runs out (RFC §4.6). It wires the
// node links (nodes.ts) and the browsers' terminal relay (relay.ts); the rules it applies are in rules/.
import { EventEmitter } from 'node:events';
import type { WebSocket } from 'ws';
import type { AccountInfo, NodeInfo, SessionInfo, FleetEvent, NewFleetEvent, HubToBrowser, FleetState, RpcMethod, RpcParams, RpcResults, Actor, Suggestion, NodeToHub } from '@fleet/protocol';
import type { Db } from '../store/index.ts';
import { HttpError } from '../errors.ts';
import { freesPlace, NODE_DRAIN_MS, noRotationReason, pickAccount, typingHoldsRelease } from '../rules/index.ts';
import { AccountCaps } from './caps.ts';
import { NodeLinks, type NodeHello } from './nodes.ts';
import { ReleaseDesk } from './releases.ts';
import { TermRelay } from './relay.ts';

export interface HubConfig {
  publicUrl: string;
  allowedPermissionModes: string[];
  /** How many worker and supervisor sessions one account may run at once (H-3); undefined: no cap per account. */
  maxSessionsPerAccount?: number;
  rotateResumePrompt: string;
  humanActiveMs: number;
  /** WebSocket keep-alive: ping interval; a socket that misses a whole interval is terminated. */
  heartbeatMs: number;
  /** The supervisor's provenance gate (RFC 002 §2): `shadow` (the default) audits the writes it would hold; `off` skips it. */
  supervisorGate?: 'shadow' | 'off';
  /** The release this hub runs (ADR-006), or null for a source checkout. */
  release?: string | null;
  /** What a release defaults to, and all the supervisor may release (the keeper enforces it). */
  releaseBranch?: string;
  /** The id of the web UI build the hub serves, read each time it tells a page (`webBuildId` from `@fleet/web`). */
  webBuild?: () => string | null;
}

/** After the public port is routed to this hub, how long an RPC waits for a known node to redial before saying it is offline. */
const RECONNECT_GRACE_MS = 5000;
/** Handing over, how long a node link stays open for the answers to RPCs in flight. Under the keeper's reconnect wait. */
const HAND_OVER_MS = 5000;
/** After a rotation's handoff, how long its resume prompt waits for the session to be idle on its new account. */
const RESUME_MS = 180_000;
/** Rotations whose resume prompt is not sent yet, kept in the database: the hub that replaces this one sends them. */
const PENDING_RESUMES = 'rotation.pendingResumes';
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const SESSION_RESULTS = new Set<string>(['session.spawn', 'session.handoff', 'session.revive', 'session.update', 'account.login']);
const ACCOUNT_RESULTS = new Set<string>(['account.create', 'account.refresh', 'account.probe']);

export class Hub {
  readonly nodes = new Map<string, NodeInfo>();
  readonly accounts = new Map<string, AccountInfo>();
  readonly sessions = new Map<string, SessionInfo>();
  /** Online nodes whose inventory arrived since they connected: for those the hub knows every session. */
  readonly reported = new Set<string>();
  /** When this hub started (the keeper gives nodes a moment to report in). */
  readonly startedAt = Date.now();
  /** Sessions whose last exit was asked for (the node's session.exited says requested): not a crash. The keeper reads it. */
  readonly stopRequested = new Set<string>();
  /**
   * What a session is relaunched with on a handoff when the hub knows newer values than its first start (ADR-008): the
   * keeper sets it for Lysica, so a rotation, the owner's handoff and the keeper's move all bring her current charter,
   * MCP server and model.
   */
  relaunchFor: (s: SessionInfo) => Omit<RpcParams<'session.handoff'>, 'sessionId' | 'toAccountId'> = () => ({});
  /** Why a handoff of this session would be undone at once (the keeper sets it for Lysica: asleep, retired), or null. */
  handoffRefusal: (s: SessionInfo) => string | null = () => null;
  /** A handoff of this session succeeded with relaunchFor's values (the keeper records what Lysica now runs with). */
  relaunched: (s: SessionInfo) => void = () => {};
  /** Why a prompt must not be typed into this session now (the keeper sets it while Lysica restarts), or null. */
  submitRefusal: (s: SessionInfo) => string | null = () => null;
  /** closeAll ran: the hub is stopping, and a long poll asked now is answered at once (as it is if its condition holds, timedOut if not). */
  private stopping = false;
  private readonly humanActive = new Map<string, number>();
  /** When the owner last typed into each session's terminal (keystrokes, not a prompt sent whole): typingHoldsRelease. */
  private readonly terminalTyped = new Map<string, number>();
  private readonly rotating = new Set<string>();
  /** Sessions whose resume prompt a loop of this hub is sending (sendResume runs once per session). */
  private readonly resuming = new Set<string>();
  /** Sessions that ran out while this hub was on standby: rotated if it gets the port back (a rollback). */
  private readonly missedRotations = new Set<string>();
  /** Replaced by a new release (ADR-006): peers are being handed over, so a closing link is not a node going offline. */
  private standingBy = false;
  /** When the public port was last routed here: the owner may have been typing on the hub before (humanIsActive). */
  private activatedAt = 0;
  readonly bus = new EventEmitter();
  private readonly links: NodeLinks;
  private readonly relay: TermRelay;
  readonly releases: ReleaseDesk;
  private readonly caps: AccountCaps;

  constructor(readonly db: Db, readonly cfg: HubConfig) {
    for (const n of db.nodes()) this.nodes.set(n.id, n);
    this.bus.setMaxListeners(1000);
    this.caps = new AccountCaps(cfg.maxSessionsPerAccount, this.sessions, this.accounts);
    this.links = new NodeLinks({
      hello: (m) => this.nodeHello(m),
      message: (nodeId, m) => this.onNodeMessage(nodeId, m),
      frame: (raw) => this.relay.frame(raw),
      closed: (nodeId) => this.nodeClosed(nodeId),
    }, cfg.heartbeatMs, (id) => this.nodes.get(id)?.name ?? id, cfg.release ?? null);
    this.relay = new TermRelay({
      session: (id) => this.sessions.get(id),
      state: () => this.state(),
      rpc: (nodeId, method, params) => this.rpc(nodeId, method, params),
      toNode: (nodeId, m) => this.links.send(nodeId, m),
      markHuman: (id) => { this.markHuman(id); this.terminalTyped.set(id, Date.now()); },
    }, cfg.heartbeatMs);
    this.releases = new ReleaseDesk({
      webBuild: () => cfg.webBuild?.() ?? null,
      setting: (k) => this.db.setting(k),
      setSetting: (k, v) => this.db.setSetting(k, v),
      nodes: () => [...this.nodes.values()],
      sessions: () => [...this.sessions.values()],
      // The drain the hub's wait is set from (nodeUpdateWaitMs), not whatever default the node has.
      update: (nodeId, release) => this.rpc(nodeId, 'node.update', { release, drainMs: NODE_DRAIN_MS, humanActiveMs: cfg.humanActiveMs }),
      ownerTyping: () => typingHoldsRelease(this.terminalTyped.values(), Date.now(), cfg.humanActiveMs),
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
    this.bus.emit('event', ev); // memory listens (hub/src/memory/feed.ts)
    return ev;
  }

  audit(actor: Actor, action: string, refs: { sessionId?: string | null; accountId?: string | null; nodeId?: string | null }, data: Record<string, unknown> = {}): void {
    this.event({ kind: `audit.${action}`, actor, sessionId: refs.sessionId ?? null, accountId: refs.accountId ?? null, nodeId: refs.nodeId ?? null, data });
  }

  suggestionChanged(s: Suggestion): void { this.broadcast({ t: 'suggestion', suggestion: s }); }

  /** Something about nodes, accounts or sessions changed (the Lysica keeper listens). */
  private changed(): void { this.bus.emit('changed'); }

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

  /**
   * Hub shutdown: tell every peer, so nodes redial at once and browsers show "reconnecting", and end the long polls
   * (they answer timedOut, as on standby, instead of holding the stop until its grace and being cut).
   */
  closeAll(): void {
    this.stopping = true;
    this.links.closeAll(1001, 'hub shutting down');
    this.relay.closeAll(1001, 'hub shutting down');
    this.bus.emit('waits.end');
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
    this.bus.emit('waits.end');
  }

  /** The public port is routed here: nodes are redialling, so an RPC waits a moment for its node before failing. */
  activate(): void {
    this.standingBy = false;
    this.activatedAt = Date.now();
    this.releases.resume(RECONNECT_GRACE_MS);
    this.links.expectReconnects(RECONNECT_GRACE_MS);
    this.resumePending();
    // A link the hand-over had not closed yet (an RPC in flight on it) sends no new inventory: its sessions are current.
    for (const nodeId of this.links.linked()) { this.rotateMissed(nodeId); this.placeFreed(nodeId); }
  }

  /**
   * Rotations that reached this hub on standby, looked at once their node's inventory (not its hello) says how each
   * session is now, or at once for a node whose link stayed open: one still limited is rotated; one the other hub
   * rotated meanwhile is not rotated again.
   */
  private rotateMissed(nodeId: string): void {
    if (this.standingBy) return; // replaced again: they stay missed
    for (const id of [...this.missedRotations]) {
      const s = this.sessions.get(id);
      if (s && s.nodeId !== nodeId) continue;
      this.missedRotations.delete(id);
      if (s?.state === 'limited' && s.autoRotate) void this.autoRotate(id);
    }
  }

  /** Sends the resume prompts of rotations a hub before this one started (a release, a crash restart). */
  resumePending(): void {
    for (const id of Object.keys(this.pendingResumes())) {
      void this.sendResume(id).catch((e) => this.event({ kind: 'rotation.failed', sessionId: id, actor: 'system', data: { error: `resume: ${e instanceof Error ? e.message : String(e)}` } }));
    }
  }

  /** The ids of the nodes linked to this hub right now. */
  linkedNodes(): string[] { return this.links.linked(); }

  /** Those of them that answer a ping within `ms` (the keeper's canary: a node asleep is not waited for). */
  respondingNodes(ms: number): Promise<string[]> { return this.links.responding(ms); }

  // ================================================================== nodes
  private nodeHello(m: NodeHello): void {
    const t = new Date().toISOString();
    const info: NodeInfo = { id: m.nodeId, name: m.name, hostname: m.hostname, os: m.os, version: m.version, claudeVersion: m.claudeVersion, roots: m.roots, online: true, connectedAt: t, lastSeen: t, release: m.release ?? null, keeper: m.keeper ?? false };
    this.nodes.set(info.id, info);
    // A new hello means a new link: its sessions are known again only from its next inventory (also when the hub never
    // saw the old link close).
    this.reported.delete(info.id);
    this.db.saveNode(info);
    this.broadcast({ t: 'node', node: info });
    this.event({ kind: 'node.connected', nodeId: info.id, actor: 'system', data: { name: info.name, claudeVersion: info.claudeVersion, release: info.release } });
    this.changed();
  }

  private nodeClosed(nodeId: string): void {
    const n = this.nodes.get(nodeId);
    if (n) this.nodes.set(n.id, { ...n, online: false, lastSeen: new Date().toISOString() });
    this.reported.delete(nodeId);
    this.relay.nodeGone(nodeId);
    this.changed();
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
        for (const [id, s] of this.sessions) if (s.nodeId === nodeId && !m.sessions.some((x) => x.id === id)) { this.sessions.delete(id); this.broadcast({ t: 'session.removed', sessionId: id }); this.bus.emit('session.removed', id); this.bus.emit(`session:${id}`); }
        for (const a of m.accounts) this.setAccount(a);
        // Every session is recorded before any reacts (a rotation counts every account's sessions, H-3).
        const prevs = m.sessions.map((s) => this.sessions.get(s.id));
        for (const s of m.sessions) this.setSession(s, false);
        m.sessions.forEach((s, k) => this.sessionChanged(prevs[k], s));
        this.relay.reattach(m.sessions.map((s) => s.id));
        this.reported.add(nodeId);
        this.rotateMissed(nodeId);
        this.placeFreed(nodeId); // it may have dropped sessions that held places under the cap
        this.changed();
        break;
      }
      case 'account': this.setAccount(m.account); break;
      case 'account.removed': this.accounts.delete(m.accountId); this.broadcast({ t: 'account.removed', accountId: m.accountId }); this.changed(); break;
      case 'session': this.setSession(m.session); break;
      case 'session.removed': {
        this.stopRequested.delete(m.sessionId);
        this.sessions.delete(m.sessionId);
        this.broadcast({ t: 'session.removed', sessionId: m.sessionId });
        this.bus.emit(`session:${m.sessionId}`);
        this.bus.emit('session.removed', m.sessionId);
        this.placeFreed(nodeId);
        this.changed();
        break;
      }
      // The link says which node this is: an event naming another one (a rollout outcome, say) is not taken from it.
      case 'event':
        if (m.event.kind === 'session.exited' && m.event.sessionId) {
          if (m.event.data?.requested) this.stopRequested.add(m.event.sessionId); else this.stopRequested.delete(m.event.sessionId);
        }
        this.event({ ...m.event, nodeId });
        break;
      default: break; // hello again, or rpc.result (the links settle those)
    }
  }

  private setAccount(a: AccountInfo): void {
    this.accounts.set(a.id, a);
    this.broadcast({ t: 'account', account: a });
    this.changed();
  }

  private setSession(s: SessionInfo, react = true): void {
    const prev = this.sessions.get(s.id);
    this.sessions.set(s.id, s);
    this.broadcast({ t: 'session', session: s });
    this.bus.emit(`session:${s.id}`, s);
    this.changed();
    if (react) this.sessionChanged(prev, s);
  }

  /** What a session's change sets off: a rotation when it runs out, a blocked rotation when it frees a place. */
  private sessionChanged(prev: SessionInfo | undefined, s: SessionInfo): void {
    if (s.state === 'limited' && prev?.state !== 'limited' && s.autoRotate && (s.role === 'worker' || s.role === 'supervisor')) void this.autoRotate(s.id);
    if (freesPlace(prev, s)) this.placeFreed(s.nodeId);
  }

  rpc<M extends RpcMethod>(nodeId: string, method: M, params: RpcParams<M>, timeoutMs = 30_000): Promise<RpcResults[M]> {
    // The per-account cap (H-3) is checked here, the one way every spawn, revive and handoff reaches a node, and the
    // start holds its place until the node answers.
    let held: ReturnType<AccountCaps['hold']>;
    try { held = this.caps.hold(method, params as Record<string, unknown>); } catch (e) { return Promise.reject(e); }
    // Register returned entities right away: the node's own (batched) update may arrive a few ms later,
    // and API callers (UI navigation, supervisor) expect read-after-write.
    return this.links.rpc(nodeId, method, params, timeoutMs).then((r) => {
      try {
        if (SESSION_RESULTS.has(method)) this.setSession(r as SessionInfo);
        else if (ACCOUNT_RESULTS.has(method)) this.setAccount(r as AccountInfo);
      } finally { if (held) this.caps.release(held); } // never held forever by a listener that throws
      return r;
    }, (e: unknown) => {
      if (held) this.caps.failed(held, e instanceof HttpError && e.unsent, () => this.placeFreed(nodeId));
      throw e;
    });
  }

  /**
   * A place under the per-account cap freed up on this node (a session exited, left or was removed, or a start
   * failed): the limited sessions whose rotation the cap blocked are rotated now, once each, if an account has a place.
   */
  private placeFreed(nodeId: string): void {
    if (this.standingBy) return;
    for (const id of this.caps.unblock(nodeId, (s) => this.pickAccount(nodeId, [s.accountId]) !== null)) void this.autoRotate(id);
  }

  /** Accounts at their session cap (H-3, caps.ts), starts in flight included but for `except`'s own; none without a cap. */
  fullAccounts(except?: string): Set<string> { return this.caps.full(except); }

  // ================================================================== rotation (RFC §4.6)
  /** Ready account on the node with the most headroom (rules/rotation.ts), skipping those at their session cap. */
  pickAccount(nodeId: string, exclude: string[] = []): AccountInfo | null {
    return pickAccount(this.accounts.values(), nodeId, [...exclude, ...this.fullAccounts()]);
  }

  async handoff(sessionId: string, toAccountId: string | undefined, actor: Actor): Promise<SessionInfo> {
    const s = this.sessions.get(sessionId);
    if (!s) throw new HttpError(404, 'no such session');
    const refused = this.handoffRefusal(s);
    if (refused) throw new HttpError(409, refused);
    const target = toAccountId ? this.accounts.get(toAccountId) : this.pickAccount(s.nodeId, [s.accountId]);
    if (!target) throw new HttpError(409, 'no ready account with headroom on this node');
    if (target.nodeId !== s.nodeId) throw new HttpError(400, 'handoff only works between accounts on the same node');
    // Refused before it is audited: the hub never asks the node.
    const full = target.id !== s.accountId ? this.caps.refusal(target.id) : null;
    if (full) throw full;
    this.audit(actor, 'handoff', { sessionId, accountId: target.id, nodeId: s.nodeId }, { from: s.accountId, to: target.id });
    const moved = await this.rpc(s.nodeId, 'session.handoff', { sessionId, toAccountId: target.id, ...this.relaunchFor(s) }, 60_000);
    this.relaunched(moved);
    return moved;
  }

  private async autoRotate(sessionId: string): Promise<void> {
    // On standby the hub that has the port rotates: a prompt queued here now would come after it looked for them.
    // Rolled back to, this hub rotates it then (rotateMissed).
    if (this.standingBy) { this.missedRotations.add(sessionId); return; }
    if (this.rotating.has(sessionId)) return;
    // A hub before this one (a release) is rotating it: its handoff finishes on the node, and activate() resumes it.
    // An entry past its time is a rotation long over, whose prompt was never sent: it holds nothing up. Once its time
    // is up the session is looked at again: still limited, that handoff failed, and this hub rotates it.
    const pending = this.pendingResumes()[sessionId];
    if (pending && Date.now() <= pending.until) {
      setTimeout(() => {
        const s = this.sessions.get(sessionId);
        if (s?.state === 'limited' && s.autoRotate) void this.autoRotate(sessionId);
      }, pending.until - Date.now() + 1000).unref();
      return;
    }
    this.rotating.add(sessionId);
    try {
      const s = this.sessions.get(sessionId)!;
      const target = this.pickAccount(s.nodeId, [s.accountId]);
      if (!target) {
        const capped = pickAccount(this.accounts.values(), s.nodeId, [s.accountId]) !== null;
        // placeFreed retries a capped one; said once while it waits, not again at each retry the cap blocks.
        if (capped && !this.caps.block(sessionId)) return;
        const data = { reason: noRotationReason(capped, this.caps.cap), ...(capped ? { cap: this.caps.cap } : {}) };
        this.event({ kind: 'rotation.unavailable', sessionId, nodeId: s.nodeId, accountId: s.accountId, actor: 'system', data });
        return;
      }
      this.caps.placed(sessionId);
      // Recorded before the handoff: if a new release of the hub takes over meanwhile, that hub sends the prompt.
      if (this.cfg.rotateResumePrompt) this.queueResume(sessionId, this.cfg.rotateResumePrompt);
      try {
        await this.handoff(sessionId, target.id, 'system');
      } catch (e) {
        if (!this.standingBy) this.queueResume(sessionId, null);
        throw e;
      }
      const resumed = await this.sendResume(sessionId);
      this.event({ kind: 'rotation.complete', sessionId, nodeId: s.nodeId, accountId: target.id, actor: 'system', data: { from: s.accountId, to: target.id, resumed: resumed ?? 'by the hub that replaced this one' } });
    } catch (e) {
      // Replaced meanwhile, the hand-over cut the call: the node may still finish it, and the hub that has the port
      // sends the resume prompt or, if it failed, rotates the session once that prompt's time is up.
      if (!this.standingBy) this.event({ kind: 'rotation.failed', sessionId, actor: 'system', data: { error: e instanceof Error ? e.message : String(e) } });
    } finally {
      this.rotating.delete(sessionId);
    }
  }

  /** Records (or with null forgets) the prompt that carries a rotated session's work on. */
  queueResume(sessionId: string, text: string | null): void {
    const all = this.pendingResumes();
    if (text) all[sessionId] = { text, until: Date.now() + RESUME_MS };
    else delete all[sessionId];
    this.db.setSetting(PENDING_RESUMES, JSON.stringify(all));
  }

  /**
   * Sends a rotated session's resume prompt once the session is idle on its new account: true if it was accepted,
   * false if not or never idle in time, null if this hub was replaced first (the new one sends it, from activate()).
   */
  async sendResume(sessionId: string): Promise<boolean | null> {
    if (this.resuming.has(sessionId)) return null;
    this.resuming.add(sessionId);
    try {
      for (;;) {
        const p = this.pendingResumes()[sessionId];
        if (!p) return false;
        if (this.standingBy) return null;
        if (Date.now() > p.until) { this.queueResume(sessionId, null); return false; }
        const s = this.sessions.get(sessionId);
        // A session restarting (Lysica taking her current charter) is waited for: the prompt goes once she is back.
        if (s?.state === 'idle' && this.nodes.get(s.nodeId)?.online && !this.submitRefusal(s)) {
          this.queueResume(sessionId, null);
          const r = await this.rpc(s.nodeId, 'session.submit', { sessionId, text: p.text });
          this.audit('system', 'prompt', { sessionId, nodeId: s.nodeId }, { text: p.text, reason: 'auto-rotate resume', accepted: r.accepted });
          return r.accepted;
        }
        await sleep(500);
      }
    } finally {
      this.resuming.delete(sessionId);
    }
  }

  /** A rotation's resume prompt still waits to be sent to this session (here, or by the hub that replaces this one). */
  hasPendingResume(sessionId: string): boolean {
    const p = this.pendingResumes()[sessionId];
    return this.resuming.has(sessionId) || (p !== undefined && Date.now() <= p.until);
  }

  private pendingResumes(): Record<string, { text: string; until: number }> {
    try { return JSON.parse(this.db.setting(PENDING_RESUMES) ?? '{}') as Record<string, { text: string; until: number }>; } catch { return {}; }
  }

  /**
   * Resolves true when pred holds; false on timeout, removal or abort (the caller went away). A standby or a stop
   * ends the waits already open with false (the caller asks again, of the hub that has the port then). A wait asked
   * while the hub stops gets false at once unless its condition holds; one asked on standby waits as usual (a
   * rollback may make this hub the active one again).
   */
  waitSession(sessionId: string, pred: (s: SessionInfo) => boolean, timeoutMs: number, signal?: AbortSignal): Promise<boolean> {
    const cur = this.sessions.get(sessionId);
    if (!cur || signal?.aborted) return Promise.resolve(false);
    if (pred(cur)) return Promise.resolve(true);
    if (this.stopping) return Promise.resolve(false);
    return new Promise((resolve) => {
      const key = `session:${sessionId}`;
      const on = () => {
        const s = this.sessions.get(sessionId);
        if (!s) { done(false); return; }
        if (pred(s)) done(true);
      };
      const abort = () => done(false);
      const done = (v: boolean) => { clearTimeout(t); this.bus.off(key, on); this.bus.off('waits.end', abort); signal?.removeEventListener('abort', abort); resolve(v); };
      const t = setTimeout(() => done(false), timeoutMs);
      this.bus.on(key, on);
      this.bus.on('waits.end', abort);
      signal?.addEventListener('abort', abort, { once: true });
    });
  }
}

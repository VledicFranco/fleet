// Hub core: registry of nodes/accounts/sessions (rebuilt from node inventories), node RPC, browser
// fan-out, terminal relay with snapshot/seq splicing (RFC §4.2), rotation (§4.6), audit.
import { EventEmitter } from 'node:events';
import type { WebSocket } from 'ws';
import type { AccountInfo, NodeInfo, SessionInfo, FleetEvent, NewFleetEvent, HubToBrowser, FleetState, RpcMethod, RpcParams, RpcResults, TermSnapshot, Actor, Suggestion } from '@fleet/protocol';
import { NodeToHub, BrowserToHub, decodeTermFrame } from '@fleet/protocol';
import type { Db } from './db.ts';

export interface HubConfig {
  publicUrl: string;
  allowedPermissionModes: string[];
  rotateResumePrompt: string;
  humanActiveMs: number;
  /** WebSocket keep-alive: ping interval; a socket that misses a whole interval is terminated. */
  heartbeatMs: number;
}

const SESSION_RESULTS = new Set<string>(['session.spawn', 'session.handoff', 'session.update', 'account.login']);
const ACCOUNT_RESULTS = new Set<string>(['account.create', 'account.refresh', 'account.probe']);

interface NodeConn {
  ws: WebSocket;
  nodeId: string;
  pending: Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>;
  nextId: number;
}

interface Attachment { live: boolean; lastSeq: number; buffer: Array<{ seq: number; raw: Buffer }> }
interface BrowserConn { ws: WebSocket; attached: Map<string, Attachment> }

export class Hub {
  readonly nodes = new Map<string, NodeInfo>();
  readonly accounts = new Map<string, AccountInfo>();
  readonly sessions = new Map<string, SessionInfo>();
  private readonly conns = new Map<string, NodeConn>();
  private readonly browsers = new Set<BrowserConn>();
  private readonly viewers = new Map<string, Set<BrowserConn>>();
  private readonly humanActive = new Map<string, number>();
  private readonly rotating = new Set<string>();
  readonly bus = new EventEmitter();

  constructor(readonly db: Db, readonly cfg: HubConfig) {
    for (const n of db.nodes()) this.nodes.set(n.id, n);
    this.bus.setMaxListeners(1000);
  }

  // ================================================================== state + broadcast
  state(): FleetState {
    return {
      nodes: [...this.nodes.values()],
      accounts: [...this.accounts.values()],
      sessions: [...this.sessions.values()],
      events: this.db.recentEvents(200),
      suggestions: this.db.pendingSuggestions(),
    };
  }

  private broadcast(m: HubToBrowser): void {
    const s = JSON.stringify(m);
    for (const b of this.browsers) if (b.ws.readyState === 1) b.ws.send(s);
  }

  event(e: Omit<NewFleetEvent, 'at'> & { at?: string }): FleetEvent {
    const ev = this.db.addEvent({ ...e, at: e.at ?? new Date().toISOString() });
    this.broadcast({ t: 'event', event: ev });
    return ev;
  }

  audit(actor: Actor, action: string, refs: { sessionId?: string | null; accountId?: string | null; nodeId?: string | null }, data: Record<string, unknown> = {}): void {
    this.event({ kind: `audit.${action}`, actor, sessionId: refs.sessionId ?? null, accountId: refs.accountId ?? null, nodeId: refs.nodeId ?? null, data });
  }

  suggestionChanged(s: Suggestion): void { this.broadcast({ t: 'suggestion', suggestion: s }); }

  markHuman(sessionId: string): void { this.humanActive.set(sessionId, Date.now()); }
  humanIsActive(sessionId: string): boolean { return Date.now() - (this.humanActive.get(sessionId) ?? 0) < this.cfg.humanActiveMs; }

  // ================================================================== socket hygiene
  /**
   * Every socket gets an error listener (ws emits 'error' for protocol violations such as an oversized
   * message; unhandled, that would crash the hub) and a ping/pong heartbeat, so a peer that vanished
   * without closing (sleep, network change, a hung process) is noticed and its 'close' runs.
   */
  private guard(ws: WebSocket, label: string): void {
    ws.on('error', (e) => { console.error(`[fleet-hub] ${label} socket error: ${e.message}`); });
    let alive = true;
    const heard = () => { alive = true; };
    ws.on('pong', heard);
    ws.on('message', heard);
    const t = setInterval(() => {
      if (!alive) { console.error(`[fleet-hub] ${label} stopped answering; dropping it`); ws.terminate(); return; }
      alive = false;
      try { ws.ping(); } catch { /* closing */ }
    }, this.cfg.heartbeatMs);
    ws.on('close', () => clearInterval(t));
  }

  /** Hub shutdown: tell every peer, so nodes redial at once and browsers show "reconnecting". */
  closeAll(): void {
    for (const c of this.conns.values()) { try { c.ws.close(1001, 'hub shutting down'); } catch { /* gone */ } }
    for (const b of this.browsers) { try { b.ws.close(1001, 'hub shutting down'); } catch { /* gone */ } }
  }

  // ================================================================== nodes
  acceptNode(ws: WebSocket): void {
    this.guard(ws, 'node');
    let conn: NodeConn | null = null;
    const helloTimer = setTimeout(() => { if (!conn) ws.close(4401, 'hello timeout'); }, 5000);
    ws.on('message', (data, isBinary) => {
      if (isBinary) { if (conn) this.onTermFrame(data as Buffer); return; }
      let msg: NodeToHub;
      try {
        const parsed = NodeToHub.safeParse(JSON.parse(data.toString()));
        if (!parsed.success) return;
        msg = parsed.data;
      } catch { return; }
      if (!conn) {
        if (msg.t !== 'hello') { ws.close(4400, 'expected hello'); return; }
        clearTimeout(helloTimer);
        const old = this.conns.get(msg.nodeId);
        if (old) old.ws.close(4409, 'replaced by a new connection');
        conn = { ws, nodeId: msg.nodeId, pending: new Map(), nextId: 1 };
        this.conns.set(msg.nodeId, conn);
        const t = new Date().toISOString();
        const info: NodeInfo = { id: msg.nodeId, name: msg.name, hostname: msg.hostname, os: msg.os, version: msg.version, claudeVersion: msg.claudeVersion, roots: msg.roots, online: true, connectedAt: t, lastSeen: t };
        this.nodes.set(info.id, info);
        this.db.saveNode(info);
        this.broadcast({ t: 'node', node: info });
        ws.send(JSON.stringify({ t: 'welcome', hubVersion: '0.1.0' }));
        this.event({ kind: 'node.connected', nodeId: info.id, actor: 'system', data: { name: info.name, claudeVersion: info.claudeVersion } });
        return;
      }
      this.onNodeMessage(conn, msg);
    });
    ws.on('close', () => {
      clearTimeout(helloTimer);
      if (!conn || this.conns.get(conn.nodeId) !== conn) return;
      this.conns.delete(conn.nodeId);
      for (const p of conn.pending.values()) { clearTimeout(p.timer); p.reject(new HttpError(503, 'node disconnected')); }
      conn.pending.clear();
      const n = this.nodes.get(conn.nodeId);
      if (n) { const off = { ...n, online: false, lastSeen: new Date().toISOString() }; this.nodes.set(n.id, off); this.db.saveNode(off); this.broadcast({ t: 'node', node: off }); }
      for (const [sid, set] of this.viewers) {
        if (this.sessions.get(sid)?.nodeId !== conn.nodeId) continue;
        for (const b of set) { b.attached.set(sid, { live: false, lastSeq: 0, buffer: [] }); this.sendTo(b, { t: 'term.error', sessionId: sid, message: 'node disconnected' }); }
      }
      this.event({ kind: 'node.disconnected', nodeId: conn.nodeId, actor: 'system', data: {} });
    });
  }

  private onNodeMessage(conn: NodeConn, m: NodeToHub): void {
    const nodeId = conn.nodeId;
    switch (m.t) {
      case 'inventory': {
        for (const [id, a] of this.accounts) if (a.nodeId === nodeId && !m.accounts.some((x) => x.id === id)) { this.accounts.delete(id); this.broadcast({ t: 'account.removed', accountId: id }); }
        for (const [id, s] of this.sessions) if (s.nodeId === nodeId && !m.sessions.some((x) => x.id === id)) { this.sessions.delete(id); this.broadcast({ t: 'session.removed', sessionId: id }); }
        for (const a of m.accounts) this.setAccount(a);
        for (const s of m.sessions) this.setSession(s);
        // Re-attach viewers that were watching this node's sessions before a reconnect.
        for (const s of m.sessions) for (const b of this.viewers.get(s.id) ?? []) void this.startStream(b, s.id);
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
      case 'rpc.result': {
        const p = conn.pending.get(m.id);
        if (!p) return;
        conn.pending.delete(m.id);
        clearTimeout(p.timer);
        if (m.ok) p.resolve(m.result); else p.reject(nodeError(m.error ?? 'rpc failed'));
        break;
      }
      case 'hello': break;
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
    const conn = this.conns.get(nodeId);
    if (!conn || conn.ws.readyState !== 1) return Promise.reject(new HttpError(503, `node ${this.nodes.get(nodeId)?.name ?? nodeId} is offline`));
    const id = conn.nextId++;
    const p = new Promise<RpcResults[M]>((resolve, reject) => {
      const timer = setTimeout(() => { conn.pending.delete(id); reject(new HttpError(504, `node rpc ${method} timed out`)); }, timeoutMs);
      conn.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      conn.ws.send(JSON.stringify({ t: 'rpc', id, method, params }));
    });
    // Register returned entities right away: the node's own (batched) update may arrive a few ms later,
    // and API callers (UI navigation, supervisor) expect read-after-write.
    return p.then((r) => {
      if (SESSION_RESULTS.has(method)) this.setSession(r as SessionInfo);
      else if (ACCOUNT_RESULTS.has(method)) this.setAccount(r as AccountInfo);
      return r;
    });
  }

  // ================================================================== rotation (RFC §4.6)
  /** Ready account on the node with the most headroom (lowest week %, then 5h %). */
  pickAccount(nodeId: string, exclude: string[] = []): AccountInfo | null {
    const t = Date.now();
    const score = (a: AccountInfo) => [a.usage?.weekPct ?? 50, a.usage?.sessionPct ?? 50];
    const c = [...this.accounts.values()]
      .filter((a) => a.nodeId === nodeId && a.status === 'ready' && !exclude.includes(a.id) && (!a.depletedUntil || Date.parse(a.depletedUntil) <= t))
      .sort((a, b) => { const [aw, as] = score(a), [bw, bs] = score(b); return aw - bw || as - bs || a.name.localeCompare(b.name); });
    return c[0] ?? null;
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
      const done = (v: boolean) => { clearTimeout(t); this.bus.off(key, on); signal?.removeEventListener('abort', abort); resolve(v); };
      const t = setTimeout(() => done(false), timeoutMs);
      this.bus.on(key, on);
      signal?.addEventListener('abort', abort, { once: true });
    });
  }

  // ================================================================== browsers + terminal relay
  acceptBrowser(ws: WebSocket): void {
    this.guard(ws, 'browser');
    const b: BrowserConn = { ws, attached: new Map() };
    this.browsers.add(b);
    this.sendTo(b, { t: 'fleet', ...this.state() });
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      let m: BrowserToHub;
      try { const p = BrowserToHub.safeParse(JSON.parse(data.toString())); if (!p.success) return; m = p.data; } catch { return; }
      const s = this.sessions.get(m.sessionId);
      if (m.t === 'attach') void this.attach(b, m.sessionId);
      else if (m.t === 'detach') this.detach(b, m.sessionId);
      else if (m.t === 'input' && s) {
        this.markHuman(s.id);
        this.rpc(s.nodeId, 'session.input', { sessionId: s.id, data: m.data }).catch((e) => this.sendTo(b, { t: 'term.error', sessionId: s.id, message: e.message }));
      } else if (m.t === 'resize' && s) {
        this.rpc(s.nodeId, 'session.resize', { sessionId: s.id, cols: Math.max(20, Math.min(500, m.cols)), rows: Math.max(5, Math.min(200, m.rows)) }).catch(() => undefined);
      }
    });
    ws.on('close', () => {
      for (const sid of [...b.attached.keys()]) this.detach(b, sid);
      this.browsers.delete(b);
    });
  }

  private sendTo(b: BrowserConn, m: HubToBrowser): void { if (b.ws.readyState === 1) b.ws.send(JSON.stringify(m)); }

  private async attach(b: BrowserConn, sessionId: string): Promise<void> {
    if (!this.sessions.has(sessionId)) { this.sendTo(b, { t: 'term.error', sessionId, message: 'no such session' }); return; }
    let set = this.viewers.get(sessionId);
    if (!set) { set = new Set(); this.viewers.set(sessionId, set); }
    set.add(b);
    await this.startStream(b, sessionId);
  }

  /** Subscribe the node, then splice: snapshot(seq=N) + buffered/live frames with seq > N. */
  private async startStream(b: BrowserConn, sessionId: string): Promise<void> {
    const s = this.sessions.get(sessionId);
    if (!s) return;
    const att: Attachment = { live: false, lastSeq: 0, buffer: [] };
    b.attached.set(sessionId, att);
    const conn = this.conns.get(s.nodeId);
    if (!conn || conn.ws.readyState !== 1) { this.sendTo(b, { t: 'term.error', sessionId, message: 'node offline' }); return; }
    conn.ws.send(JSON.stringify({ t: 'term.sub', sessionId }));
    try {
      const snap: TermSnapshot = await this.rpc(s.nodeId, 'session.snapshot', { sessionId });
      if (b.attached.get(sessionId) !== att) return;
      this.sendTo(b, { t: 'term.snapshot', ...snap });
      att.lastSeq = snap.seq;
      for (const f of att.buffer) if (f.seq > att.lastSeq) { b.ws.send(f.raw, { binary: true }); att.lastSeq = f.seq; }
      att.buffer = [];
      att.live = true;
    } catch (e) {
      this.sendTo(b, { t: 'term.error', sessionId, message: e instanceof Error ? e.message : String(e) });
    }
  }

  private detach(b: BrowserConn, sessionId: string): void {
    b.attached.delete(sessionId);
    const set = this.viewers.get(sessionId);
    if (!set) return;
    set.delete(b);
    if (set.size === 0) {
      this.viewers.delete(sessionId);
      const s = this.sessions.get(sessionId);
      const conn = s && this.conns.get(s.nodeId);
      if (conn && conn.ws.readyState === 1) conn.ws.send(JSON.stringify({ t: 'term.unsub', sessionId }));
    }
  }

  private onTermFrame(raw: Buffer): void {
    const f = decodeTermFrame(raw);
    if (!f) return;
    for (const b of this.viewers.get(f.sessionId) ?? []) {
      const att = b.attached.get(f.sessionId);
      if (!att) continue;
      if (!att.live) { att.buffer.push({ seq: f.seq, raw }); continue; }
      if (f.seq <= att.lastSeq) continue;
      att.lastSeq = f.seq;
      if (b.ws.readyState === 1) {
        // Slow viewer protection: if the socket is badly backed up, force a resync instead of queueing forever.
        if (b.ws.bufferedAmount > 8 * 1024 * 1024) { void this.startStream(b, f.sessionId); continue; }
        b.ws.send(raw, { binary: true });
      }
    }
  }
}

export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

/** A node refused an RPC: map its message to the HTTP status the API should answer with. */
function nodeError(message: string): HttpError {
  if (/^no (session|account) /.test(message)) return new HttpError(404, message);
  if (/shutting down/.test(message)) return new HttpError(503, message);
  if (/still running|already running|already exists|already runs|has running sessions|cap reached|stopped during the handoff/.test(message)) return new HttpError(409, message);
  return new HttpError(400, message);
}

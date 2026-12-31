// The browsers (/ws) and the terminal relay. Every browser gets the fleet state, then deltas. A viewer attaching to a
// session gets the node's snapshot, then exactly the frames after it (sequence splice, RFC §4.2); a viewer whose
// socket backs up past 8 MiB is resynced instead of buffered forever; one whose snapshot fails is told, and it is asked
// for again while they stay. Browser input marks the owner as typing, and each key's two ways are timed: to its computer, and
// to the page it was typed on (O-19).
import type { WebSocket } from 'ws';
import type { FleetState, HubToBrowser, HubToNode, RpcMethod, RpcParams, RpcResults, SessionInfo, TermSnapshot } from '@fleet/protocol';
import { BrowserToHub, decodeTermFrame, DropLog, typedKeys } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { guardSocket } from './sockets.ts';

/** `buffer`: what comes while its snapshot is on its way; null: none is, and nothing is kept, for the next has it all. */
interface Attachment { live: boolean; lastSeq: number; buffer: Array<{ seq: number; raw: Buffer }> | null }
/** `missed`: by session, a mark of the last keys typed here that did not arrive, until later ones do. `asked`: the ping on its way to this page, sent as a key came. */
interface BrowserConn { ws: WebSocket; attached: Map<string, Attachment>; missed: Map<string, symbol>; asked: { mark: string; at: number; sessionId: string; nodeId: string } | null }

/** How long a typed key took on one of its two ways, there and back: from the hub to the session's computer, which typed it, or from the hub to the page it was typed on. */
export interface KeyWay { sessionId: string; nodeId: string; way: 'toComputer' | 'toPage'; ms: number }
/** A page's ping this old is given up: a browser may answer only the latest it got. */
const PING_OLD_MS = 10_000;

/** How long after the `failed`th snapshot in a row that did not come the next is asked for. */
const againMs = (failed: number): number => Math.min(1000 * 2 ** (failed - 1), 30_000);

/** What the relay needs from the hub. */
export interface RelayHost {
  session(id: string): SessionInfo | undefined;
  state(): FleetState;
  rpc<M extends RpcMethod>(nodeId: string, method: M, params: RpcParams<M>): Promise<RpcResults[M]>;
  toNode(nodeId: string, m: HubToNode): boolean;
  /** Types the owner's keys into this session's terminal; rejects when they did not reach its computer. */
  type(s: SessionInfo, data: string): Promise<unknown>;
  keyTook(k: KeyWay): void;
}

export class TermRelay {
  private readonly browsers = new Set<BrowserConn>();
  private readonly viewers = new Map<string, Set<BrowserConn>>();
  private readonly log = new DropLog((line) => console.error(`[fleet-hub] ${line}`));
  private pings = 0;

  /** What else a browser is told when it connects, after the fleet (a feature adds its own: ADR-017). */
  readonly greetings: Array<() => HubToBrowser> = [];

  constructor(private readonly host: RelayHost, private readonly heartbeatMs: number) {}

  broadcast(m: HubToBrowser): void {
    const s = JSON.stringify(m);
    for (const b of this.browsers) if (b.ws.readyState === 1) b.ws.send(s);
  }

  accept(ws: WebSocket): void {
    guardSocket(ws, 'browser', this.heartbeatMs);
    const b: BrowserConn = { ws, attached: new Map(), missed: new Map(), asked: null };
    this.browsers.add(b);
    this.sendTo(b, { t: 'fleet', ...this.host.state() });
    for (const greet of this.greetings) this.sendTo(b, greet());
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      let raw: unknown;
      try { raw = JSON.parse(data.toString()); } catch { this.log.unread('a page', undefined, null); return; }
      const p = BrowserToHub.safeParse(raw);
      if (!p.success) { this.log.unread('a page', raw, p.error); return; }
      const m = p.data;
      if (m.t === 'ping') { this.sendTo(b, { t: 'pong' }); return; }
      const s = this.host.session(m.sessionId);
      if (m.t === 'attach') void this.attach(b, m.sessionId);
      else if (m.t === 'detach') this.detach(b, m.sessionId);
      else if (m.t === 'input' && s) {
        this.input(b, s, m.data);
      } else if (m.t === 'resize' && s) {
        this.host.rpc(s.nodeId, 'session.resize', { sessionId: s.id, cols: Math.max(20, Math.min(500, m.cols)), rows: Math.max(5, Math.min(200, m.rows)) }).catch(() => undefined);
      }
    });
    ws.on('pong', (said: Buffer) => {
      if (said.toString() !== b.asked?.mark) return; // one to the heartbeat, or to a ping that was given up
      const { sessionId, nodeId, at } = b.asked;
      b.asked = null;
      this.host.keyTook({ sessionId, nodeId, way: 'toPage', ms: performance.now() - at });
    });
    ws.on('close', () => {
      for (const sid of [...b.attached.keys()]) this.detach(b, sid);
      this.browsers.delete(b);
    });
  }

  /** A node's link closed: viewers of its sessions see the error and wait for it to come back. */
  nodeGone(nodeId: string): void {
    for (const [sid, set] of this.viewers) {
      if (this.host.session(sid)?.nodeId !== nodeId) continue;
      for (const b of set) { b.attached.set(sid, { live: false, lastSeq: 0, buffer: null }); this.sendTo(b, { t: 'term.error', sessionId: sid, message: 'node disconnected' }); }
    }
  }

  /** A node sent its inventory: re-attach viewers that were watching these sessions before a reconnect. */
  reattach(sessionIds: string[]): void {
    for (const id of sessionIds) for (const b of this.viewers.get(id) ?? []) void this.startStream(b, id);
  }

  /** A binary terminal frame from a node: to every live viewer of its session, in order, once. */
  frame(raw: Buffer): void {
    const f = decodeTermFrame(raw);
    if (!f) return;
    for (const b of this.viewers.get(f.sessionId) ?? []) {
      const att = b.attached.get(f.sessionId);
      if (!att) continue;
      if (!att.live) { att.buffer?.push({ seq: f.seq, raw }); continue; }
      if (f.seq <= att.lastSeq) continue;
      att.lastSeq = f.seq;
      if (b.ws.readyState === 1) {
        // Slow viewer protection: if the socket is badly backed up, force a resync instead of queueing forever.
        if (b.ws.bufferedAmount > 8 * 1024 * 1024) { void this.startStream(b, f.sessionId); continue; }
        b.ws.send(raw, { binary: true });
      }
    }
  }

  /** Hub shutdown (1001) or hand-over to a new hub (1012): browsers show "reconnecting" and redial. */
  closeAll(code: number, reason: string): void {
    for (const b of this.browsers) { try { b.ws.close(code, reason); } catch { /* gone */ } }
  }

  private sendTo(b: BrowserConn, m: HubToBrowser): void { if (b.ws.readyState === 1) b.ws.send(JSON.stringify(m)); }

  /** Keys that may not have arrived are told, and that keys do again once some that were typed after them did: those before say nothing of it. */
  private input(b: BrowserConn, s: SessionInfo, data: string): void {
    const at = performance.now(), sent = this.host.type(s, data), missed = b.missed.get(s.id);
    if (!typedKeys(data)) { sent.catch(() => undefined); return; } // what xterm sends by itself, the mouse with it: nobody misses it. Shift+F3 and Ctrl+F3 look the same
    this.timed(b, s, at, sent);
    sent.then(
      () => { if (missed && b.missed.get(s.id) === missed) { b.missed.delete(s.id); this.sendTo(b, { t: 'term.typed', sessionId: s.id }); } },
      (e) => { b.missed.set(s.id, Symbol()); this.sendTo(b, { t: 'term.error', sessionId: s.id, message: e.message, keys: true }); },
    );
  }

  /** Tells how long a key took to its computer, and on the way to the page, by a ping sent as it came. One that no computer took on (a refusal) took no time; one that was never answered is the slowest of all. */
  private timed(b: BrowserConn, s: SessionInfo, at: number, sent: Promise<unknown>): void {
    const arrived = () => this.host.keyTook({ sessionId: s.id, nodeId: s.nodeId, way: 'toComputer', ms: performance.now() - at });
    sent.then(arrived, (e: unknown) => { if (e instanceof HttpError && e.status === 504) arrived(); });
    if (b.asked && at - b.asked.at < PING_OLD_MS) return;
    b.asked = { mark: `key ${++this.pings}`, at: performance.now(), sessionId: s.id, nodeId: s.nodeId };
    b.ws.ping(b.asked.mark);
  }

  private async attach(b: BrowserConn, sessionId: string): Promise<void> {
    if (!this.host.session(sessionId)) { this.sendTo(b, { t: 'term.error', sessionId, message: 'no such session' }); return; }
    let set = this.viewers.get(sessionId);
    if (!set) { set = new Set(); this.viewers.set(sessionId, set); }
    set.add(b);
    await this.startStream(b, sessionId);
  }

  /**
   * Subscribe the node, then splice: snapshot(seq=N) + buffered/live frames with seq > N. A snapshot that fails while the node is linked is asked for again: nothing else would,
   * and no output reaches its viewer until it is there. `failed`: how many did so far. A node that is not linked is waited for (`reattach`).
   */
  private async startStream(b: BrowserConn, sessionId: string, failed = 0): Promise<void> {
    const s = this.host.session(sessionId);
    if (!s) return;
    const att: Attachment = { live: false, lastSeq: 0, buffer: [] };
    b.attached.set(sessionId, att);
    if (!this.host.toNode(s.nodeId, { t: 'term.sub', sessionId })) { att.buffer = null; this.sendTo(b, { t: 'term.error', sessionId, message: 'node offline' }); return; }
    try {
      const snap: TermSnapshot = await this.host.rpc(s.nodeId, 'session.snapshot', { sessionId });
      if (b.attached.get(sessionId) !== att) return;
      this.sendTo(b, { t: 'term.snapshot', ...snap });
      att.lastSeq = snap.seq;
      for (const f of att.buffer ?? []) if (f.seq > att.lastSeq) { b.ws.send(f.raw, { binary: true }); att.lastSeq = f.seq; }
      att.buffer = null;
      att.live = true;
    } catch (e) {
      if (b.attached.get(sessionId) !== att) return; // they left, or a newer ask took its place
      att.buffer = null;
      this.sendTo(b, { t: 'term.error', sessionId, message: e instanceof Error ? e.message : String(e) });
      setTimeout(() => { if (b.attached.get(sessionId) === att) void this.startStream(b, sessionId, failed + 1); }, againMs(failed + 1)).unref();
    }
  }

  private detach(b: BrowserConn, sessionId: string): void {
    b.attached.delete(sessionId); b.missed.delete(sessionId);
    const set = this.viewers.get(sessionId);
    if (!set) return;
    set.delete(b);
    if (set.size === 0) {
      this.viewers.delete(sessionId);
      const s = this.host.session(sessionId);
      if (s) this.host.toNode(s.nodeId, { t: 'term.unsub', sessionId });
    }
  }
}

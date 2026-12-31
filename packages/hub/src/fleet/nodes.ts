// The hub's side of the node links (/ws/node): the hello handshake (4400 without one, 4401 if it never comes), one
// link per node id (a newer one replaces the older with 4409, and a replaced link reports nothing more), RPCs (ids unique
// across hub restarts, each with a deadline), and what a node sends up, handed to the hub as it arrives. A node's waiting
// RPCs belong to the node, not to one link: the node answers on whichever link is current, so an answer settles its call
// across a reconnect; they fail with 503 when the node's last link closes, or 504 at their deadline. Handing over to a
// new hub (ADR-006), each link closes with 1012 once its node's RPCs have their answers (a few seconds at most). Right
// after the public port is routed to this hub, an RPC to a node that is still redialling waits for it a few seconds first.
// What the database does not take of a message for a cause outside the hub (a full disk, another program that holds it) ends that link with
// 4500, never the hub; any other failure, its own wrong SQL too, is the hub's own fault and ends it, as one anywhere else does, so that its
// keeper gives a broken release back (ADR-006).
import type { WebSocket } from 'ws';
import type { HubToNode, NodeInfo, RpcMethod, RpcParams, RpcResults } from '@fleet/protocol';
import { HttpError, nodeError } from '../errors.ts';
import { computer, Intake, type FromNode } from './intake.ts';
import { guardSocket } from './sockets.ts';

interface NodeConn {
  ws: WebSocket;
  nodeId: string;
}

type Pending = Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout; taken?: (v: unknown) => void }>;

export type { FromNode };
export type NodeHello = Extract<FromNode, { t: 'hello' }>;

/** A computer as the hub lists it from its hello, online since `at`: what an older one leaves out is no, or none. */
export const nodeInfo = (m: NodeHello, at: string): NodeInfo => ({
  id: m.nodeId, name: m.name, hostname: m.hostname, os: m.os, version: m.version, claudeVersion: m.claudeVersion, roots: m.roots, online: true, connectedAt: at, lastSeen: at,
  release: m.release ?? null, keeper: m.keeper ?? false, worktrees: m.worktrees ?? false, ...(m.worktreesRefusal ? { worktreesRefusal: m.worktreesRefusal } : {}), guardsTrust: m.guardsTrust ?? false,
  dismissesQuestions: m.dismissesQuestions ?? false, pictures: m.pictures ?? false,
});

/** What the links report to the hub. */
export interface NodeLinkEvents {
  /** `again`: its link before this one was still open here, so the computer knew first that it was cut. */
  hello(m: NodeHello, again: boolean): void;
  message(nodeId: string, m: FromNode): void;
  /** A binary frame, and the computer it came from: a picture of a browser is taken only of that computer's own sessions. */
  frame(raw: Buffer, nodeId: string): void;
  closed(nodeId: string): void;
}

/** SQLite's results that come of what is around the hub: busy, locked, read-only, an I/O error, full, cannot be opened. */
const OUTSIDE = new Set([5, 6, 8, 10, 13, 14]);
/** The database said no for such a cause (the low byte of its extended code): it may take the same again later. */
const notTaken = (e: unknown): e is Error => {
  const { code, errcode } = (e ?? {}) as { code?: unknown; errcode?: unknown };
  return e instanceof Error && code === 'ERR_SQLITE_ERROR' && typeof errcode === 'number' && OUTSIDE.has(errcode & 0xff);
};

export class NodeLinks {
  private readonly conns = new Map<string, NodeConn>();
  /** Waiting RPCs per node, kept across a reconnect (ids are unique, so an answer never settles another call). */
  private readonly pending = new Map<string, Pending>();
  /** Seeded from the clock, so ids stay unique across hub restarts too: a node still running a call from the hub before
   *  a restart answers it on the new hub's link, and that answer must match no call of the new hub (below 2^53 for
   *  centuries; the protocol's id is a number). A clock set back before a restart could overlap the old range; accepted:
   *  it also needs an old call still running at that very id. */
  private nextId = Date.now() * 1000;
  /** Until then, an RPC to a node with no link waits for its hello. */
  private graceUntil = 0;
  private readonly helloWaiters = new Map<string, Set<() => void>>();
  private readonly intake = new Intake();
  /** What was logged of each computer whose messages could not be kept, since its last hello that was: said once, though it dials again and again. */
  private readonly failing = new Map<string, Set<string>>();
  /** Bumped by each hand-over and each return to service: a hand-over still draining stops when it changes. */
  private handOvers = 0;
  private pings = 0;

  /** Handing its nodes over to a new hub: a link that says hello now is sent on there (1012). */
  private handingOver = false;

  constructor(private readonly events: NodeLinkEvents, private readonly heartbeatMs: number, private readonly nameOf: (nodeId: string) => string, private readonly release: string | null = null) {}

  accept(ws: WebSocket): void {
    guardSocket(ws, 'node', this.heartbeatMs);
    let conn: NodeConn | null = null;
    /** A message of it could not be kept: it is closing, and its computer says all it has on the next one. */
    let failed = false;
    /** The events that still came on it: a computer sends each once. */
    let lost = 0;
    const kept = (nodeId: string, what: string, keep: () => void): boolean => {
      try { keep(); return true; } catch (e) {
        if (!notTaken(e)) throw e;
        failed = true;
        this.failed(nodeId, what, e, '. Its link is closed (4500); it dials again and says what it has now');
        ws.close(4500, 'the hub could not keep what this computer sent: its log says why');
        return false;
      }
    };
    const helloTimer = setTimeout(() => { if (!conn) ws.close(4401, 'hello timeout'); }, 5000);
    ws.on('message', (data, isBinary) => {
      // A link replaced by a newer one, or one that failed, reports nothing more (a late inventory on it would be out of
      // date); an answer on it still settles its call (ids are unique).
      const current = !!conn && !failed && this.conns.get(conn.nodeId) === conn;
      if (isBinary) { if (current) this.events.frame(data as Buffer, conn!.nodeId); return; }
      const msg = this.intake.take(conn && this.nameOf(conn.nodeId), data.toString());
      if (!msg) return;
      if (!conn) {
        if (msg.t !== 'hello') { ws.close(4400, 'expected hello'); return; }
        clearTimeout(helloTimer);
        // Opened before the hand-over, it says hello after: no link to this hub, which no longer serves.
        if (this.handingOver) { ws.close(1012, 'hub replaced by a new release'); return; }
        const old = this.conns.get(msg.nodeId), again = old?.ws.readyState === 1; // not one the hub was closing itself (4500)
        if (old) old.ws.close(4409, 'replaced by a new connection');
        conn = { ws, nodeId: msg.nodeId };
        this.conns.set(msg.nodeId, conn);
        if (!kept(msg.nodeId, 'its hello could not be kept', () => this.events.hello(msg, again))) return;
        this.failing.delete(msg.nodeId);
        ws.send(JSON.stringify({ t: 'welcome', hubVersion: '0.1.0', release: this.release, digest: true, words: true } satisfies HubToNode));
        for (const wake of this.helloWaiters.get(msg.nodeId) ?? []) wake();
        this.helloWaiters.delete(msg.nodeId);
        return;
      }
      if (msg.t === 'rpc.result') {
        const waiting = this.pending.get(conn.nodeId);
        const p = waiting?.get(msg.id);
        if (!waiting || !p) return;
        waiting.delete(msg.id);
        clearTimeout(p.timer);
        if (!msg.ok) { p.reject(nodeError(msg.error ?? 'rpc failed', msg.ownerError)); return; }
        try { p.taken?.(msg.result); p.resolve(msg.result); } catch (e) { p.reject(e as Error); }
        return;
      }
      const { nodeId } = conn;
      if (failed && msg.t === 'event') lost++;
      if (current) kept(nodeId, msg.t === 'event' ? `its event ${JSON.stringify(msg.event.kind.slice(0, 80))} could not be kept and is lost` : `its ${msg.t} could not be kept`, () => this.events.message(nodeId, msg));
    });
    ws.on('close', () => {
      clearTimeout(helloTimer);
      if (conn && lost) console.error(`[fleet-hub] ${computer(this.nameOf(conn.nodeId))}: ${lost} more ${lost === 1 ? 'event was on its' : 'events were on their'} way behind that, and ${lost === 1 ? 'is' : 'are'} lost with its link`);
      // A replaced link's close says nothing: the node is still there on its newer link, which may answer its calls.
      if (!conn || this.conns.get(conn.nodeId) !== conn) return;
      this.conns.delete(conn.nodeId);
      const waiting = this.pending.get(conn.nodeId);
      this.pending.delete(conn.nodeId);
      for (const p of waiting?.values() ?? []) { clearTimeout(p.timer); p.reject(new HttpError(503, 'node disconnected')); }
      try { this.events.closed(conn.nodeId); } catch (e) {
        if (!notTaken(e)) throw e;
        this.failed(conn.nodeId, 'that it went offline could not be recorded', e);
      }
    });
  }

  /** Logs what the database did not keep of a computer. */
  private failed(nodeId: string, what: string, e: Error, then = ''): void {
    const line = `[fleet-hub] ${computer(this.nameOf(nodeId))}: ${what} (${e.message})${then}`;
    const said = this.failing.get(nodeId) ?? new Set();
    if (said.has(line)) return;
    this.failing.set(nodeId, said.add(line));
    console.error(line);
  }

  /** Sends a message on the node's link; false when the node is offline. */
  send(nodeId: string, m: HubToNode): boolean {
    const conn = this.conns.get(nodeId);
    if (!conn || conn.ws.readyState !== 1) return false;
    conn.ws.send(JSON.stringify(m));
    return true;
  }

  /** For the next `ms`, an RPC to a node that is not linked yet waits for it (it is redialling this hub). */
  expectReconnects(ms: number): void {
    this.handOvers++;
    this.handingOver = false;
    this.graceUntil = Date.now() + ms;
  }

  /**
   * Hand every node over to the hub that replaced this one: each link closes with `code` as soon as no RPC on it waits
   * for an answer, or after `maxMs`, so a call in flight finishes here instead of failing while the node completes it.
   */
  handOver(code: number, reason: string, maxMs: number): void {
    const gen = ++this.handOvers;
    this.handingOver = true;
    const deadline = Date.now() + maxMs;
    const tick = () => {
      if (gen !== this.handOvers) return;
      let waiting = false;
      for (const c of this.conns.values()) {
        if (c.ws.readyState !== 1) continue;
        if ((this.pending.get(c.nodeId)?.size ?? 0) === 0 || Date.now() >= deadline) { try { c.ws.close(code, reason); } catch { /* gone */ } } else waiting = true;
      }
      if (waiting) setTimeout(tick, 50);
    };
    tick();
  }

  /** The ids of the nodes linked right now. */
  linked(): string[] { return [...this.conns.values()].filter((c) => c.ws.readyState === 1).map((c) => c.nodeId); }

  /**
   * The linked nodes that answer a ping within `ms`, and how long each took: a computer that just went to sleep is still linked, but
   * silent. Each ping has a mark of its own, so an answer that was still on its way to one before it (the heartbeat's) is not taken for it.
   */
  async responding(ms: number): Promise<Map<string, number>> {
    const answers = new Map<string, number>(), live = [...this.conns.values()].filter((c) => c.ws.readyState === 1), mark = `answers ${++this.pings}`;
    await Promise.all(live.map((c) => new Promise<void>((resolve) => {
      const at = performance.now(), done = () => { clearTimeout(t); c.ws.off('pong', on); resolve(); };
      const on = (said: Buffer) => { if (said.toString() === mark) { answers.set(c.nodeId, performance.now() - at); done(); } };
      const t = setTimeout(done, ms);
      c.ws.on('pong', on);
      try { c.ws.ping(mark); } catch { done(); }
    })));
    return answers;
  }

  /**
   * `params` are written down as they leave, after the wait for a node that is still redialling: a getter among them says what is so then.
   * `taken` is given the result as it comes off the wire, before the node's next message: a promise is heard only after
   * every message of the same read, and what it held would then replace the newer state.
   */
  async rpc<M extends RpcMethod>(nodeId: string, method: M, params: RpcParams<M>, timeoutMs: number, taken?: (r: RpcResults[M]) => void): Promise<RpcResults[M]> {
    const wait = this.graceUntil - Date.now();
    if (wait > 0 && this.conns.get(nodeId)?.ws.readyState !== 1) await this.helloOf(nodeId, wait);
    const conn = this.conns.get(nodeId);
    if (!conn || conn.ws.readyState !== 1) return Promise.reject(new HttpError(503, `node ${this.nameOf(nodeId)} is offline`, true));
    const id = this.nextId++;
    let waiting = this.pending.get(nodeId);
    if (!waiting) { waiting = new Map(); this.pending.set(nodeId, waiting); }
    const w = waiting;
    return new Promise<RpcResults[M]>((resolve, reject) => {
      const timer = setTimeout(() => { w.delete(id); reject(new HttpError(504, `node rpc ${method} timed out`)); }, timeoutMs);
      w.set(id, { resolve: resolve as (v: unknown) => void, reject, timer, taken: taken as ((v: unknown) => void) | undefined });
      conn.ws.send(JSON.stringify({ t: 'rpc', id, method, params }));
    });
  }

  /** Resolves when `nodeId` says hello, or after `ms`. */
  private helloOf(nodeId: string, ms: number): Promise<void> {
    return new Promise((resolve) => {
      const set = this.helloWaiters.get(nodeId) ?? new Set();
      this.helloWaiters.set(nodeId, set);
      const wake = () => { clearTimeout(t); set.delete(wake); resolve(); };
      const t = setTimeout(wake, ms);
      set.add(wake);
    });
  }

  /** Hub shutdown (1001) or hand-over to a new hub (1012): tell every node, so it redials at once. */
  closeAll(code: number, reason: string): void {
    for (const c of this.conns.values()) { try { c.ws.close(code, reason); } catch { /* gone */ } }
  }
}

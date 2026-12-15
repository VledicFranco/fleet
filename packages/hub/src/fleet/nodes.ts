// The hub's side of the node links (/ws/node): the hello handshake (4400 without one, 4401 if it never comes), one
// link per node id (a newer one replaces the older with 4409, and a replaced link reports nothing more), RPCs (ids unique
// across hub restarts, each with a deadline), and what a node sends up, handed to the hub as it arrives. A node's waiting RPCs
// belong to the node, not to one link: the node answers on whichever link is current, so an answer settles its call
// across a reconnect; they fail with 503 when the node's last link closes, or 504 at their deadline.
import type { WebSocket } from 'ws';
import type { HubToNode, NodeToHub as NodeToHubMsg, RpcMethod, RpcParams, RpcResults } from '@fleet/protocol';
import { NodeToHub } from '@fleet/protocol';
import { HttpError, nodeError } from '../errors.ts';
import { guardSocket } from './sockets.ts';

interface NodeConn {
  ws: WebSocket;
  nodeId: string;
}

type Pending = Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>;

export type NodeHello = Extract<NodeToHubMsg, { t: 'hello' }>;

/** What the links report to the hub. */
export interface NodeLinkEvents {
  hello(m: NodeHello): void;
  message(nodeId: string, m: NodeToHubMsg): void;
  frame(raw: Buffer): void;
  closed(nodeId: string): void;
}

export class NodeLinks {
  private readonly conns = new Map<string, NodeConn>();
  /** Waiting RPCs per node, kept across a reconnect (ids are unique, so an answer never settles another call). */
  private readonly pending = new Map<string, Pending>();
  /** Seeded from the clock, so ids stay unique across hub restarts too: a node still running a call from the hub before
   *  a restart answers it on the new hub's link, and that answer must match no call of the new hub (below 2^53 for
   *  centuries; the protocol's id is a number). A clock set back before a restart could overlap the old range; accepted:
   *  it also needs an old call still running at that very id. */
  private nextId = Date.now() * 1000;

  constructor(private readonly events: NodeLinkEvents, private readonly heartbeatMs: number, private readonly nameOf: (nodeId: string) => string) {}

  accept(ws: WebSocket): void {
    guardSocket(ws, 'node', this.heartbeatMs);
    let conn: NodeConn | null = null;
    const helloTimer = setTimeout(() => { if (!conn) ws.close(4401, 'hello timeout'); }, 5000);
    ws.on('message', (data, isBinary) => {
      // A link replaced by a newer one reports nothing more (a late inventory on it would be out of date); an answer on
      // it still settles its call (ids are unique).
      const current = !!conn && this.conns.get(conn.nodeId) === conn;
      if (isBinary) { if (current) this.events.frame(data as Buffer); return; }
      let msg: NodeToHubMsg;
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
        conn = { ws, nodeId: msg.nodeId };
        this.conns.set(msg.nodeId, conn);
        this.events.hello(msg);
        ws.send(JSON.stringify({ t: 'welcome', hubVersion: '0.1.0' }));
        return;
      }
      if (msg.t === 'rpc.result') {
        const waiting = this.pending.get(conn.nodeId);
        const p = waiting?.get(msg.id);
        if (!waiting || !p) return;
        waiting.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.ok) p.resolve(msg.result); else p.reject(nodeError(msg.error ?? 'rpc failed'));
        return;
      }
      if (current) this.events.message(conn.nodeId, msg);
    });
    ws.on('close', () => {
      clearTimeout(helloTimer);
      // A replaced link's close says nothing: the node is still there on its newer link, which may answer its calls.
      if (!conn || this.conns.get(conn.nodeId) !== conn) return;
      this.conns.delete(conn.nodeId);
      const waiting = this.pending.get(conn.nodeId);
      this.pending.delete(conn.nodeId);
      for (const p of waiting?.values() ?? []) { clearTimeout(p.timer); p.reject(new HttpError(503, 'node disconnected')); }
      this.events.closed(conn.nodeId);
    });
  }

  /** Sends a message on the node's link; false when the node is offline. */
  send(nodeId: string, m: HubToNode): boolean {
    const conn = this.conns.get(nodeId);
    if (!conn || conn.ws.readyState !== 1) return false;
    conn.ws.send(JSON.stringify(m));
    return true;
  }

  rpc<M extends RpcMethod>(nodeId: string, method: M, params: RpcParams<M>, timeoutMs: number): Promise<RpcResults[M]> {
    const conn = this.conns.get(nodeId);
    if (!conn || conn.ws.readyState !== 1) return Promise.reject(new HttpError(503, `node ${this.nameOf(nodeId)} is offline`, true));
    const id = this.nextId++;
    let waiting = this.pending.get(nodeId);
    if (!waiting) { waiting = new Map(); this.pending.set(nodeId, waiting); }
    const w = waiting;
    return new Promise<RpcResults[M]>((resolve, reject) => {
      const timer = setTimeout(() => { w.delete(id); reject(new HttpError(504, `node rpc ${method} timed out`)); }, timeoutMs);
      w.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      conn.ws.send(JSON.stringify({ t: 'rpc', id, method, params }));
    });
  }

  /** Hub shutdown: tell every node, so it redials at once. */
  closeAll(): void {
    for (const c of this.conns.values()) { try { c.ws.close(1001, 'hub shutting down'); } catch { /* gone */ } }
  }
}

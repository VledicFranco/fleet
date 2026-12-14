// The hub's side of the node links (/ws/node): the hello handshake (4400 without one, 4401 if it never comes), one
// link per node id (a newer one replaces the older with 4409; a replaced link reports nothing more, but answers on it
// still settle its calls until it closes), RPCs with ids and deadlines, and what a node sends up, handed to the hub as it
// arrives. A link that closes fails its pending RPCs with 503.
import type { WebSocket } from 'ws';
import type { HubToNode, NodeToHub as NodeToHubMsg, RpcMethod, RpcParams, RpcResults } from '@fleet/protocol';
import { NodeToHub } from '@fleet/protocol';
import { HttpError, nodeError } from '../errors.ts';
import { guardSocket } from './sockets.ts';

interface NodeConn {
  ws: WebSocket;
  nodeId: string;
  pending: Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>;
  nextId: number;
}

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

  constructor(private readonly events: NodeLinkEvents, private readonly heartbeatMs: number, private readonly nameOf: (nodeId: string) => string) {}

  accept(ws: WebSocket): void {
    guardSocket(ws, 'node', this.heartbeatMs);
    let conn: NodeConn | null = null;
    const helloTimer = setTimeout(() => { if (!conn) ws.close(4401, 'hello timeout'); }, 5000);
    ws.on('message', (data, isBinary) => {
      // A link replaced by a newer one reports nothing more (a late inventory on it would be out of date); only the
      // answers to calls made on it still settle them.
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
        // Answers already on their way on the old link still settle its calls until it closes.
        if (old) old.ws.close(4409, 'replaced by a new connection');
        conn = { ws, nodeId: msg.nodeId, pending: new Map(), nextId: 1 };
        this.conns.set(msg.nodeId, conn);
        this.events.hello(msg);
        ws.send(JSON.stringify({ t: 'welcome', hubVersion: '0.1.0' }));
        return;
      }
      if (msg.t === 'rpc.result') {
        const p = conn.pending.get(msg.id);
        if (!p) return;
        conn.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.ok) p.resolve(msg.result); else p.reject(nodeError(msg.error ?? 'rpc failed'));
        return;
      }
      if (current) this.events.message(conn.nodeId, msg);
    });
    ws.on('close', () => {
      clearTimeout(helloTimer);
      if (!conn) return;
      // Its calls still waiting fail at once, also on a link a newer one replaced (whose close says nothing else).
      for (const p of conn.pending.values()) { clearTimeout(p.timer); p.reject(new HttpError(503, 'node disconnected')); }
      conn.pending.clear();
      if (this.conns.get(conn.nodeId) !== conn) return;
      this.conns.delete(conn.nodeId);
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
    if (!conn || conn.ws.readyState !== 1) return Promise.reject(new HttpError(503, `node ${this.nameOf(nodeId)} is offline`));
    const id = conn.nextId++;
    return new Promise<RpcResults[M]>((resolve, reject) => {
      const timer = setTimeout(() => { conn.pending.delete(id); reject(new HttpError(504, `node rpc ${method} timed out`)); }, timeoutMs);
      conn.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      conn.ws.send(JSON.stringify({ t: 'rpc', id, method, params }));
    });
  }

  /** Hub shutdown: tell every node, so it redials at once. */
  closeAll(): void {
    for (const c of this.conns.values()) { try { c.ws.close(1001, 'hub shutting down'); } catch { /* gone */ } }
  }
}

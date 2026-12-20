// The hub's end of the keeper channel (ADR-006), when fleet-keeper runs it. Connections the keeper accepted on the
// public port are served here. `standby` hands every peer over to the hub that replaced this one: sockets close with
// 1012, every response closes its connection, idle keep-alive connections are closed and long polls end. `active`
// takes them back. `health?` answers with the nodes linked here that answer a ping, and those restarting into a
// release of their own. Release requests go up to the keeper, and the steps it
// reports come back as events. If the keeper goes away, this hub stops (main.ts).
import type http from 'node:http';
import type net from 'node:net';
import { FromKeeper, RELEASE_ANSWER_MS, type ToKeeper } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub, KeeperPort } from '../fleet/index.ts';

/** The process side of the channel: Node's own `process` when a keeper started this hub with an IPC channel. */
export interface KeeperProcess {
  send?(m: unknown): boolean;
  on(event: 'message', fn: (m: unknown, handle?: unknown) => void): unknown;
}

/** How long a release request may take to be answered, so a request is never audited as refused while it goes ahead. */
const ANSWER_MS = RELEASE_ANSWER_MS;
/** A node counts as linked for the canary if it answers a ping this fast (the keeper waits 5 s for the whole answer). */
const PING_MS = 2000;

/** Told when this hub takes the public port, and when another hub does. */
export interface PortWatcher { serve(): void; standby(): void }

export function attachKeeper(hub: Hub, server: http.Server, proc: KeeperProcess, watcher?: PortWatcher): { ready(port: number): void } {
  let standby = false;
  let sweeper: NodeJS.Timeout | null = null;
  let nextId = 1;
  const pending = new Map<number, { resolve: (v: { release: string; current: boolean }) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  const send = (m: ToKeeper) => { try { proc.send?.(m); } catch { /* the keeper is gone: its 'disconnect' stops this hub */ } };

  // In standby a hub finishes what is in flight and nothing more: each response closes its connection, so the client's
  // next request reaches the active hub.
  server.prependListener('request', (_req: http.IncomingMessage, res: http.ServerResponse) => { if (standby) res.setHeader('connection', 'close'); });

  const port: KeeperPort = {
    release: (ref, actor) => new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => { pending.delete(id); reject(new HttpError(504, 'the keeper did not answer the release request')); }, ANSWER_MS);
      pending.set(id, { resolve, reject, timer });
      send({ t: 'release', id, ref, actor });
    }),
  };
  hub.releases.keeper = port;

  proc.on('message', (raw, handle) => {
    const p = FromKeeper.safeParse(raw);
    if (!p.success) return;
    const m = p.data;
    switch (m.t) {
      case 'conn': {
        // On standby too: the keeper routes one here only while the hub that replaced this one is gone (its rollback is
        // under way). Served as any late peer: the response closes its connection, a WebSocket upgrade gets 1012.
        const socket = handle as net.Socket | undefined;
        if (socket) server.emit('connection', socket);
        break;
      }
      case 'active':
        standby = false;
        if (sweeper) { clearInterval(sweeper); sweeper = null; }
        hub.activate();
        watcher?.serve();
        break;
      case 'standby':
        standby = true;
        watcher?.standby(); // before its peers are handed over: the new hub's pollers are starting
        hub.standby();
        server.closeIdleConnections();
        if (!sweeper) sweeper = setInterval(() => server.closeIdleConnections(), 500);
        break;
      case 'health?':
        void hub.respondingNodes(PING_MS).then((nodes) => send({ t: 'health', id: m.id, ok: true, detail: '', nodes, restarting: hub.releases.restarting() }));
        break;
      case 'release.answer': {
        const w = pending.get(m.id);
        if (!w) break;
        pending.delete(m.id);
        clearTimeout(w.timer);
        if (m.ok && m.release) w.resolve({ release: m.release, current: Boolean(m.current) });
        else w.reject(new HttpError(m.status ?? 400, m.error ?? 'the keeper refused the release'));
        break;
      }
      case 'release.event':
        hub.releases.keeperEvent(m.kind, m.data);
        break;
      case 'committed':
        hub.releases.committed(m.release, m.previous, m.changes);
        break;
      default:
        break;
    }
  });

  return { ready: (p) => send({ t: 'ready', port: p }) };
}

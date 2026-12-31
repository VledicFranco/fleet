// The hub's end of the keeper channel (ADR-006), when fleet-keeper runs it. Connections the keeper accepted on the
// public port are served here. `standby` hands every peer over to the hub that replaced this one: sockets close with
// 1012, every response closes its connection and long polls end; a silent connection is left to its keep-alive timeout,
// and an API request that still comes on one is sent on with a 307 (not a secret's read, nor a webhook: ANSWERED_HERE).
// `active` takes them back. `health?` answers with the nodes linked here that answer a ping, and those restarting into a
// release of their own. Release requests go up to the keeper, and the steps it reports come back as events. If the keeper
// goes away, this hub stops (main.ts).
import type http from 'node:http';
import type net from 'node:net';
import { DropLog, FromKeeper, RELEASE_ANSWER_MS, type ToKeeper } from '@fleet/protocol';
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
/**
 * Never sent on, as their callers follow no redirect. A session reads its secret here with curl, which would take the 307
 * for an empty secret: this hub's own answer, the value or a 503, it can tell apart. A webhook's sender follows no 307 on
 * a POST: this hub answers it 503 and keeps nothing; a sender that retries (Standard Webhooks, Stripe) reaches the hub that
 * has the port, and one that does not, such as GitHub, loses it as it would to a 307 (ADR-020 §7).
 */
const ANSWERED_HERE = ['/api/vault/session', '/api/webhooks/'];

/** Told when this hub takes the public port, and when another hub does. */
export interface PortWatcher { serve(): void; standby(): void }

export function attachKeeper(hub: Hub, server: http.Server, proc: KeeperProcess, watcher?: PortWatcher): { ready(port: number): void } {
  let standby = false;
  let nextId = 1;
  const pending = new Map<number, { resolve: (v: { release: string; current: boolean }) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  const send = (m: ToKeeper) => { try { proc.send?.(m); } catch { /* the keeper is gone: its 'disconnect' stops this hub */ } };

  /** Responses not finished yet: those open at a standby must still say that their connection closes. */
  const open = new Set<http.ServerResponse>();
  /** Connections routed to this hub since it stands by: its own to answer. It has the port again, they are as any other. */
  let routedHere = new WeakSet<net.Socket>();

  /** Whether `req` is the active hub's to answer, not this one's, when this one stands by. */
  const isForActive = (req: http.IncomingMessage) => {
    const url = req.url ?? '';
    return !routedHere.has(req.socket) && url.startsWith('/api/') && !ANSWERED_HERE.some((p) => url.startsWith(p));
  };
  /** Has the caller ask the same again, of the active hub. The API leaves the request alone from here. */
  const sendOn = (req: http.IncomingMessage, res: http.ServerResponse) => {
    const url = req.url ?? '';
    // Relative, as a proxy may serve this hub under a path of its own.
    const location = `./${url.slice(url.split('?', 1)[0].lastIndexOf('/') + 1)}`;
    res.writeHead(307, { location, 'cache-control': 'no-store', 'content-length': 0 });
    // Sent once the request is read whole: closed before, the connection would be reset under a caller still sending.
    req.on('end', () => res.end()).resume();
  };

  // In standby each response closes its connection, so the client's next request reaches the active hub. A silent
  // connection is never cut here: to Node one is idle also while a request is on its way to it, or the end of a response
  // is still being sent, and closeIdleConnections() destroys both. Node itself closes it a second after the keep-alive
  // time it told the client (5 s), and one that never sent a whole request at its headers timeout (a minute).
  // What still comes on one is the active hub's to answer: this hub has handed its nodes over, so it would call them
  // offline and hold a wait that no node can end. A 307 has the caller (a fetch, in the page and the MCP tools) ask the
  // same again, on a new connection. So has one whose body was still coming at the switch: nothing was done for it yet.
  // Not the page's own files: a service worker may not be given a redirected one.
  server.prependListener('request', (req: http.IncomingMessage, res: http.ServerResponse) => {
    open.add(res);
    res.on('close', () => open.delete(res));
    if (!standby) return;
    res.setHeader('connection', 'close');
    if (isForActive(req)) sendOn(req, res);
  });

  const port: KeeperPort = {
    release: (ref, actor) => new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => { pending.delete(id); reject(new HttpError(504, 'the keeper did not answer the release request')); }, ANSWER_MS);
      pending.set(id, { resolve, reject, timer });
      send({ t: 'release', id, ref, actor });
    }),
  };
  hub.releases.keeper = port;
  const log = new DropLog((line) => console.error(`[fleet-hub] ${line}`));

  proc.on('message', (raw, handle) => {
    const p = FromKeeper.safeParse(raw);
    if (!p.success) { log.unread('fleet-keeper', raw, p.error); return; }
    const m = p.data;
    switch (m.t) {
      case 'conn': {
        // On standby too: the keeper routes one here only while the hub that replaced this one is gone (its rollback is
        // under way). Served as any late peer: the response closes its connection, a WebSocket upgrade gets 1012.
        const socket = handle as net.Socket | undefined;
        if (!socket) break;
        if (standby) routedHere.add(socket);
        server.emit('connection', socket);
        break;
      }
      case 'active':
        standby = false;
        routedHere = new WeakSet();
        hub.activate();
        watcher?.serve();
        break;
      case 'standby':
        standby = true;
        // First what is still coming: sent on, no ability that now stands by is asked for it.
        for (const res of open) {
          if (res.headersSent) continue;
          res.setHeader('connection', 'close');
          // Flowing and not complete: the API waits for its body and has done nothing for it yet (it reads the body first).
          if (res.req.readableFlowing && !res.req.complete && isForActive(res.req)) sendOn(res.req, res);
        }
        watcher?.standby(); // before its peers are handed over: the new hub's pollers are starting
        hub.standby();
        break;
      case 'health?':
        void hub.respondingNodes(PING_MS).then((nodes) => send({ t: 'health', id: m.id, ok: true, detail: '', nodes: [...nodes.keys()], restarting: hub.releases.restarting() }));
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
        hub.releases.committed(m.release, m.previous, m.changes, m.id);
        break;
      case 'release.again':
        hub.releases.again(m.ended, m.at);
        break;
      default:
        break;
    }
  });

  return { ready: (p) => send({ t: 'ready', port: p }) };
}

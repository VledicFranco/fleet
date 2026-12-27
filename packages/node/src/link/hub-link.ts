// Outbound WebSocket to the hub (nodes dial out: NAT-friendly, no inbound ports). Reconnects with backoff, or at once
// when the hub hands its links to a new release (1012, ADR-006). A ping/pong heartbeat notices a link that died
// silently (sleep, network change, a hub that hangs) and redials.
import WebSocket from 'ws';
import type { HubToNode, NodeToHub } from '@fleet/protocol';
import { DropLog, HubToNode as HubToNodeSchema } from '@fleet/protocol';

export interface HubLinkHandlers {
  /** The link is up: this node says hello. */
  onOpen(): void;
  /** The hub took this node in: it hears all that goes from here on. */
  onWelcome(): void;
  onMessage(m: HubToNode): void;
  onClose(): void;
}

const MAX_BACKOFF = 10_000;
/** 1012 (service restart): another hub took the port and is waiting for this node now. */
const HANDED_OVER = 1012;
/** The hub could not write what this node sent (a full disk, a database another program holds for a while), and how long to leave it: each try can hold the whole hub up. */
const NOT_KEPT = 4500;
const NOT_KEPT_MS = 5_000;

/**
 * When to redial after a close with `code`, and the backoff after that: at once (50 ms) when handed over to a new hub,
 * without growing the backoff; the longest wait after 4409 (another daemon has this node id); 5 s after a hub that could
 * not keep what this node sent; else the backoff, doubled.
 */
export function redial(code: number, backoff: number): { delay: number; backoff: number } {
  if (code === HANDED_OVER) return { delay: 50, backoff };
  const delay = code === 4409 ? MAX_BACKOFF : code === NOT_KEPT ? NOT_KEPT_MS : backoff;
  return { delay, backoff: Math.min(delay * 2, MAX_BACKOFF) };
}

export class HubLink {
  private ws: WebSocket | null = null;
  private closed = false;
  private backoff = 500;
  private timer: NodeJS.Timeout | null = null;
  private readonly log = new DropLog((line) => console.error(`[fleet-node] ${line}`));
  connected = false;
  /** The hub on this link took this node in. One that could not (a database that takes no write) closes it on the hello, and keeps nothing. */
  welcomed = false;

  constructor(private readonly url: string, private readonly token: string, private readonly h: HubLinkHandlers, private readonly heartbeatMs = 15_000) {}

  connect(): void {
    if (this.closed) return;
    const ws = new WebSocket(this.url, { headers: { authorization: `Bearer ${this.token}` }, handshakeTimeout: 10_000 });
    this.ws = ws;
    let heartbeat: NodeJS.Timeout | null = null;
    ws.on('open', () => {
      this.connected = true;
      this.welcomed = false;
      this.backoff = 500;
      heartbeat = this.keepAlive(ws);
      this.h.onOpen();
    });
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      // A hub says nothing before it took this node in, so the first thing it says tells of it, whether this version can read it or not.
      if (!this.welcomed) { this.welcomed = true; this.h.onWelcome(); }
      let raw: unknown;
      try { raw = JSON.parse(data.toString()); } catch { this.log.unread('the hub', undefined, null); return; }
      const parsed = HubToNodeSchema.safeParse(raw);
      if (parsed.success) this.h.onMessage(parsed.data); else this.log.unread('the hub', raw, parsed.error);
    });
    ws.on('unexpected-response', (_req, res) => {
      console.error(`[fleet-node] hub refused connection: HTTP ${res.statusCode}${res.statusCode === 401 ? ' (check FLEET_NODE_TOKEN)' : ''}`);
      res.resume();
      ws.terminate();
    });
    ws.on('error', () => { /* close follows */ });
    ws.on('close', (code, reason) => {
      if (heartbeat) clearInterval(heartbeat);
      const was = this.connected;
      this.connected = false;
      if (this.ws === ws) this.ws = null;
      if (code >= 4000) console.error(`[fleet-node] hub closed the link: ${reason.toString() || 'no reason'} (${code})`);
      // 4409: the hub took a newer connection with this node id. If this process is still alive, another daemon
      // runs with a copy of this data dir; redialling at once would make the two knock each other off forever.
      if (was) this.h.onClose();
      if (!this.closed) {
        const next = redial(code, this.backoff);
        this.timer = setTimeout(() => this.connect(), next.delay);
        this.backoff = next.backoff;
      }
    });
  }

  /** Ping every heartbeatMs; anything from the hub (pong, ping, message) proves it is alive. Two silent intervals: drop the link. */
  private keepAlive(ws: WebSocket): NodeJS.Timeout {
    let lastHeard = Date.now();
    const heard = () => { lastHeard = Date.now(); };
    ws.on('pong', heard);
    ws.on('ping', heard);
    ws.on('message', heard);
    return setInterval(() => {
      if (Date.now() - lastHeard > 2 * this.heartbeatMs) {
        console.error('[fleet-node] hub link went silent; reconnecting');
        ws.terminate();
        return;
      }
      try { ws.ping(); } catch { /* closing */ }
    }, this.heartbeatMs);
  }

  send(m: NodeToHub): void {
    if (this.ws && this.connected) this.ws.send(JSON.stringify(m));
  }

  sendBinary(buf: Uint8Array): void {
    if (this.ws && this.connected) this.ws.send(buf, { binary: true });
  }

  /** How many bytes wait to leave on this link: a picture that would only wait behind them is not sent (browser/). */
  buffered(): number { return this.ws?.bufferedAmount ?? 0; }

  close(): void {
    this.closed = true;
    this.connected = false; // what happens from now on waits for the next start (the outbox), not for a closing socket
    if (this.timer) clearTimeout(this.timer);
    this.ws?.close(1001, 'node shutting down');
  }
}

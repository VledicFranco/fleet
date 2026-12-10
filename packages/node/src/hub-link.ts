// Outbound WebSocket to the hub (nodes dial out: NAT-friendly, no inbound ports). Reconnects with backoff.
import WebSocket from 'ws';
import type { HubToNode, NodeToHub } from '@fleet/protocol';
import { HubToNode as HubToNodeSchema } from '@fleet/protocol';

export interface HubLinkHandlers {
  onOpen(): void;
  onMessage(m: HubToNode): void;
  onClose(): void;
}

export class HubLink {
  private ws: WebSocket | null = null;
  private closed = false;
  private backoff = 500;
  private timer: NodeJS.Timeout | null = null;
  connected = false;

  constructor(private readonly url: string, private readonly token: string, private readonly h: HubLinkHandlers) {}

  connect(): void {
    if (this.closed) return;
    const ws = new WebSocket(this.url, { headers: { authorization: `Bearer ${this.token}` } });
    this.ws = ws;
    ws.on('open', () => { this.connected = true; this.backoff = 500; this.h.onOpen(); });
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      try {
        const parsed = HubToNodeSchema.safeParse(JSON.parse(data.toString()));
        if (parsed.success) this.h.onMessage(parsed.data);
      } catch { /* ignore */ }
    });
    ws.on('unexpected-response', (_req, res) => { console.error(`[fleet-node] hub refused connection: HTTP ${res.statusCode}`); });
    ws.on('error', () => { /* close follows */ });
    ws.on('close', () => {
      const was = this.connected;
      this.connected = false;
      this.ws = null;
      if (was) this.h.onClose();
      if (!this.closed) {
        this.timer = setTimeout(() => this.connect(), this.backoff);
        this.backoff = Math.min(this.backoff * 2, 10_000);
      }
    });
  }

  send(m: NodeToHub): void {
    if (this.ws && this.connected) this.ws.send(JSON.stringify(m));
  }

  sendBinary(buf: Uint8Array): void {
    if (this.ws && this.connected) this.ws.send(buf, { binary: true });
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.ws?.close();
  }
}

// Single browser WebSocket to the hub (/ws): keeps the FleetState store and routes terminal output
// to attached viewers. Reconnects with backoff (at once when a hub hands over to a new release, 1012) and re-attaches
// viewers on reconnect.
import type { BrowserToHub, FleetState, HubToBrowser, TermSnapshot } from '@fleet/protocol';
import { decodeTermFrame } from '@fleet/protocol/browser';

export interface TermHandler {
  onSnapshot(s: TermSnapshot): void;
  onData(seq: number, data: string): void;
  onError(message: string): void;
}

export interface StoreState extends FleetState {
  connected: boolean;
  /** True once the first `fleet` snapshot arrived (lets views distinguish "loading" from "not found"). */
  loaded: boolean;
}

const EMPTY: StoreState = { nodes: [], accounts: [], sessions: [], events: [], suggestions: [], connected: false, loaded: false };
const MAX_EVENTS = 500;

/** When to reconnect after a close with `code`, and the backoff after that: 100 ms when a new release of the hub took
 * over (1012), without growing the backoff; else the backoff, doubled up to 10 s. */
export function reconnectDelay(code: number, backoff: number): { delay: number; backoff: number } {
  if (code === 1012) return { delay: 100, backoff };
  return { delay: backoff, backoff: Math.min(backoff * 2, 10_000) };
}

function upsert<T>(list: T[], item: T, key: (x: T) => string): T[] {
  const k = key(item);
  const i = list.findIndex((x) => key(x) === k);
  if (i < 0) return [...list, item];
  const next = list.slice();
  next[i] = item;
  return next;
}

class WsManager {
  private state: StoreState = EMPTY;
  private listeners = new Set<() => void>();
  private ws: WebSocket | null = null;
  private backoff = 1000;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = true;
  private attached = new Map<string, TermHandler>();
  private lostAuth: (() => void) | null = null;

  getState = (): StoreState => this.state;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  /** Called when the socket keeps failing and /api/me answers 401: the page asks the hub for a new cookie. */
  onLostAuth(fn: (() => void) | null): void {
    this.lostAuth = fn;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.backoff = 1000;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) ws.close();
    this.set(EMPTY);
  }

  send(msg: BrowserToHub): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
      return true;
    }
    return false;
  }

  attach(sessionId: string, handler: TermHandler): void {
    this.attached.set(sessionId, handler);
    this.send({ t: 'attach', sessionId });
  }

  detach(sessionId: string, handler?: TermHandler): void {
    if (handler && this.attached.get(sessionId) !== handler) return;
    this.attached.delete(sessionId);
    this.send({ t: 'detach', sessionId });
  }

  private set(next: StoreState): void {
    this.state = next;
    for (const fn of this.listeners) fn();
  }

  private patch(p: Partial<StoreState>): void {
    this.set({ ...this.state, ...p });
  }

  private connect(): void {
    if (this.stopped) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      this.backoff = 1000;
      this.patch({ connected: true });
      for (const id of this.attached.keys()) this.send({ t: 'attach', sessionId: id });
    };
    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') {
        const f = decodeTermFrame(ev.data as ArrayBuffer);
        if (f) this.attached.get(f.sessionId)?.onData(f.seq, f.data);
        return;
      }
      let msg: HubToBrowser;
      try { msg = JSON.parse(ev.data) as HubToBrowser; } catch { return; }
      this.apply(msg);
    };
    ws.onclose = (ev) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.patch({ connected: false });
      if (this.stopped) return;
      // A rejected upgrade (expired cookie) looks like a plain close: check auth before retrying.
      fetch('/api/me', { credentials: 'same-origin' })
        .then((r) => { if (r.status === 401) this.lostAuth?.(); })
        .catch(() => undefined);
      // 1012: the hub was replaced by a new release, which is already waiting on the same address.
      const next = reconnectDelay(ev.code, this.backoff);
      this.timer = setTimeout(() => this.connect(), next.delay);
      this.backoff = next.backoff;
    };
  }

  private apply(msg: HubToBrowser): void {
    const s = this.state;
    switch (msg.t) {
      case 'fleet':
        this.set({
          nodes: msg.nodes,
          accounts: msg.accounts,
          sessions: msg.sessions,
          events: msg.events.slice(-MAX_EVENTS),
          suggestions: msg.suggestions.filter((x) => x.status === 'pending' || x.status === 'sending'),
          hub: msg.hub,
          connected: true,
          loaded: true,
        });
        break;
      case 'node':
        this.patch({ nodes: upsert(s.nodes, msg.node, (n) => n.id) });
        break;
      case 'account':
        this.patch({ accounts: upsert(s.accounts, msg.account, (a) => a.id) });
        break;
      case 'account.removed':
        this.patch({ accounts: s.accounts.filter((a) => a.id !== msg.accountId) });
        break;
      case 'session':
        this.patch({ sessions: upsert(s.sessions, msg.session, (x) => x.id) });
        break;
      case 'session.removed':
        this.patch({ sessions: s.sessions.filter((x) => x.id !== msg.sessionId) });
        break;
      case 'event': {
        const events = s.events.length >= MAX_EVENTS ? s.events.slice(-(MAX_EVENTS - 1)) : s.events.slice();
        events.push(msg.event);
        this.patch({ events });
        break;
      }
      case 'suggestion': {
        const rest = s.suggestions.filter((x) => x.id !== msg.suggestion.id);
        const open = msg.suggestion.status === 'pending' || msg.suggestion.status === 'sending';
        this.patch({ suggestions: open ? [...rest, msg.suggestion] : rest });
        break;
      }
      case 'hub':
        this.patch({ hub: msg.hub });
        break;
      case 'term.snapshot':
        this.attached.get(msg.sessionId)?.onSnapshot(msg);
        break;
      case 'term.error':
        this.attached.get(msg.sessionId)?.onError(msg.message);
        break;
      case 'error':
        console.warn('[fleet] hub error:', msg.message);
        break;
    }
  }
}

export const wsManager = new WsManager();

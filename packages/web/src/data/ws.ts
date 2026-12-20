// Single browser WebSocket to the hub (/ws): keeps the FleetState store with the plugins' cards, and routes terminal
// output to attached viewers. Reconnects with backoff (at once when a hub hands over to a new release, 1012) and
// re-attaches viewers on reconnect. A socket can die without a word (a phone that changed network, a computer that slept):
// a quiet one is checked, so old state never passes for live.
import type { BrowserToHub, FleetState, HubToBrowser, PluginState, TermSnapshot } from '@fleet/protocol';
import { decodeTermFrame } from '@fleet/protocol/browser';
import { withPlugin } from './plugins.ts';

export interface TermHandler {
  onSnapshot(s: TermSnapshot): void;
  onData(seq: number, data: string): void;
  onError(message: string): void;
}

export interface StoreState extends FleetState {
  connected: boolean;
  /** True once the first `fleet` snapshot arrived (lets views distinguish "loading" from "not found"). */
  loaded: boolean;
  /** The plugins with their connections and cards, in the hub's order. */
  plugins: PluginState[];
  /** While the hub is out of reach: when it last said something, so when what the page shows was true. */
  asOf: string | null;
}

const EMPTY: StoreState = { nodes: [], accounts: [], sessions: [], events: [], suggestions: [], plugins: [], connected: false, loaded: false, asOf: null };
const MAX_EVENTS = 500;
/** A socket silent for this long is asked for a word, which has CHECK_MS to come. */
const QUIET_MS = 15_000;
const CHECK_MS = 5000;
/** A hub that answers again but says nothing of plugins within this has none: an older release, or plugins switched off. */
const PLUGINS_MS = 3000;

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

/** When the owner may be looking at the page again. */
const BACK: ReadonlyArray<[() => EventTarget, string]> = [[() => document, 'visibilitychange'], [() => window, 'online'], [() => window, 'pageshow']];

class WsManager {
  private state: StoreState = EMPTY;
  private listeners = new Set<() => void>();
  private ws: WebSocket | null = null;
  private backoff = 1000;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = true;
  private attached = new Map<string, TermHandler>();
  private lostAuth: (() => void) | null = null;
  private heard = 0;
  /** The question on its way, until anything at all comes back over the socket. */
  private asking: ReturnType<typeof setTimeout> | null = null;
  /** What this socket ever said: every hub greets, and one that says other things but no `pong` is an older release. */
  private spoke: 'nothing' | 'words' | 'pong' = 'nothing';
  private pulse: ReturnType<typeof setInterval> | null = null;
  private unconfirmed: ReturnType<typeof setTimeout> | null = null;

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
    this.pulse = setInterval(() => { if (!document.hidden) this.check(QUIET_MS); }, CHECK_MS);
    for (const [on, what] of BACK) on().addEventListener(what, this.back);
    window.addEventListener('offline', this.gone);
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.pulse) clearInterval(this.pulse);
    if (this.unconfirmed) clearTimeout(this.unconfirmed);
    this.unconfirmed = null;
    for (const [on, what] of BACK) on().removeEventListener(what, this.back);
    window.removeEventListener('offline', this.gone);
    if (this.asking) clearTimeout(this.asking);
    this.asking = null;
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

  /** The page is looked at again, or the network is back: whatever it shows is checked at once, or reconnected. */
  private back = (): void => {
    if (document.hidden) return;
    if (this.ws) { this.check(0); return; }
    if (this.timer) { clearTimeout(this.timer); this.timer = null; this.backoff = 1000; this.connect(); }
  };

  private gone = (): void => { if (this.ws) this.lost(this.ws, 1006); };

  /**
   * Asks for a sign of life when the socket has said nothing for `quiet` ms, over that very socket: the hub answering anything
   * else says nothing of it, and a page that takes a dead socket for a quiet one shows questions that are long over.
   */
  private check(quiet: number): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN || this.asking || Date.now() - this.heard < quiet) return;
    this.asking = setTimeout(() => {
      this.asking = null;
      if (this.spoke !== 'words') this.lost(ws, 1006);
    }, CHECK_MS);
    this.send({ t: 'ping' });
    // That older release does not know the question: over http it says less, and no less than it always did.
    if (this.spoke === 'words') fetch('/api/me', { credentials: 'same-origin', signal: AbortSignal.timeout(CHECK_MS) }).then((r) => { if (r.status >= 502) throw new Error('no hub behind the proxy'); this.said(); }).catch(() => this.lost(ws, 1006));
  }

  /** The hub is there. */
  private said(): void {
    this.heard = Date.now();
    if (this.asking) clearTimeout(this.asking);
    this.asking = null;
  }

  private connect(): void {
    if (this.stopped) return;
    this.timer = null;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      this.backoff = 1000;
      this.spoke = 'nothing';
      this.said();
      this.patch({ connected: true, asOf: null });
      this.send({ t: 'ping' });
      for (const id of this.attached.keys()) this.send({ t: 'attach', sessionId: id });
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      this.said();
      if (this.spoke === 'nothing') this.spoke = 'words';
      if (typeof ev.data !== 'string') {
        const f = decodeTermFrame(ev.data as ArrayBuffer);
        if (f) this.attached.get(f.sessionId)?.onData(f.seq, f.data);
        return;
      }
      let msg: HubToBrowser;
      try { msg = JSON.parse(ev.data) as HubToBrowser; } catch { return; }
      this.apply(msg);
    };
    ws.onclose = (ev) => this.lost(ws, ev.code);
  }

  private lost(ws: WebSocket, code: number): void {
    if (this.ws !== ws) return;
    this.ws = null;
    if (this.asking) clearTimeout(this.asking);
    this.asking = null;
    ws.close(); // already closed, or dead: then it ends on its own, and nothing listens to it any more
    this.patch({ connected: false, asOf: this.state.asOf ?? (this.heard ? new Date(this.heard).toISOString() : null) });
    if (this.stopped) return;
    // A rejected upgrade (expired cookie) looks like a plain close: check auth before retrying.
    fetch('/api/me', { credentials: 'same-origin' })
      .then((r) => { if (r.status === 401) this.lostAuth?.(); })
      .catch(() => undefined);
    // 1012: the hub was replaced by a new release, which is already waiting on the same address.
    const next = reconnectDelay(code, this.backoff);
    this.timer = setTimeout(() => this.connect(), next.delay);
    this.backoff = next.backoff;
  }

  /** The hub said what plugins there are: nothing on the page is from before any more. */
  private confirmed(): void {
    if (this.unconfirmed) clearTimeout(this.unconfirmed);
    this.unconfirmed = null;
  }

  private apply(msg: HubToBrowser): void {
    const s = this.state;
    switch (msg.t) {
      case 'fleet':
        // The plugins follow in their own message. From a hub that has none they never do, and their cards go.
        this.confirmed();
        if (s.plugins.length) this.unconfirmed = setTimeout(() => { this.unconfirmed = null; this.patch({ plugins: [] }); }, PLUGINS_MS);
        this.set({
          plugins: s.plugins,
          asOf: null,
          nodes: msg.nodes,
          accounts: msg.accounts,
          sessions: msg.sessions,
          events: msg.events.slice(-MAX_EVENTS),
          suggestions: msg.suggestions.filter((x) => x.status === 'pending' || x.status === 'sending'),
          domains: msg.domains,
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
        const open = msg.suggestion.status === 'pending' || msg.suggestion.status === 'sending';
        // One that is being sent keeps its place: at the end, the next would stand under the finger that sent it.
        this.patch({ suggestions: open ? upsert(s.suggestions, msg.suggestion, (x) => String(x.id)) : s.suggestions.filter((x) => x.id !== msg.suggestion.id) });
        break;
      }
      case 'hub':
        this.patch({ hub: msg.hub });
        break;
      case 'plugins':
        this.confirmed();
        this.patch({ plugins: msg.plugins });
        break;
      case 'plugin':
        this.patch({ plugins: withPlugin(s.plugins, msg.plugin) });
        break;
      case 'term.snapshot':
        this.attached.get(msg.sessionId)?.onSnapshot(msg);
        break;
      case 'term.error':
        this.attached.get(msg.sessionId)?.onError(msg.message);
        break;
      case 'pong':
        this.spoke = 'pong';
        break;
      case 'error':
        console.warn('[fleet] hub error:', msg.message);
        break;
    }
  }
}

export const wsManager = new WsManager();

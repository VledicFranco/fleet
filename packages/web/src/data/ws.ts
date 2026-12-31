// Single browser WebSocket to the hub (/ws): keeps the FleetState store with the plugins' cards, the hub's decision cards and the owner's rules, and routes terminal
// output to attached viewers. Reconnects with backoff (at once when a hub hands over to a new release, 1012) and
// re-attaches viewers on reconnect. A socket can die without a word (a phone that changed network, a computer that slept):
// a quiet one is checked, so old state never passes for live, and one that does not open in time is given up for a new one. Keys
// typed in a terminal go over it too: once some may not have arrived, none follow them until the owner has looked.
import type { BrowserToHub, DecisionCard, FleetEvent, FleetState, HubToBrowser, PluginState, RuleOffer, StandingRule, TermSnapshot } from '@fleet/protocol';
import { decodeTermFrame } from '@fleet/protocol/browser';
import { withPlugin } from './plugins.ts';
import { ViewChannel } from './views.ts';
import { WordsChannel } from './words.ts';

export interface TermHandler {
  onSnapshot(s: TermSnapshot): void;
  onData(seq: number, data: string): void;
  /** It is not there; or, of `keys`, what was typed may not have arrived, until `onTyped`. */
  onError(message: string, keys?: boolean): void;
  onTyped(): void;
}

export interface StoreState extends FleetState {
  connected: boolean;
  /** True once the first `fleet` snapshot arrived (lets views distinguish "loading" from "not found"). */
  loaded: boolean;
  /** The plugins with their connections and cards, in the hub's order. */
  plugins: PluginState[];
  /** The hub's decision cards (H-9): those that wait for the owner, and those answered whose asker has not heard yet. */
  cards: DecisionCard[];
  /** The owner's standing rules (H-10), and those they are offered to grant. */
  rules: StandingRule[];
  offers: RuleOffer[];
  /** Whether the hub has said all that waits. False on a page just opened, until it said all it greets one with (`Greeted`) or had GREETED_MS to; and each
   * time the page is seen again (H-21), until the hub answered since, on this socket or a new one. */
  greeted: boolean;
  /** The hub answered what the page asked it last (`pong`): all that waits is told. No clock sets it: a hub that never answers leaves it false. */
  told: boolean;
  /** How often it was seen again. While the hub is out of reach `greeted` stays false from one time to the next. */
  returns: number;
  /** The last time after a glance at something else, less than AWAY_MS. */
  glanced: boolean;
  /** The hub came back with an older log than the page had: what goes by its events' numbers begins anew. Null: it never did. */
  back: LogBack | null;
  /** While the hub is out of reach: when it last said something, so when what the page shows was true. */
  asOf: string | null;
  /** The session some of whose keys, typed in its terminal, went nowhere: it takes no more until `goOn`, for what followed them would leave a hole in the line. */
  keysLost: string | null;
}

const EMPTY: StoreState = { nodes: [], accounts: [], sessions: [], events: [], suggestions: [], plugins: [], cards: [], rules: [], offers: [], connected: false, loaded: false, greeted: false, told: false, returns: 0, glanced: false, back: null, asOf: null, keysLost: null };
const MAX_EVENTS = 500;
/** A socket silent for this long is asked for a word, which has CHECK_MS to come. */
const QUIET_MS = 15_000;
const CHECK_MS = 5000;
/**
 * How long a new socket has to open: a network that went silent takes the attempt and never answers it. Twice as long after each that did
 * not, up to the last of these, and never less than twice what the last one took: on a very slow network an attempt that is always cut short
 * never gets there. No longer than that, for a network can come back without a word too (a phone's VPN), and only a new attempt finds it. One at
 * a time: a browser holds a second back until the first is through.
 */
const OPENS_MS = 4000, OPENS_LATE_MS = 16_000;
/** An attempt younger than this is new enough for a page that is looked at again: a phone says so two or three times at once. */
const NEW_MS = 500;
/** Keys sent this shortly before the socket closed may have been on their way still. */
const ON_THE_WAY_MS = 1000;
/**
 * What an ability of the hub greets a page with, after the fleet (ADR-017): a hub that answers again but says nothing of it
 * within this has none (an older release, or the ability switched off), and what the page had of it goes.
 */
const GREETED_MS = 3000;
/** Away for longer than a glance at something else: a list the owner was reading is another one by then. */
const AWAY_MS = 60_000;
/** How long a page come back to waits for a hub that is not known to say `pong`. One that said it before has CHECK_MS after its last word to say it again, or its socket is dead and the next one greets. */
const ANSWERS_MS = 10_000;
/** What the page has of each, and is left with when the hub says nothing of it. */
const GONE = { plugins: { plugins: [] }, cards: { cards: [] }, rules: { rules: [], offers: [] } } satisfies Record<string, Partial<Record<keyof StoreState, []>>>;
type Greeted = keyof typeof GONE;
/** What the tray waits for before the first thing in it is the first shown: a rule is offered behind all of these. */
const GREETINGS: readonly Greeted[] = ['plugins', 'cards'];
/** Whether the page shows a decision card: it waits for the owner, or its asker is still to hear the answer. */
const shown = (c: DecisionCard) => c.state === 'open' || c.told === 'waiting';

/** When to reconnect after a close with `code`, and the backoff after that: 100 ms when a new release of the hub took
 * over (1012), without growing the backoff; else the backoff, doubled up to 10 s. */
export function reconnectDelay(code: number, backoff: number): { delay: number; backoff: number } {
  if (code === 1012) return { delay: 100, backoff };
  return { delay: backoff, backoff: Math.min(backoff * 2, 10_000) };
}

/** That the hub's log went back (a backup restored) and its numbers began again lower: how often while the page was open, the last event it still has as the page had it, and when the page saw it. */
export interface LogBack { times: number; to: number; at: number }
/**
 * Whether it did since the page had these events of it, and how often then; null: it did not. `now`: its newest events, all of them or all of one session, oldest
 * first. It did where one the page `had` is past their end, or within them another event or none. With none there nothing tells: all may be too old to be kept.
 * Where the two share none, no event tells which of `now` came since: all of them count as that.
 */
export function wentBack(before: LogBack | null | undefined, had: readonly FleetEvent[], now: readonly FleetEvent[]): LogBack | null {
  if (!now.length) return null;
  const at = new Map(now.map((e) => [e.id, e.at])), [from, end] = [now[0].id, now.at(-1)!.id];
  if (!had.some((e) => e.id > end || (e.id >= from && at.get(e.id) !== e.at))) return null;
  return { times: (before?.times ?? 0) + 1, to: had.reduce((m, e) => (at.get(e.id) === e.at ? Math.max(m, e.id) : m), from - 1), at: Date.now() };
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
  /** When the socket was begun, and what gives it up if it does not open. */
  private begun = 0;
  private opens: ReturnType<typeof setTimeout> | null = null;
  /** How long the next has for it on this network, and how many in a row did not make it. */
  private patience = OPENS_MS;
  private late = 0;
  /** The last keys that were typed: in which session, when, and whether the hub has said anything since. */
  private typed: { sessionId: string; at: number; heard: boolean } | null = null;
  /** The question on its way, until anything at all comes back over the socket; until its answer, where the page is seen again (`onmessage`). */
  private asking: ReturnType<typeof setTimeout> | null = null;
  /** The questions on this socket whose `pong` is still to come. The hub answers in order: only the last one's says that all until now is here. */
  private owed = 0;
  /** What this socket ever said: every hub greets, and one that says other things but no `pong` is an older release. */
  private spoke: 'nothing' | 'words' | 'pong' = 'nothing';
  private pulse: ReturnType<typeof setInterval> | null = null;
  private readonly unconfirmed = new Map<Greeted, ReturnType<typeof setTimeout>>();
  /** What the first hub has yet to greet this page with, and until when it may. */
  private readonly due = new Set<Greeted>(GREETINGS);
  private dueBy: ReturnType<typeof setTimeout> | null = null;
  /** Since when nobody looks at the page; Infinity while somebody does. */
  private away = Infinity;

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
    this.away = document.hidden ? Date.now() : Infinity; // opened in a tab behind: it is seen for the first time later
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
    for (const what of [...this.unconfirmed.keys()]) this.confirmed(what);
    // Started again, it is a page nobody has read: the hub greets it from the first word.
    clearTimeout(this.dueBy ?? undefined); this.dueBy = null;
    for (const what of GREETINGS) this.due.add(what);
    for (const [on, what] of BACK) on().removeEventListener(what, this.back);
    window.removeEventListener('offline', this.gone);
    if (this.asking) clearTimeout(this.asking);
    this.asking = null;
    clearTimeout(this.opens ?? undefined);
    this.typed = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) ws.close();
    this.set(EMPTY); words.clear();
  }

  send(msg: BrowserToHub): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
      return true;
    }
    return false;
  }

  /** Keys the owner typed for a session's terminal. False when they went nowhere: then no more go before `goOn`, also once the hub is back. */
  type(sessionId: string, data: string): boolean {
    if (this.state.keysLost !== sessionId && this.send({ t: 'input', sessionId, data })) {
      this.typed = { sessionId, at: Date.now(), heard: false };
      this.check(CHECK_MS); // keys show at once: typed into a socket that has gone quiet, they are the first to miss it
      return true;
    }
    if (this.state.keysLost !== sessionId) this.patch({ keysLost: sessionId });
    return false;
  }

  /** The owner has looked at what arrived, or left that terminal. */
  goOn(sessionId: string): void {
    if (this.typed?.sessionId === sessionId) this.typed = null;
    if (this.state.keysLost === sessionId) this.patch({ keysLost: null });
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
    if (document.hidden) { this.away = Math.min(this.away, Date.now()); return; }
    if (this.away !== Infinity) this.greetAgain(Date.now() - this.away < AWAY_MS);
    this.away = Infinity;
    // One begun while the network was away may not hear that it is back for half a minute (TCP tries again ever more rarely).
    if (this.ws && this.ws.readyState !== WebSocket.OPEN && Date.now() - this.begun >= NEW_MS) this.lost(this.ws, 1006);
    if (this.ws) { this.check(0); return; }
    this.late = 0; // it may be another network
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
    this.waitsFor(ws);
    this.ping();
    // That older release does not know the question: over http it says less, and no less than it always did.
    if (this.spoke === 'words') fetch('/api/me', { credentials: 'same-origin', signal: AbortSignal.timeout(CHECK_MS) }).then((r) => { if (r.status >= 502) throw new Error('no hub behind the proxy'); this.said(); }).catch(() => this.lost(ws, 1006));
  }

  /** Nothing more from it in CHECK_MS, and it is dead. */
  private waitsFor(ws: WebSocket): void {
    this.asking = setTimeout(() => {
      this.asking = null;
      if (this.spoke !== 'words') this.lost(ws, 1006);
    }, CHECK_MS);
  }

  private ping(): void { if (this.send({ t: 'ping' })) this.owed++; }

  /** The hub is there. */
  private said(): void {
    this.heard = Date.now();
    if (this.typed) this.typed.heard = true;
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
    this.begun = Date.now();
    this.opens = setTimeout(() => { this.late++; this.lost(ws, 1006, true); }, Math.min(OPENS_LATE_MS, this.patience * 2 ** this.late));
    ws.onopen = () => {
      if (this.ws !== ws) return;
      clearTimeout(this.opens ?? undefined);
      this.patience = Math.min(OPENS_LATE_MS, Math.max(OPENS_MS, 2 * (Date.now() - this.begun)));
      this.late = 0;
      this.backoff = 1000;
      this.spoke = 'nothing';
      this.said();
      this.patch({ connected: true, asOf: null });
      this.owed = 0;
      this.ping();
      for (const id of this.attached.keys()) this.send({ t: 'attach', sessionId: id });
      views.opened();
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return;
      this.said();
      if (this.spoke === 'nothing') this.spoke = 'words';
      this.read(ev.data as string | ArrayBuffer);
      // Seen again, the page waits for what it asked since: a word that was on its way as the socket died says only that there may be more.
      if (this.ws === ws && !this.state.greeted && this.spoke === 'pong') this.waitsFor(ws);
    };
    ws.onclose = (ev) => this.lost(ws, ev.code);
  }

  private read(data: string | ArrayBuffer): void {
    if (typeof data !== 'string') {
      const f = decodeTermFrame(data);
      if (f) this.attached.get(f.sessionId)?.onData(f.seq, f.data); else views.frame(data);
      return;
    }
    let msg: HubToBrowser;
    try { msg = JSON.parse(data) as HubToBrowser; } catch { return; }
    this.apply(msg);
    words.heard(msg);
  }

  /** `late`: it had its time to open, which was wait enough. */
  private lost(ws: WebSocket, code: number, late = false): void {
    if (this.ws !== ws) return;
    this.ws = null;
    if (this.asking) clearTimeout(this.asking);
    this.asking = null;
    clearTimeout(this.dueBy ?? undefined); this.dueBy = null; // the next one greets from the first word
    clearTimeout(this.opens ?? undefined);
    ws.close(); // already closed, or dead: then it ends on its own, and nothing listens to it any more
    const keys = this.typed && (!this.typed.heard || Date.now() - this.typed.at < ON_THE_WAY_MS) ? this.typed.sessionId : null;
    this.typed = null;
    this.patch({ connected: false, told: false, ...(keys ? { keysLost: keys } : {}), asOf: this.state.asOf ?? (this.heard ? new Date(this.heard).toISOString() : null) });
    if (this.stopped) return;
    // A rejected upgrade (expired cookie) looks like a plain close: check auth before retrying.
    fetch('/api/me', { credentials: 'same-origin', signal: AbortSignal.timeout(CHECK_MS) }) // unanswered, it would hold one of the browser's few connections
      .then((r) => { if (r.status === 401) this.lostAuth?.(); })
      .catch(() => undefined);
    // 1012: the hub was replaced by a new release, which is already waiting on the same address.
    const next = late ? { delay: 0, backoff: this.backoff } : reconnectDelay(code, this.backoff);
    this.timer = setTimeout(() => this.connect(), next.delay);
    this.backoff = next.backoff;
  }

  /** The hub said what there is of it: nothing of it on the page is from before any more. */
  private confirmed(what: Greeted): void {
    clearTimeout(this.unconfirmed.get(what));
    this.unconfirmed.delete(what);
  }

  /** One more of the first greeting is here, or (none named) its time is over. `said`: the hub ended it itself, by answering what the page asked. */
  private greetedWith(what?: Greeted, said = false): void {
    const told = said || this.state.told;
    if (this.state.greeted && told === this.state.told) return;
    if (what) this.due.delete(what); else this.due.clear();
    if (this.due.size) return;
    clearTimeout(this.dueBy ?? undefined); this.dueBy = null;
    this.patch({ greeted: true, told });
  }

  /** What waits is being told anew: what came meanwhile is on its way, or the socket died and the next one greets. */
  private greetAgain(glanced: boolean): void {
    for (const what of GREETINGS) this.due.add(what);
    clearTimeout(this.dueBy ?? undefined);
    const open = this.ws?.readyState === WebSocket.OPEN;
    this.dueBy = open && this.spoke !== 'pong' ? setTimeout(() => this.greetedWith(), ANSWERS_MS) : null;
    // The answer that is on its way may be from before all that came since: the page asks again (check), and that has its own time. Not while it still waits since
    // an earlier return: who only ever glances at it would never learn that the socket died. (Left again before the answer could come, and asleep past those 5 s, a
    // live one is dropped too where its time rings before the answer is read: the page is live again as soon as the next one opens.)
    if (this.state.greeted) { clearTimeout(this.asking ?? undefined); this.asking = null; }
    else if (open && this.asking) this.ping();
    this.patch({ greeted: false, told: false, returns: this.state.returns + 1, glanced });
  }

  /** It follows in its own message. From a hub that has none it never does, and what the page had of it goes. */
  private awaitGreeting(what: Greeted): void {
    this.confirmed(what);
    const gone: Partial<StoreState> = GONE[what];
    if ((Object.keys(gone) as Array<'plugins' | 'cards' | 'rules' | 'offers'>).some((k) => this.state[k].length)) this.unconfirmed.set(what, setTimeout(() => { this.unconfirmed.delete(what); this.patch(gone); }, GREETED_MS));
  }

  private apply(msg: HubToBrowser): void {
    const s = this.state;
    switch (msg.t) {
      case 'fleet':
        for (const what of Object.keys(GONE) as Greeted[]) this.awaitGreeting(what);
        if (!s.greeted) this.dueBy ??= setTimeout(() => this.greetedWith(), GREETED_MS);
        this.set({
          plugins: s.plugins,
          cards: s.cards,
          rules: s.rules,
          offers: s.offers,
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
          greeted: s.greeted, told: s.told,
          returns: s.returns,
          glanced: s.glanced,
          back: wentBack(s.back, s.events, msg.events) ?? s.back,
          keysLost: s.keysLost,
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
        this.confirmed('plugins');
        this.patch({ plugins: msg.plugins });
        this.greetedWith('plugins');
        break;
      case 'plugin':
        this.patch({ plugins: withPlugin(s.plugins, msg.plugin) });
        break;
      case 'cards':
        this.confirmed('cards');
        this.patch({ cards: msg.cards.filter(shown) });
        this.greetedWith('cards');
        break;
      case 'card':
        this.patch({ cards: shown(msg.card) ? upsert(s.cards, msg.card, (c) => c.id) : s.cards.filter((c) => c.id !== msg.card.id) });
        break;
      case 'rules':
        this.confirmed('rules');
        this.patch({ rules: msg.rules, offers: msg.offers });
        break;
      case 'term.snapshot': this.attached.get(msg.sessionId)?.onSnapshot(msg); break;
      case 'term.error': this.attached.get(msg.sessionId)?.onError(msg.message, msg.keys); break;
      case 'term.typed': this.attached.get(msg.sessionId)?.onTyped(); break;
      case 'view.state': case 'view.error':
        views.said(msg);
        break;
      case 'pong':
        this.spoke = 'pong';
        this.owed = Math.max(0, this.owed - 1);
        if (!this.owed) this.greetedWith(undefined, true); // all it had to say came before this, its greeting too (hub fleet/relay.ts)
        break;
      case 'error':
        console.warn('[fleet] hub error:', msg.message);
        break;
    }
  }
}

export const wsManager = new WsManager();
/** The browsers the page watches (W-2), over that one socket. */
export const views = new ViewChannel((msg) => wsManager.send(msg));
/** What Claude writes in running turns (ADR-043). */
export const words = new WordsChannel();

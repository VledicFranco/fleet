// The browsers this node's sessions work in, seen from beside them (W-1, W-2, ADR-040). For each running session with a
// browser of its own it looks every two seconds whether that browser runs (registry.ts: a readdir, so a session that
// never opened a page costs nothing more), attaches to it, and follows its tabs: the one opened or moved last is the
// tab in front, except while the owner holds the browser: then it is the tab they took, whatever another tab does.
// From that: `SessionInfo.browsing` (the site in front, whether the owner holds it, and whether they ever did), pictures
// and `view.state` while the hub watches, the owner's hand while they hold it, the page as text for the supervisor, and
// the wait of the session's own browser tools while it is held. A running session that joined another's browser is
// that browser's in all of it (join.ts: how it finds it). An isolated browser that no session called a tool in, and the
// owner neither held nor watched, for an hour is closed (idle.ts). Nothing here outlives the daemon: a restart finds the
// browsers again, and no longer knows that the owner held one.
import { encodeViewFrame, siteOf, VIEW_FRAME_MAX, VIEW_HOLD_IDLE_MS, type HubToNode, type RpcResults, type SessionBrowser, type SessionInfo, type ViewInput, type ViewState } from '@fleet/protocol';
import type { LaunchExtras } from '../session/index.ts';
import { frontOf, pin, type Hold } from './held.ts';
import { closeIdle } from './idle.ts';
import { letGo, obey } from './input.ts';
import { shareBrowser } from './join.ts';
import { attachPlaywright } from './playwright.ts';
import type { Attach, Attached, Frame, Tab } from './port.ts';
import { findBrowser, registryDir, socketsDir, type Found } from './registry.ts';
import { browserServer, joinPrompt, sessionBrowser, type BrowserEntry } from './server.ts';

/** How often a session's browser is looked for, and its tabs counted again (ms). */
export const LOOK_EVERY_MS = 2000;
/** A picture is at most this large; the browser scales a larger page down. */
export const VIEW_MAX = { width: 1280, height: 800 };
/** A picture is dropped while this much waits on the link to the hub: the next one is newer. */
export const VIEW_BACKLOG = 512 * 1024;
/** No more pictures than one in this many ms go to the hub: the newest of those between is sent when the time is up. */
export const VIEW_EVERY_MS = 100;
/** The longest text `browser.look` gives. */
export const LOOK_MAX = 20_000;
/** What `browser.look` says when the page could not be read. Fleet's own words: what the browser said of it may quote the page. */
export const LOOK_FAILED = 'the page in front could not be read as text now (it did not answer in time, or it closed): look again shortly';
/** How long one call of a browser tool waits for the owner to let go before it is refused with the reason (ms). */
export const HOLD_WAIT_MS = VIEW_HOLD_IDLE_MS;
/** The `timeout` of the hook that waits (s): past the wait, so that Claude Code never gives up on it first and runs the tool. */
export const HOLD_HOOK_TIMEOUT_S = Math.ceil(HOLD_WAIT_MS / 1000) + 30;
/** What a browser tool is answered when the owner still holds the browser after the wait: Claude Code shows the reason to the model. */
export const HELD_ANSWER = {
  hookSpecificOutput: {
    hookEventName: 'PreToolUse', permissionDecision: 'deny',
    permissionDecisionReason: 'The owner is using this browser themselves right now (they took it over in Fleet). Nothing is wrong and nothing was changed by this call. Wait a little, then call the tool again; take a new snapshot first, the page may have changed.',
  },
};

/** The daemon's settings that are the browsers' (daemon/config.ts has them all). */
export interface BrowserSettings {
  dataDir: string;
  /** FLEET_BROWSER. */
  browser?: string | null;
  /** FLEET_SESSION_BROWSER is `off`: no worker and no supervisor gets a browser nobody asked for. */
  noSessionBrowser?: boolean;
  /** How a running browser is attached to; absent, Playwright's own client (playwright.ts). */
  attachBrowser?: Attach;
  /** In place of VIEW_EVERY_MS (a test's). */
  viewEveryMs?: number;
  /** The clock an idle browser is judged by (a test's). */
  now?: () => number;
}

export interface BrowsersHost {
  sessions(): Iterable<{ info: SessionInfo; running: boolean }>;
  /** Writes a session's `browsing`. */
  browsing(sessionId: string, b: NonNullable<SessionInfo['browsing']> | null): void;
  send(m: ViewState): void;
  /** The link to the hub, if there is one: a picture frame goes up it, unless too much waits on it already. */
  link(): { sendBinary(buf: Uint8Array): void; buffered(): number } | null;
}

interface Live {
  hostId: string;
  attached: Attached | null;
  /** Its tabs, the one in front last. */
  tabs: Tab[];
  gone: boolean;
  cast: { tab: Tab; stop: (() => Promise<void>) | null } | null;
  /** What is done to the picture, and what the owner's hand does, each in the order asked. */
  work: Promise<void>;
  hand: Promise<void>;
  size: { width: number; height: number } | null;
  hold: Hold | null;
  /** When it was last used: a browser tool called in it by any session, or the owner's hold, hand or watching (idle.ts). */
  usedAt: number;
  /** Which tab's page opened each tab, where one did: a held tab that closes gives the hold back to the one it came from. */
  openers: Map<Tab, Tab>;
  /** When the last picture went, the newest one held back since, and the timer that sends it. */
  sent: number;
  late: Frame | null;
  pace: NodeJS.Timeout | null;
  /** The `view.state` each watcher was last sent. */
  said: Map<string, string>;
}

export class SessionBrowsers {
  private readonly lives = new Map<string, Live>();
  private readonly attaching = new Set<string>();
  /** The sessions the hub watches. */
  private readonly watching = new Set<string>();
  /**
   * The number of the last picture sent for each session, while this process lives: it never goes back, whatever tab is in front, however often the
   * hub watches anew or the browser starts again, since a page draws only a picture numbered above the last one it drew.
   */
  private readonly seqs = new Map<string, number>();
  /**
   * The sessions whose browser the owner has held since they started: it may hold a login of theirs. Kept apart from the
   * browser as the node is attached to it, so that a link to it that broke, or a browser that closed and opened, forgets
   * nothing; only the session ending or starting again does.
   */
  private readonly touched = new Set<string>();
  private timer: NodeJS.Timeout | null = null;

  private readonly attach: Attach;
  private readonly sockets: string | null;
  private readonly every: number;
  private readonly now: () => number;

  constructor(private readonly cfg: BrowserSettings, private readonly host: BrowsersHost) {
    this.attach = cfg.attachBrowser ?? attachPlaywright;
    this.sockets = socketsDir(cfg.dataDir);
    this.every = cfg.viewEveryMs ?? VIEW_EVERY_MS;
    this.now = cfg.now ?? Date.now;
  }

  // ------------------------------------------------------------------ a start
  /**
   * What one start of a session runs with: its saved extras with the browser it has now (server.ts `sessionBrowser`),
   * and for one that joined another's the paragraph that says whose it works in. `set` writes what the session reports.
   */
  starts(info: SessionInfo, x: LaunchExtras, set: (patch: Pick<SessionInfo, 'browser' | 'browsing'>) => void): LaunchExtras {
    this.touched.delete(info.id);
    const b = sessionBrowser(info.role, x, !this.cfg.noSessionBrowser);
    const joined = b?.join ? this.find(b.join)?.info : undefined;
    const own = joined?.browser && !joined.browser.join ? joined.browser.profile : null;
    const reported: SessionBrowser | null = b ? (b.join ? { profile: own, join: b.join } : { profile: b.profile }) : null;
    const was = info.browser ?? null;
    if (was?.profile !== reported?.profile || was?.join !== reported?.join || (was === null) !== (reported === null) || info.browsing) set({ browser: reported, browsing: null });
    if (!b) return x;
    const prompt = b.join ? [x.appendSystemPrompt, joinPrompt({ id: b.join, name: joined?.name, runs: this.find(b.join)?.running === true })].filter(Boolean).join('\n\n') : x.appendSystemPrompt;
    return { ...x, browser: b, ...(prompt ? { appendSystemPrompt: prompt } : {}) };
  }

  /** The `playwright` server of that start. */
  server(sessionId: string, b: SessionBrowser): BrowserEntry { return browserServer(this.cfg.dataDir, sessionId, b, this.cfg.browser); }

  /** Why no session can work in the browser of session `join` now, in plain words, or null. */
  joinRefusal(join: string | undefined): string | null {
    if (!join) return null;
    const s = this.find(join);
    if (!s) return `no session ${join} is on this computer: a session can only work in the browser of one that runs beside it`;
    if (!s.running) return `session ${s.info.name} is not running, and its browser ended with it: start it again first`;
    if (!s.info.browser) return `session ${s.info.name} has no browser to work in`;
    if (s.info.browser.join) return `session ${s.info.name} works in another session's browser itself: ask for that one (${s.info.browser.join})`;
    return null;
  }

  /** Whether the owner has held the browser of session `hostId` since it started: it may hold a login of theirs, which no session of the supervisor's joins. */
  ownerTouched(hostId: string | undefined): boolean { return hostId !== undefined && this.touched.has(hostId); }

  /** Whether the owner holds the browser that session works in now: its own, or the one it joined (so the one a session that joined it holds, too). */
  held(sessionId: string): boolean { return Boolean(this.liveOf(sessionId)?.hold); }

  // ------------------------------------------------------------------ following the browsers
  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.tick(); }, LOOK_EVERY_MS);
    this.timer.unref();
  }

  /** Lets go of every browser. The sessions' own tools wait for nothing after it. */
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.watching.clear();
    for (const id of [...this.lives.keys()]) this.drop(id);
  }

  /** One look: browsers that began are attached to, those of sessions that ended let go, tabs counted, and what is told brought up to date. */
  async tick(): Promise<void> {
    const sessions = [...this.host.sessions()];
    const own = new Map(sessions.filter((s) => s.running && s.info.browser && !s.info.browser.join).map((s) => [s.info.id, s]));
    for (const id of [...this.lives.keys()]) if (!own.has(id)) this.drop(id);
    await Promise.all([...own.keys()].filter((id) => !this.lives.has(id) && !this.attaching.has(id)).map((id) => this.lookFor(id)));
    for (const live of this.lives.values()) {
      const open = live.attached?.tabs() ?? [];
      live.tabs = [...live.tabs.filter((t) => open.includes(t)), ...open.filter((t) => !live.tabs.includes(t))];
      this.refresh(live);
      closeIdle(live, { isolated: own.get(live.hostId)?.info.browser?.profile === null, watched: this.members(live.hostId).some((id) => this.watching.has(id)) }, this.now());
    }
    for (const s of sessions) {
      // A session whose browser is not open, or that does not run, says so, whatever it said before (a joiner that stopped or whose host ended, a record of the last run).
      if (s.info.browsing && (!s.running || !this.liveOf(s.info.id))) this.host.browsing(s.info.id, null);
      // A running joiner's own folder says where its host's browser is, in the node's words alone (join.ts), and nothing once that is gone.
      const join = s.info.browser?.join;
      if (s.running && join) try { shareBrowser(this.cfg.dataDir, s.info.id, join, own.has(join) ? this.found(join) : null); } catch { /* the next look writes it */ }
    }
  }

  /** The browser of session `hostId` as its own folder names it, judged (registry.ts), or null. */
  private found(hostId: string): Found | null {
    try { return findBrowser(registryDir(this.cfg.dataDir, hostId), hostId, this.sockets); } catch { return null; }
  }

  private async lookFor(hostId: string): Promise<void> {
    const found = this.found(hostId);
    if (!found) return;
    this.attaching.add(hostId);
    const live: Live = { hostId, attached: null, tabs: [], gone: false, cast: null, work: Promise.resolve(), hand: Promise.resolve(), size: null, hold: null, usedAt: this.now(), openers: new Map(), sent: 0, late: null, pace: null, said: new Map() };
    const mine = () => this.lives.get(hostId) === live;
    const front = (tab: Tab, opener?: Tab) => {
      live.tabs = [...live.tabs.filter((t) => t !== tab), tab];
      if (opener) live.openers.set(tab, opener);
      // Under a hold only a tab that the owner's own tab opened (a link, a popup) takes its place.
      if (live.hold && opener && opener === live.hold.tab) pin(live, live.hold, tab);
      if (mine()) this.refresh(live);
    };
    try {
      live.attached = await this.attach(found, {
        opened: front,
        moved: (tab) => front(tab),
        closed: (tab) => { live.tabs = live.tabs.filter((t) => t !== tab); if (live.cast?.tab === tab) live.cast = null; if (live.hold) frontOf(live); live.openers.delete(tab); if (mine()) this.refresh(live); },
        gone: () => { live.gone = true; if (mine()) this.drop(hostId); },
      });
    } catch { return; } // a file whose browser is gone, or one just ending: the next look tries again
    finally { this.attaching.delete(hostId); }
    const s = this.find(hostId);
    if (live.gone || !s?.running || this.lives.has(hostId)) { void live.attached.close().catch(() => undefined); return; }
    const open = live.attached.tabs();
    live.tabs = [...open.filter((t) => !live.tabs.includes(t)), ...live.tabs.filter((t) => open.includes(t))];
    this.lives.set(hostId, live);
    this.refresh(live);
  }

  /** The session ended: its browser went with it; one that worked in another's is no longer in it. */
  ended(sessionId: string): void {
    this.drop(sessionId);
    this.touched.delete(sessionId);
    const s = this.find(sessionId);
    if (s?.info.browsing) this.host.browsing(sessionId, null);
    const live = s?.info.browser?.join ? this.lives.get(s.info.browser.join) : undefined;
    if (!live) return;
    if (this.watching.has(sessionId)) this.host.send({ t: 'view.state', sessionId, open: false });
    live.said.delete(sessionId);
    this.refresh(live);
  }

  /** The session is removed from this computer: nothing of it is kept. */
  forget(sessionId: string): void { this.seqs.delete(sessionId); this.watching.delete(sessionId); this.touched.delete(sessionId); }

  private drop(hostId: string): void {
    const live = this.lives.get(hostId);
    if (!live) return;
    this.lives.delete(hostId);
    this.release(live);
    if (live.pace) clearTimeout(live.pace);
    live.pace = null; live.late = null;
    const cast = live.cast;
    live.cast = null;
    void cast?.stop?.().catch(() => undefined);
    void live.attached?.close().catch(() => undefined);
    for (const id of this.members(hostId, true)) {
      this.host.browsing(id, null);
      if (this.watching.has(id)) this.host.send({ t: 'view.state', sessionId: id, open: false });
    }
  }

  private find(id: string) { for (const s of this.host.sessions()) if (s.info.id === id) return s; return undefined; }

  /** The session whose browser `sessionId` works in: itself, or the one it joined. */
  private hostOf(sessionId: string): string | null {
    const b = this.find(sessionId)?.info.browser;
    return b ? b.join ?? sessionId : null;
  }

  private liveOf(sessionId: string): Live | undefined {
    const hostId = this.hostOf(sessionId);
    return hostId ? this.lives.get(hostId) : undefined;
  }

  /** The session a browser belongs to and those that joined it and run; `stopped`: those that do not run, too. */
  private members(hostId: string, stopped = false): string[] {
    return [...this.host.sessions()].filter((s) => (stopped || s.running) && s.info.browser && (s.info.browser.join ?? s.info.id) === hostId).map((s) => s.info.id);
  }

  /** Brings up to date what is told of a browser: each session's `browsing`, the watchers' `view.state`, and which tab is pictured. */
  private refresh(live: Live): void {
    const front = frontOf(live), members = this.members(live.hostId), touched = this.touched.has(live.hostId);
    const browsing = { site: front ? siteOf(front.url()) : null, held: live.hold !== null, ...(touched ? { touched: true } : {}) };
    for (const id of members) {
      const was = this.find(id)?.info.browsing;
      if (!was || was.site !== browsing.site || was.held !== browsing.held || (was.touched ?? false) !== touched) this.host.browsing(id, browsing);
    }
    const watched = members.filter((id) => this.watching.has(id));
    if ((watched.length ? front : undefined) !== live.cast?.tab) this.recast(live);
    if (watched.length) void this.say(live);
  }

  // ------------------------------------------------------------------ watching
  /** `view.sub`, `view.unsub` and `view.input` of the hub. */
  heard(m: HubToNode): void {
    if (m.t === 'view.sub') this.watch(m.sessionId);
    else if (m.t === 'view.unsub') this.leave(m.sessionId);
    else if (m.t === 'view.input') this.input(m.sessionId, m.ev);
  }

  watch(sessionId: string): void {
    this.watching.add(sessionId);
    const live = this.find(sessionId)?.running ? this.liveOf(sessionId) : undefined;
    if (!live) { this.host.send({ t: 'view.state', sessionId, open: false }); return; }
    live.said.delete(sessionId);
    this.refresh(live);
  }

  leave(sessionId: string): void {
    if (!this.watching.delete(sessionId)) return;
    const live = this.liveOf(sessionId);
    if (!live) return;
    live.said.delete(sessionId);
    this.refresh(live);
  }

  /** The link is gone, and with it whoever watched. */
  leaveAll(): void { for (const id of [...this.watching.keys()]) this.leave(id); }

  private async say(live: Live): Promise<void> {
    const front = frontOf(live);
    const title = front ? (await front.title().catch(() => '')).slice(0, 300) : undefined;
    if (this.lives.get(live.hostId) !== live) return;
    const state = { open: true, ...(front ? { url: front.url().slice(0, 2048), title } : {}), tabs: live.tabs.length };
    const text = JSON.stringify(state);
    for (const id of this.members(live.hostId)) {
      if (!this.watching.has(id) || live.said.get(id) === text) continue;
      live.said.set(id, text);
      this.host.send({ t: 'view.state', sessionId: id, ...state });
    }
  }

  /** Pictures the tab in front while somebody watches, and none otherwise: one change at a time, in the order they came. */
  private recast(live: Live): void {
    live.work = live.work.then(async () => {
      const here = this.lives.get(live.hostId) === live;
      const want = here && this.members(live.hostId).some((id) => this.watching.has(id)) ? frontOf(live) : undefined;
      if (want === live.cast?.tab) return;
      const old = live.cast;
      live.cast = null; live.late = null;
      // A picture that would not stop goes on costing the browser: said in the node's log, by the session's id alone.
      await old?.stop?.().catch(() => console.error(`[fleet-node] session ${live.hostId}: the picture of a tab of its browser could not be stopped`));
      if (!want) return;
      const cast: NonNullable<Live['cast']> = { tab: want, stop: null };
      live.cast = cast;
      try {
        cast.stop = await want.cast(VIEW_MAX, (f) => { if (live.cast === cast) this.picture(live, f); });
        if (live.cast !== cast) await cast.stop().catch(() => undefined); // closed or dropped meanwhile
      } catch { if (live.cast === cast) live.cast = null; } // the tab closed under it: the next look pictures the one in front then
    }).catch(() => undefined);
  }

  /** One picture of the tab in front: sent, unless one went less than `every` ms ago: then the newest waits for that time to be up. */
  private picture(live: Live, f: Frame): void {
    live.size = { width: f.width, height: f.height };
    const wait = live.sent + this.every - Date.now();
    if (wait > 0) { this.later(live, f, wait); return; }
    live.late = null;
    this.show(live, f);
  }

  /** Holds a picture back, in place of one held back before, and tries it in `ms` (sooner if a try was due sooner). */
  private later(live: Live, f: Frame, ms: number): void {
    live.late = f;
    live.pace ??= setTimeout(() => { live.pace = null; const g = live.late; live.late = null; if (g && this.lives.get(live.hostId) === live) this.show(live, g); }, ms).unref();
  }

  /** Sends a picture now. While too much waits on the link it is not sent, and not lost: it is tried again, so a page that then stands still is shown as it is. */
  private show(live: Live, f: Frame): void {
    const link = this.host.link();
    if (!link) return;
    if (link.buffered() > VIEW_BACKLOG) { this.later(live, f, Math.max(this.every, VIEW_EVERY_MS)); return; }
    live.sent = Date.now();
    for (const id of this.members(live.hostId)) {
      if (!this.watching.has(id)) continue;
      const seq = this.seqs.get(id) ?? 0;
      const buf = encodeViewFrame({ sessionId: id, seq: seq + 1, width: f.width, height: f.height, jpeg: f.jpeg });
      if (buf.length > VIEW_FRAME_MAX) return;
      this.seqs.set(id, seq + 1);
      link.sendBinary(buf);
    }
  }

  // ------------------------------------------------------------------ the owner's hold
  /** `browser.hold`: the owner takes the browser that session works in, or hands it back. */
  hold(sessionId: string, on: boolean): RpcResults['browser.hold'] {
    const live = this.liveOf(sessionId);
    if (!on) { if (live) this.release(live); return { held: false }; }
    if (!live) throw new Error('that session has no browser open now: there is nothing to take over');
    // The tab the node has in front as the hold begins is the one the owner works in, and the browser may hold a login of theirs from now on.
    live.hold ??= { timer: null, waiters: new Set(), tab: live.tabs.at(-1) ?? null, down: new Set() };
    this.touched.add(live.hostId);
    live.usedAt = this.now();
    this.renew(live);
    this.refresh(live);
    return { held: true };
  }

  private renew(live: Live): void {
    const h = live.hold;
    if (!h) return;
    if (h.timer) clearTimeout(h.timer);
    h.timer = setTimeout(() => this.release(live), VIEW_HOLD_IDLE_MS);
    h.timer.unref();
  }

  /** The hold ends, for whatever reason: who waited runs, and no key the owner's hand had down stays down for the session. */
  private release(live: Live): void {
    const h = live.hold;
    if (!h) return;
    if (h.timer) clearTimeout(h.timer);
    live.hold = null;
    const tab = h.tab;
    if (tab) live.hand = live.hand.then(() => letGo(tab, h.down)).catch(() => undefined);
    for (const w of [...h.waiters]) w();
    if (this.lives.get(live.hostId) === live) this.refresh(live);
  }

  /**
   * Asked before each browser tool of a session runs (the PreToolUse hook of `mcp__playwright__*`): null at once while
   * nobody holds its browser, else once the owner let go; after HOLD_WAIT_MS of holding, the refusal that says why.
   */
  async free(sessionId: string): Promise<object | null> {
    const live = this.liveOf(sessionId);
    if (live) live.usedAt = this.now(); // a tool of the session's own or of one that joined: the browser is in use
    if (!live?.hold) return null;
    const freed = await new Promise<boolean>((done) => {
      const waiters = live.hold!.waiters;
      const w = () => { clearTimeout(t); waiters.delete(w); done(true); };
      const t = setTimeout(() => { waiters.delete(w); done(false); }, HOLD_WAIT_MS);
      t.unref();
      waiters.add(w);
    });
    return freed ? null : HELD_ANSWER;
  }

  /**
   * The owner's hand: obeyed in the tab they hold, as it was when the move came, and each move keeps the hold. One still
   * on its way when the hold ended or went to another tab is dropped: it was meant for the page they saw. While no tab
   * is theirs (theirs closed, or none was open) nothing is obeyed but a press of the pointer, which takes the tab shown.
   */
  input(sessionId: string, ev: ViewInput): void {
    const live = this.liveOf(sessionId), h = live?.hold;
    if (!live || !h) return;
    this.renew(live);
    const tab = frontOf(live);
    if (!tab) return;
    if (!h.tab) {
      if (ev.k !== 'down') return;
      pin(live, h, tab);
      this.refresh(live);
    }
    live.hand = live.hand.then(async () => {
      if (live.hold === h && h.tab === tab) await obey(tab, ev, live.cast?.tab === tab ? live.size : null, h.down);
    }).catch(() => undefined); // a key no browser knows, a page that closed under the hand
  }

  // ------------------------------------------------------------------ the page as text
  /**
   * `browser.look`: what the tab in front holds. A page that cannot be read is said in Fleet's own words, whatever the
   * browser said of it: its error can quote the page, and an error is read outside the marks a page's words are kept in.
   */
  async look(sessionId: string): Promise<RpcResults['browser.look']> {
    const live = this.liveOf(sessionId);
    if (!live) return { open: false };
    const tab = frontOf(live);
    if (!tab) return { open: true, tabs: 0 };
    let url: string, title: string, text: string;
    try {
      [title, text] = await Promise.all([tab.title().catch(() => ''), tab.text()]);
      url = tab.url();
      if (typeof text !== 'string' || typeof title !== 'string' || typeof url !== 'string') throw new Error('no text');
    } catch { throw new Error(LOOK_FAILED); }
    const cut = text.length > LOOK_MAX;
    return { open: true, url: url.slice(0, 2048), title: title.slice(0, 300), text: cut ? text.slice(0, LOOK_MAX) : text, ...(cut ? { cut: true } : {}), tabs: live.tabs.length };
  }
}

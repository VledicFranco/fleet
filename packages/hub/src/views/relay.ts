// The relay of sessions' browsers (W-2, ADR-040). A page that asks to watch a session's browser (`view.attach`) becomes
// one of its viewers; the first tells its computer (`view.sub`), the last to leave tells it to stop (`view.unsub`), also
// when the session is gone meanwhile. A viewer that leaves hands nothing back: a hold ends when the owner says so (the
// page does, as its view closes), three minutes after their last move, or with the browser, all on the node. A picture goes on untouched to each viewer, from the computer its session runs on alone, and only the latest: a viewer
// whose socket is backed up gets none until it has room, then the newest. What the browser shows in words (`view.state`:
// an address and a title, which a page wrote) goes to the viewers and nowhere else: never into the fleet's state, an
// event or anything the supervisor reads. The owner's hand (`view.input`) is passed on only while they hold the browser.
import type { WebSocket } from 'ws';
import { BrowserToHub, frameSession, VIEW_FRAME_KIND, VIEW_FRAME_MAX, type HubToBrowser, type HubToNode, type SessionInfo, type ViewState } from '@fleet/protocol';
import { browserHeld, VIEW_GONE, VIEW_OFFLINE, VIEW_OLD_NODE, viewRefusal } from '../rules/index.ts';

/** A viewer with more than this waiting on its socket gets no picture until it has room (the latest one then). */
export const VIEW_BEHIND_BYTES = 1024 * 1024;
/** How often a viewer that was behind is looked at again. */
const CATCH_UP_MS = 200;

/** What the relay needs of the hub (the Hub itself fits). */
export interface ViewHub {
  readonly sessions: ReadonlyMap<string, SessionInfo>;
  /** Tells when a session is gone from its computer (`session.removed`, its id). */
  readonly bus: { on(event: 'session.removed', heard: (id: string) => void): unknown };
}

interface Page { ws: WebSocket; watching: Set<string> }
/** One watched session: the computer that was told to show it, its viewers, the latest words and picture of its browser (for a viewer who comes later), and who is behind. */
interface Watch { nodeId: string; pages: Set<Page>; state: ViewState | null; frame: Buffer | null; behind: Set<Page>; timer: NodeJS.Timeout | null; offline: boolean }

export class ViewRelay {
  private readonly watches = new Map<string, Watch>();
  /** The computers whose hello says they show browsers. */
  private readonly capable = new Set<string>();

  constructor(private readonly hub: ViewHub, private readonly toNode: (nodeId: string, m: HubToNode) => boolean) {
    hub.bus.on('session.removed', (id) => this.sessionGone(id));
  }

  private readonly find = (id: string): SessionInfo | undefined => this.hub.sessions.get(id);

  /** A computer said hello: whether it shows browsers. */
  hello(nodeId: string, views: boolean): void { if (views) this.capable.add(nodeId); else this.capable.delete(nodeId); }

  /** Whether that computer gives its sessions browsers that can be watched, held and joined. */
  can(nodeId: string): boolean { return this.capable.has(nodeId); }

  /** A page's socket, the owner's (`/ws` takes their cookie alone): what it says of a browser is taken here. */
  accept(ws: WebSocket): void {
    const page: Page = { ws, watching: new Set() };
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      let raw: unknown;
      try { raw = JSON.parse(data.toString()); } catch { return; } // the terminal relay logs what cannot be read
      const p = BrowserToHub.safeParse(raw);
      if (!p.success) return;
      const m = p.data;
      if (m.t === 'view.attach') this.attach(page, m.sessionId);
      else if (m.t === 'view.detach') this.detach(page, m.sessionId);
      else if (m.t === 'view.input') this.input(page, m.sessionId, m.ev);
    });
    ws.on('close', () => { for (const id of [...page.watching]) this.detach(page, id); });
  }

  /** What a computer sent, once the hub took it: what a watched browser shows; and its sessions listed on a new link, which says it is back. */
  fromNode(nodeId: string, m: { t: string }): void {
    if (m.t === 'view.state') this.state(nodeId, m as ViewState);
    else if (m.t === 'inventory') this.nodeBack(nodeId);
  }

  /** A computer's link closed: the viewers of its sessions are told, and wait for it. */
  nodeGone(nodeId: string): void {
    for (const [id, w] of this.watches) {
      if (this.find(id)?.nodeId !== nodeId) continue;
      w.state = null; w.frame = null; w.offline = true;
      for (const page of w.pages) this.tell(page, { t: 'view.error', sessionId: id, message: VIEW_OFFLINE });
    }
  }

  /** A computer listed its sessions on a new link: it is told again which of them are watched. */
  nodeBack(nodeId: string): void {
    for (const [id, w] of this.watches) {
      if (this.find(id)?.nodeId !== nodeId) continue;
      if (!this.capable.has(nodeId)) for (const page of w.pages) this.tell(page, { t: 'view.error', sessionId: id, message: VIEW_OLD_NODE });
      else w.offline = !this.toNode(nodeId, { t: 'view.sub', sessionId: id });
    }
  }

  /** A session is gone from its computer: its viewers are told, and watch it no more; its computer is told to stop showing it. */
  sessionGone(id: string): void {
    const w = this.watches.get(id);
    if (!w) return;
    this.watches.delete(id);
    if (w.timer) clearTimeout(w.timer);
    this.toNode(w.nodeId, { t: 'view.unsub', sessionId: id });
    for (const page of w.pages) { page.watching.delete(id); this.tell(page, { t: 'view.error', sessionId: id, message: VIEW_GONE }); }
  }

  /**
   * A binary frame from the computer `nodeId`. False: no picture (a terminal's frame). A picture too large, or of a session
   * that is not that computer's, is dropped; any other goes on as it came, to each viewer with room for it.
   */
  frame(nodeId: string, raw: Buffer): boolean {
    if (raw[0] !== VIEW_FRAME_KIND) return false;
    if (raw.length > VIEW_FRAME_MAX) return true;
    const id = frameSession(raw);
    const w = id === null || this.find(id)?.nodeId !== nodeId ? undefined : this.watches.get(id);
    if (!w) return true;
    w.frame = raw;
    for (const page of w.pages) this.show(w, page);
    return true;
  }

  /** What a watched browser shows, in a page's own words: to that session's viewers, and kept for one who comes later. Never anywhere else. */
  state(nodeId: string, m: ViewState): void {
    const w = this.find(m.sessionId)?.nodeId === nodeId ? this.watches.get(m.sessionId) : undefined;
    if (!w) return;
    w.state = m;
    if (!m.open) w.frame = null;
    for (const page of w.pages) this.tell(page, m);
  }

  private tell(page: Page, m: HubToBrowser): void { if (page.ws.readyState === 1) page.ws.send(JSON.stringify(m)); }

  /** The latest picture to one viewer, unless its socket is backed up: then none is queued, and it is looked at again shortly. */
  private show(w: Watch, page: Page): void {
    if (page.ws.readyState !== 1 || !w.frame) return;
    // Sent below, it is behind no more: the look that comes later would send it the same picture again.
    w.behind.delete(page);
    if (page.ws.bufferedAmount > VIEW_BEHIND_BYTES) {
      w.behind.add(page);
      w.timer ??= setTimeout(() => { w.timer = null; for (const late of [...w.behind]) { w.behind.delete(late); if (w.pages.has(late)) this.show(w, late); } }, CATCH_UP_MS).unref();
      return;
    }
    page.ws.send(w.frame, { binary: true });
  }

  private attach(page: Page, id: string): void {
    const s = this.find(id);
    const refused = viewRefusal(s, !!s && this.capable.has(s.nodeId));
    // Judged at each ask, also from a page that watches already («Try again»): it is answered anew, with what holds now.
    if (!s || refused) { this.tell(page, { t: 'view.error', sessionId: id, message: refused ?? VIEW_GONE }); return; }
    let w = this.watches.get(id);
    const first = !w;
    if (!w) { w = { nodeId: s.nodeId, pages: new Set(), state: null, frame: null, behind: new Set(), timer: null, offline: false }; this.watches.set(id, w); }
    w.pages.add(page);
    page.watching.add(id);
    // Its computer is told at the first viewer, and again at an ask while it was not reached.
    if (first || w.offline) w.offline = !this.toNode(s.nodeId, { t: 'view.sub', sessionId: id });
    if (w.offline) { this.tell(page, { t: 'view.error', sessionId: id, message: VIEW_OFFLINE }); return; }
    // Its computer says what it shows to the first viewer; one who comes later gets the latest of both from here.
    if (w.state) this.tell(page, w.state);
    this.show(w, page);
  }

  private detach(page: Page, id: string): void {
    page.watching.delete(id);
    const w = this.watches.get(id);
    if (!w) return;
    w.pages.delete(page);
    w.behind.delete(page);
    if (w.pages.size) return;
    this.watches.delete(id);
    if (w.timer) clearTimeout(w.timer);
    // To the computer that was told to show it, whether or not the hub still knows the session.
    this.toNode(w.nodeId, { t: 'view.unsub', sessionId: id });
  }

  /** The owner's hand in the picture: passed to the session's computer only from a viewer of it, and only while the owner holds its browser. */
  private input(page: Page, id: string, ev: Extract<HubToNode, { t: 'view.input' }>['ev']): void {
    const s = this.find(id);
    if (!s || !page.watching.has(id) || !browserHeld(s, this.find)) return;
    this.toNode(s.nodeId, { t: 'view.input', sessionId: id, ev });
  }
}

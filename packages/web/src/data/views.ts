// A session's browser as the page watches it (W-2, ADR-040): who watches which session, counted, so that the hub is told
// once when the first begins (`view.attach`) and once when the last has left (`view.detach`), and again on each new
// socket. Of the pictures only the newest of each session is kept: one that comes late, or for a session nobody
// watches, is dropped. The owner's hand goes back over the same socket, and the hold over REST. ws.ts owns the socket
// and makes the one channel (`views`): this file knows no socket, so a test hands it a `send` of its own.
import type { BrowserToHub, HubToBrowser, ViewFrame, ViewInput } from '@fleet/protocol';
import { decodeViewFrame } from '@fleet/protocol/browser';
import { post } from './api.ts';

/** What a watched browser shows, as the hub says it: whether it is open, and of the tab in front the address and title. */
export interface ViewShown { open: boolean; url?: string; title?: string; tabs?: number }

export interface ViewWatcher {
  /** The newest picture. One may be left out between two (the hub drops them for a slow page): `seq` only rises. */
  onFrame(f: ViewFrame): void;
  onState(s: ViewShown): void;
  /** Why it cannot be watched, in the hub's words; null once it can again. */
  onError(message: string | null): void;
}

interface Watched { watchers: Set<ViewWatcher>; seq: number; frame: ViewFrame | null; shown: ViewShown | null; error: string | null }

export class ViewChannel {
  private readonly watched = new Map<string, Watched>();

  /** `send`: false when the message went nowhere (no socket), as the socket's own. */
  constructor(private readonly send: (msg: BrowserToHub) => boolean) {}

  /** Watches a session's browser until the function it returns is called. What is known of it already is told at once. */
  watch(sessionId: string, w: ViewWatcher): () => void {
    let at = this.watched.get(sessionId);
    if (!at) {
      at = { watchers: new Set(), seq: -1, frame: null, shown: null, error: null };
      this.watched.set(sessionId, at);
      this.send({ t: 'view.attach', sessionId });
    }
    at.watchers.add(w);
    if (at.shown) w.onState(at.shown);
    if (at.error !== null) w.onError(at.error);
    if (at.frame) w.onFrame(at.frame);
    const mine = at;
    return () => {
      if (!mine.watchers.delete(w) || mine.watchers.size || this.watched.get(sessionId) !== mine) return;
      this.watched.delete(sessionId);
      this.send({ t: 'view.detach', sessionId });
    };
  }

  /** How many watch it: for tests, and for who wonders whether the node still takes pictures. */
  watchers(sessionId: string): number { return this.watched.get(sessionId)?.watchers.size ?? 0; }

  /** A new socket is open: the hub behind it knows of no watcher, and its pictures are counted anew. */
  opened(): void {
    for (const [sessionId, at] of this.watched) { at.seq = -1; this.send({ t: 'view.attach', sessionId }); }
  }

  /** A binary frame that is no terminal's. True when it was a picture for somebody who watches. */
  frame(buf: ArrayBuffer | Uint8Array): boolean {
    const f = decodeViewFrame(buf), at = f && this.watched.get(f.sessionId);
    if (!f || !at || f.seq <= at.seq) return false;
    at.seq = f.seq;
    at.frame = f;
    if (at.error !== null) { at.error = null; for (const w of at.watchers) w.onError(null); }
    for (const w of at.watchers) w.onFrame(f);
    return true;
  }

  said(msg: Extract<HubToBrowser, { t: 'view.state' | 'view.error' }>): void {
    const at = this.watched.get(msg.sessionId);
    if (!at) return;
    if (msg.t === 'view.error') {
      // Whatever shows it next may count its pictures from the start (its computer started again while its link was down).
      at.seq = -1;
      at.error = msg.message;
      for (const w of at.watchers) w.onError(msg.message);
      return;
    }
    const { open, url, title, tabs } = msg;
    at.shown = { open, ...(url === undefined ? {} : { url }), ...(title === undefined ? {} : { title }), ...(tabs === undefined ? {} : { tabs }) };
    // A browser that closed and opens again counts its pictures from the start.
    if (!open) { at.seq = -1; at.frame = null; }
    if (at.error !== null) { at.error = null; for (const w of at.watchers) w.onError(null); }
    for (const w of at.watchers) w.onState(at.shown);
  }

  /** Asks again for a browser that could not be watched. */
  again(sessionId: string): void {
    const at = this.watched.get(sessionId);
    if (!at) return;
    at.seq = -1;
    at.error = null;
    for (const w of at.watchers) w.onError(null);
    this.send({ t: 'view.attach', sessionId });
  }

  /** The owner's hand in the picture. The node obeys it only while the owner holds that browser. False: it went nowhere. */
  input(sessionId: string, ev: ViewInput): boolean {
    return this.watched.has(sessionId) && this.send({ t: 'view.input', sessionId, ev });
  }

  /** The owner takes a session's browser, or hands it back: the hub's word on whether they hold it now. */
  hold(sessionId: string, on: boolean): Promise<{ held: boolean }> {
    return post<{ held: boolean }>(`/api/sessions/${encodeURIComponent(sessionId)}/browser/hold`, { on });
  }

  /**
   * Hands a browser back as the page itself goes away (closed, or left for another address): sent so that the browser
   * carries it out after the page is gone (`keepalive`), and nobody hears the answer. A hold it does not end ends by itself.
   */
  leaving(sessionId: string): void {
    void fetch(`/api/sessions/${encodeURIComponent(sessionId)}/browser/hold`, { method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on: false }) }).catch(() => undefined);
  }
}

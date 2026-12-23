// What the owner sends a session, and what became of it where no answer came: the network went, or the hub died or was replaced in that
// moment, and it may have been typed all the same. So each message has a mark of its own, by which it is typed once however often it is
// sent (docs/spec.md, «A message sent twice»), and the page sends it until it has an answer. It waits here meanwhile, kept in this browser
// (a phone may throw the page away), and what became of it is said once: as its answer says it, or that nobody can tell, and then it is
// back in its box. An answer to a question is answer.ts's.
import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { RpcResults } from '@fleet/protocol';
import { MARK_KEPT_MS, promptWords } from '@fleet/protocol/browser';
import { api, ApiError, unanswered } from './api.ts';
import { draftOf } from './store.ts';
import { wsManager } from './ws.ts';

/** `resent`: its answer came only as it was sent again, so the event that shows it may have come before that, or while the page had no hub. */
export type Sent = RpcResults['session.submit'] & { resent?: true };
/** One message on its way. */
export interface Sending {
  mark: string; box: string; session: string; text: string; at: number;
  /** False: not the owner's own words (a sticker), which are picked again and never put in the box. */
  own?: boolean;
  /** It was given to a hub from before marks, which types it each time: it is never sent again. */
  older?: true;
}

/** Nobody can tell whether it arrived, and it is not sent again by itself. `back`: its words are in the box again. */
export class NotKnown extends Error {
  constructor(readonly back: boolean) { super('Nobody can tell whether it arrived.'); }
}

export const TICK_MS = 250;
/** The longest pause before it is sent again. */
const PAUSE_MS = 3000;
/** Longer than the hub waits for a session's computer. What a slow network does not bring in that is given twice as long the next time, up to four times this. */
const REPLY_MS = 35_000;
/** The page's new connection, and what still comes over the one before it, are apart by less. */
const NEW_MS = 1500;
/** The hub reads no more of one request (1 MiB), and cuts the connection of a longer one without a word. */
const MOST_BYTES = 1_000_000;
/** After this long it goes in no more by itself: what the owner wants may be another thing by then. */
const LATE_MS = 600_000;

const lines = (text: string): string => `\n${text.split('\n').map(promptWords).filter(Boolean).join('\n')}\n`;
/** Whether a session took these words, by the last prompt it had: they are whole lines of it, for those that waited for its turn go in as one, one per line. */
export const reads = (prompt: string, text: string): boolean => lines(prompt).includes(lines(text));

// ------------------------------------------------------------------ what waits
const KEY = 'fleet.sending';
const isSending = (v: Partial<Sending> | null): v is Sending => [v?.mark, v?.box, v?.session, v?.text].every((x) => typeof x === 'string') && typeof v?.at === 'number';
const kept = (): Sending[] => { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown; return Array.isArray(v) ? v.filter(isSending) : []; } catch { return []; } };
const keep = (all: Sending[]): void => { try { if (all.length) localStorage.setItem(KEY, JSON.stringify(all)); else localStorage.removeItem(KEY); } catch { /* private mode */ } };

/** What of a box's words is on its way: `sending`, some wait for their first answer; `looking`, those whose answer was lost, and any sent after them. */
export interface OnItsWay { sending: boolean; looking: readonly string[] }
const NOTHING: OnItsWay = { sending: false, looking: [] };
const boxes = new Map<string, OnItsWay>();
/** In the order they were sent. */
const mine = new Map<string, Sending & { lost: boolean }>();
const watchers = new Set<() => void>();
const watch = (fn: () => void): (() => void) => { watchers.add(fn); return () => { watchers.delete(fn); }; };
function show(box: string): void {
  const all = [...mine.values()].filter((x) => x.box === box);
  boxes.set(box, { sending: all.some((x) => !x.lost), looking: all.filter((x) => x.lost).map((x) => x.text) });
  for (const fn of watchers) fn();
}
function hold(x: Sending, lost: boolean): void { mine.set(x.mark, { ...x, lost }); show(x.box); }
function letGo(x: Sending): void {
  mine.delete(x.mark);
  keep(kept().filter((k) => k.mark !== x.mark));
  show(x.box);
}
/** Whether one sent to the same session before it has no answer yet and is being sent again: this one goes after that. */
function waitsBehind(x: Sending): boolean {
  for (const m of mine.values()) {
    if (m.mark === x.mark) return false;
    if (m.lost && m.session === x.session) return true;
  }
  return false;
}

// ------------------------------------------------------------------ sending it
/** Of any page of the owner's: `crypto.randomUUID` is only there over https or on this computer. */
const newMark = (): string => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Asks the hub, for `within` at most. Given up once nothing brings an answer any more: over a network that went silent the browser would wait for
 * minutes on a connection that is dead, while the page has long had a new one. `background`: nobody just pressed Send.
 */
async function ask(x: Sending, body: object, within: number, background: boolean): Promise<Sent> {
  const cut = new AbortController(), began = Date.now();
  let away = false, live = 0;
  const watching = setInterval(() => {
    if (!wsManager.getState().connected) { away = true; live = 0; } else if (away && Date.now() - (live ||= Date.now()) >= NEW_MS) cut.abort();
    if (Date.now() - began >= within) cut.abort();
  }, TICK_MS);
  try { return await api<Sent>('POST', `/api/sessions/${encodeURIComponent(x.session)}/prompt`, body, cut.signal, background); } finally { clearInterval(watching); }
}

const notKnown = (x: Sending): NotKnown => new NotKnown(x.own !== false);

/** To a hub from before marks, which typed nothing for one with a mark: once, without it. Its answer lost, nobody can tell. */
async function askOlder(x: Sending): Promise<Sent> {
  keep(kept().map((k) => (k.mark === x.mark ? { ...k, older: true } : k))); // for a page opened anew
  try { return await ask(x, { text: x.text }, REPLY_MS, false); } catch (e) { throw unanswered(e) || (e as ApiError).status === 500 ? notKnown(x) : e; }
}

/**
 * Sends it until it has an answer that stands, which has its mark: resolves with that, throws the refusal, or NotKnown.
 * `before`: it was sent before, so that a refusal without its mark (no cookie, no hub at that address) says nothing of that time.
 */
async function deliver(x: Sending, before: boolean): Promise<Sent> {
  for (let pause = TICK_MS, within = REPLY_MS; ; pause = Math.min(PAUSE_MS, 2 * pause), within = Math.min(4 * REPLY_MS, 2 * within)) {
    if (before || waitsBehind(x)) {
      hold(x, true);
      await sleep(pause);
      while (!wsManager.getState().connected || waitsBehind(x)) await sleep(TICK_MS);
    }
    const age = Date.now() - x.at, late = age >= LATE_MS;
    if (x.older || age >= MARK_KEPT_MS) throw notKnown(x); // no hub can tell by its mark
    try {
      const r = await ask(x, { mark: x.mark, words: x.text, ...(late ? { late } : {}) }, within, before);
      return before ? { ...r, resent: true } : r;
    } catch (e) {
      const { status = 0, body } = e instanceof ApiError ? e : {}, says = (body ?? {}) as { mark?: string; unknown?: boolean };
      if (says.mark === x.mark) throw says.unknown ? notKnown(x) : e;
      if (status === 400) { if (before) throw notKnown(x); return await askOlder(x); }
      // Refused before anybody was asked: no cookie, say. 507: it could not be written down, so it was not sent.
      if (!before && !unanswered(e) && (status < 500 || status === 507)) throw e;
      if (late && !unanswered(e) && status >= 500) throw notKnown(x); // the hub cannot tell, and will not
    }
    before = true;
  }
}

/**
 * Sends what was written in `box` to `session`. Resolves with what the hub says, however often it had to be asked. Throws when it was not taken:
 * refused or never sent (its caller puts the words back), or NotKnown (they are back). `own`: Sending.own.
 */
export async function sendPrompt(box: string, session: string, text: string, own = true): Promise<Sent> {
  const st = wsManager.getState(), s = st.sessions.find((v) => v.id === session);
  if (!st.connected) throw new Error('Fleet is out of reach: nothing was sent.');
  if (new TextEncoder().encode(JSON.stringify(text)).length > MOST_BYTES) throw new Error('This is too long for one message: a megabyte at most.');
  const x: Sending = { mark: newMark(), box, session, text, at: Date.now(), own };
  // A login's code is written nowhere (P-3).
  if (s?.role !== 'login' && s?.state !== 'gate') keep([...kept(), x]);
  hold(x, false);
  try { return await deliver(x, false); } catch (e) { giveBack(x, e); throw e; } finally { letGo(x); }
}
/** Its words, of which nobody can tell whether they arrived, are back in the box, and said to be that. */
function giveBack(x: Sending, e: unknown): void { if (e instanceof NotKnown && e.back) draftOf(x.box).putBack(x.text, true); }

/** Who draws a box and hears what became of the words a page before this one sent from it: taken, as `sendPrompt` would have said it, or not, as it would have thrown it. */
export interface Hears { taken(text: string, r: Sent, session: string): void; failed(e: unknown): void }

/**
 * Takes up what a page before this one sent from this box and never heard of: what became of it is told as if that page had been this one.
 * That page may be another tab, which still waits for its answer: once it had it, this one says nothing.
 */
function takeUp(box: string, hears: () => Hears | undefined): void {
  for (const x of kept()) {
    if (x.box !== box || mine.has(x.mark)) continue;
    hold(x, true);
    void deliver(x, true).then((r) => { if (told(x)) hears()?.taken(x.text, r, x.session); }, (e: unknown) => {
      if (!told(x)) return;
      if (e instanceof NotKnown) giveBack(x, e); else if (x.own !== false) draftOf(box).putBack(x.text);
      hears()?.failed(e);
    });
  }
}
/** Lets it go. Whether this page is the one to tell what became of it. */
function told(x: Sending): boolean {
  const is = kept().some((k) => k.mark === x.mark);
  letGo(x);
  return is;
}

/** What of this box's words is on its way, those of a page before this one too. */
export function useOnItsWay(box: string, hears?: Hears): OnItsWay {
  const now = useRef(hears);
  now.current = hears;
  useEffect(() => { if (box) takeUp(box, () => now.current); }, [box]);
  return useSyncExternalStore(watch, () => boxes.get(box) ?? NOTHING);
}

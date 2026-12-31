// What the owner sends a session, and what became of it where no answer came: the network went, or the hub died or was replaced in that
// moment, and it may have been typed all the same. So each message has a mark of its own, by which it is typed once however often it is
// sent (docs/spec.md, «A message sent twice»), and the page sends it until it has an answer. It waits here meanwhile, kept in this browser
// (a phone may throw the page away: the next one goes on with it, whatever it opens on), and what became of it is said once, on its box
// or, where that is not on screen, in a toast: as its answer says it, or that nobody can tell, and then it is back in its box. An answer to
// a question is answer.ts's.
import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { RpcResults, SessionInfo } from '@fleet/protocol';
import { MARK_KEPT_MS, MARK_LATE_MS, picturesText, promptWords, withoutPictures } from '@fleet/protocol/browser';
import { api, ApiError, errorText, unanswered } from './api.ts';
import { sessionName } from './name.ts';
import { trayOf, type Attached } from './pictures.ts';
import { isThere, sleep, TICK_MS } from './reach.ts';
import { draftOf, ui } from './store.ts';
import { sumOf } from './sum.ts';
import { wsManager } from './ws.ts';

/**
 * `resent`: its answer came only as it was sent again, so the event that shows it may have come before that, or while the page had no hub.
 * One of these that was `queued` then, and by now waits no more, is `accepted`. `after`, `had`: Sending's.
 */
export type Sent = RpcResults['session.submit'] & { resent?: true } & Pick<Sending, 'after' | 'had'>;
/** One message on its way. */
export interface Sending {
  mark: string; box: string; session: string; text: string; at: number;
  /** Those that go with it, on its session's computer by now (pictures.ts); its words can be none then. */
  pictures?: Attached[];
  /** False: not the owner's own words (a sticker), which are picked again and never put in the box. */
  own?: boolean;
  /** It was given to a hub from before marks, which types it each time: it is never sent again. */
  older?: true;
  /** The newest event this page had as it was sent, of any session: only one after that can show it. */
  after?: number;
  /** Of images alone: which prompt its session had last as they were sent (sum.ts). */
  had?: string;
}

/** Nobody can tell whether it arrived, and it is not sent again by itself. `back`: its words are in the box again. */
export class NotKnown extends Error {
  constructor(readonly back: boolean) { super('Nobody can tell whether it arrived.'); }
}

/** The longest pause before it is sent again. */
const PAUSE_MS = 3000;
/** Longer than the hub waits for a session's computer. What a slow network does not bring in that is given twice as long the next time, up to four times this. */
const REPLY_MS = 35_000;
/** And with pictures, which its computer types in two parts (hub api/marks.ts). */
const REPLY_PICTURES_MS = 60_000;
/** The page's new connection, and what still comes over the one before it, are apart by less. */
const NEW_MS = 1500;
/** The hub reads no more of one request (1 MiB), and cuts the connection of a longer one without a word. */
const MOST_BYTES = 1_000_000;
/** Of one that was cut, which is back in the box. */
const MOVING = 'The session was moving to another account, so this does not count as sent.';
export const CUT = `${MOVING} It is back in the box: send it again once it has moved.`;
/** The same where they are back elsewhere. */
export const CUT_ELSEWHERE = `${MOVING} Send it again once it has moved.`;
/** Why the owner's words are theirs to send again, or null: a move took them away, or they are not in its prompt box and `reason` says why (protocol messages.ts). */
export const goesBack = (r: Sent): string | null => (r.cut ? CUT : (!r.accepted && !r.queued && r.reason) || null);
/** Typed, though no prompt of its. */
export const NOT_TAKEN = 'It was typed in, but nothing says Claude took it: look at the terminal before you send it again.';
/** Of words that are back in the box. */
export const NOBODY_KNOWS = 'Nobody can tell whether this arrived: it is back in the box. Look at the terminal before you send it again.';

const lines = (text: string): string => `\n${text.split('\n').map(promptWords).filter(Boolean).join('\n')}\n`;
/** Whether a session took these words, by the last prompt it had: they are whole lines of it, for those that waited for its turn go in as one, one per line. */
export const reads = (prompt: string, text: string): boolean => lines(prompt).includes(lines(text));

/**
 * The same of a message, whose words can be none. Pictures alone look like any others, those of the prompt before them too: they are read once
 * their session took a prompt since they were sent that has as many. That is its last one (`prompt`), where that is another one than it `had` then; or, where the two look the same or
 * others came since, the one of an event `after` that. By events alone it would not be known: a page that connects again gets the newest of them, of all sessions, and maybe not that one.
 */
export function readsIt(prompt: string, x: Pick<Sending, 'session' | 'text' | 'after' | 'had'> & { pictures?: readonly unknown[] }): boolean {
  if (x.text.trim()) return reads(prompt, x.text);
  const asMany = (p: string) => withoutPictures(p).pictures >= (x.pictures?.length ?? 1);
  if (x.had !== undefined && asMany(prompt) && sumOf(prompt) !== x.had) return true;
  return wsManager.getState().events.some((e) => e.kind === 'hook.UserPromptSubmit' && e.sessionId === x.session && e.id > (x.after ?? 0) && typeof e.data.prompt === 'string' && asMany(e.data.prompt));
}
/** A message in a few words: what was written, or how many images it was. */
export const saidOf = (x: { text: string; pictures?: readonly unknown[] }): string => [x.pictures?.length ? picturesText(x.pictures.length) : '', x.text.trim() && `«${x.text}»`].filter(Boolean).join(' and ');

// ------------------------------------------------------------------ what waits
/** Those with pictures wait under a key of their own. A page from before pictures, there again after a rollback, reads the first alone, and would send the words of one without them. */
const KEY = 'fleet.sending', KEY_PICTURES = 'fleet.sending.pictures';
const isSending = (v: Partial<Sending> | null): v is Sending => [v?.mark, v?.box, v?.session, v?.text].every((x) => typeof x === 'string') && typeof v?.at === 'number';
const read = (key: string): Sending[] => { try { const v = JSON.parse(localStorage.getItem(key) ?? '[]') as unknown; return Array.isArray(v) ? v.filter(isSending) : []; } catch { return []; } };
const write = (key: string, all: Sending[]): void => { try { if (all.length) localStorage.setItem(key, JSON.stringify(all)); else localStorage.removeItem(key); } catch { /* private mode */ } };
/** Two lists as one, as they were sent; each keeps its own order, also where the clock was set back in between. */
function inOrder(a: Sending[], b: Sending[]): Sending[] {
  const all: Sending[] = [];
  for (let i = 0, j = 0; i < a.length || j < b.length;) all.push(j === b.length || (i < a.length && a[i].at <= b[j].at) ? a[i++] : b[j++]);
  return all;
}
const kept = (): Sending[] => inOrder(read(KEY), read(KEY_PICTURES));
const keep = (all: Sending[]): void => { for (const key of [KEY, KEY_PICTURES]) write(key, all.filter((x) => !!x.pictures?.length === (key === KEY_PICTURES))); };

/** What of a box's words is on its way: `sending`, some wait for their first answer; `looking`, those whose answer was lost, and any sent after them. */
export interface OnItsWay { sending: boolean; looking: readonly Pick<Sending, 'text' | 'pictures' | 'after' | 'at'>[] }
const NOTHING: OnItsWay = { sending: false, looking: [] };
const boxes = new Map<string, OnItsWay>();
/** In the order they were sent. */
const mine = new Map<string, Sending & { lost: boolean }>();
const watchers = new Set<() => void>();
const watch = (fn: () => void): (() => void) => { watchers.add(fn); return () => { watchers.delete(fn); }; };
function show(box: string): void {
  const all = [...mine.values()].filter((x) => x.box === box);
  boxes.set(box, { sending: all.some((x) => !x.lost), looking: all.filter((x) => x.lost) });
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
/** An id of this page's own, a message's or a start's (new-session/start.ts), by which the hub does it once. The page may be served by plain http inside the VPN, where a browser has no `crypto.randomUUID`. */
export const newMark = (): string => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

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
/** Its session, if this page has it. */
const sessionOf = (id: string) => wsManager.getState().sessions.find((v) => v.id === id);
/** What it answers as it is sent again is what became of it then: queued, it was read since unless its session still works, or asks, and took other words last. */
function late(x: Sending, r: Sent): Sent {
  const s = sessionOf(x.session), waits = (s?.state === 'busy' || s?.state === 'awaiting-permission') && !readsIt(s.lastPrompt ?? '', x);
  return { ...r, ...(r.queued && !waits ? { accepted: true, queued: undefined } : {}), resent: true };
}

/** To a hub from before marks, which typed nothing for one with a mark: once, without it. Its answer lost, nobody can tell. */
async function askOlder(x: Sending): Promise<Sent> {
  keep(kept().map((k) => (k.mark === x.mark ? { ...k, older: true } : k))); // for a page opened anew
  try { return await ask(x, { text: x.text }, REPLY_MS, false); } catch (e) { throw unanswered(e) || (e as ApiError).status === 500 ? notKnown(x) : e; }
}

/**
 * Sends it until it has an answer that stands, which has its mark: resolves with that, throws the refusal, or NotKnown.
 * `before`: it was sent before, so that an answer without its mark (no cookie, no hub at that address) says nothing of that time.
 */
async function deliver(x: Sending, before: boolean): Promise<Sent> {
  const own = x.pictures?.length ? { pictures: x.pictures.map((p) => p.id), ...(x.text.trim() ? { caption: x.text } : {}) } : { words: x.text };
  for (let pause = TICK_MS, within = x.pictures?.length ? REPLY_PICTURES_MS : REPLY_MS; ; pause = Math.min(PAUSE_MS, 2 * pause), within = Math.min(4 * REPLY_MS, 2 * within)) {
    if (before || waitsBehind(x)) {
      hold(x, true);
      await sleep(pause);
      while (!isThere() || waitsBehind(x)) await sleep(TICK_MS);
    }
    const age = Math.max(0, Date.now() - x.at);
    if (x.older || age >= MARK_KEPT_MS) throw notKnown(x); // no hub can tell by its mark
    try {
      const r = await ask(x, { mark: x.mark, ...own, age }, within, before);
      if ((r as { mark?: string } | null)?.mark === x.mark) return { ...(before ? late(x, r) : r), after: x.after, had: x.had };
      if (age >= MARK_LATE_MS) throw notKnown(x); // some other page's, in the hub's place
    } catch (e) {
      if (e instanceof NotKnown) throw e;
      const { status = 0, body } = e instanceof ApiError ? e : {}, says = (body ?? {}) as { mark?: string; unknown?: boolean };
      if (says.mark === x.mark) throw says.unknown ? notKnown(x) : e;
      if (status === 400) { if (before) throw notKnown(x); if (x.pictures?.length) throw new Error('Fleet itself is too old to take images: update it, then send this again.'); return await askOlder(x); }
      // Refused before anybody was asked: no cookie, say. 507: it could not be written down, so it was not sent.
      if (!before && !unanswered(e) && (status < 500 || status === 507)) throw e;
      if (age >= MARK_LATE_MS && !unanswered(e) && status !== 401) throw notKnown(x); // the hub cannot tell, and will not
    }
    before = true;
  }
}

/**
 * Sends what was written in `box` to `session`. Resolves with what the hub says, however often it had to be asked. Throws when it was not taken:
 * refused or never sent (its caller puts the words back), or NotKnown (they are back). `own`: Sending.own.
 */
export async function sendPrompt(box: string, session: string, text: string, own = true, pictures: Attached[] = []): Promise<Sent> {
  if (!wsManager.getState().connected) throw new Error('Fleet is out of reach: nothing was sent.');
  if (new TextEncoder().encode(JSON.stringify(text)).length > MOST_BYTES) throw new Error('This is too long for one message: a megabyte at most.');
  const x: Sending = { mark: newMark(), box, session, text, ...(pictures.length ? { pictures } : {}), at: Date.now(), own, after: wsManager.getState().events.at(-1)?.id ?? 0, ...(text.trim() ? {} : { had: sumOf(sessionOf(session)?.lastPrompt ?? '') }) };
  if (!isCode(sessionOf(session))) keep([...kept(), x]);
  hold(x, false);
  try { return await deliver(x, false); } catch (e) { giveBack(x, e); throw e; } finally { letGo(x); }
}
/** What is written to a session that is being logged in may be the login's code, which is written nowhere (P-3), nor shown again. */
const isCode = (s: SessionInfo | undefined): boolean => s?.role === 'login' || s?.state === 'gate';
/** Its words, of which nobody can tell whether they arrived, are back in the box, and said to be that. */
function giveBack(x: Sending, e: unknown): void { if (e instanceof NotKnown && e.back) putBack(x, null); }
/** Its words and its pictures, with why (null: nobody can tell whether they arrived): said once, of the words where it has some. */
function putBack(x: Pick<Sending, 'box' | 'text' | 'pictures'>, why: string | null): void {
  if (x.text.trim() || !x.pictures?.length) draftOf(x.box).putBack(x.text, why);
  if (x.pictures?.length) trayOf(x.box).putBack(x.pictures, x.text.trim() ? null : why ?? NOBODY_KNOWS);
}

// ------------------------------------------------------------------ saying what became of it
/** Who draws a box, and says there what became of the words sent from it. `failed`: they are back in it by then, and its draft has why (store.ts). */
export interface Hears { taken(text: string, r: Sent, session: string, pictures: readonly Attached[]): void; failed(e: unknown): void }
const drawn = new Map<string, Array<{ current: Hears }>>();
/** The newest who draws its box; nobody does, a toast that names the session. `code`: isCode. */
const saysOf = (x: Pick<Sending, 'box' | 'session' | 'text' | 'pictures' | 'own'>, code = false): Hears => drawn.get(x.box)?.at(-1)?.current ?? inToast(x, code);
const MOST_SAID = 200;
function inToast(x: Pick<Sending, 'session' | 'text' | 'pictures' | 'own'>, code: boolean): Hears {
  const s = sessionOf(x.session), name = s ? sessionName(s) : 'a session that is gone', own = x.own !== false;
  const words = code ? [] : [saidOf({ ...x, text: x.text.length > MOST_SAID ? `${x.text.slice(0, MOST_SAID)}…` : x.text })], back = s && own ? ' and is back in its box' : '', look = 'Look at what it does before you send it again.';
  return {
    taken: (_, r) => { if (!r.accepted && !r.queued && !code) ui.toast('warn', `Nothing says that ${name} took your message`, [...words, look].join(': ')); },
    failed: (e) => {
      if (e instanceof NotKnown) ui.toast('err', `Your message to ${name} may have arrived or not${back}`, [...words, look].join(': '));
      else ui.toast('err', `Your message to ${name} was not sent${back}`, [...words, errorText(e)].join(': '));
    },
  };
}

/** Sends as `sendPrompt` does what was written in the box of a session's page, and says what became of it there, or in a toast: the owner may have left that page. */
export async function sendFrom(s: SessionInfo, text: string, pictures: Attached[] = []): Promise<void> {
  const x = { box: s.id, session: s.id, text, pictures }, code = isCode(s);
  try { settle(x, await sendPrompt(s.id, s.id, text, true, pictures), code); } catch (e) { failed(x, e, code); }
}
function settle(x: Pick<Sending, 'box' | 'session' | 'text' | 'pictures' | 'own'>, r: Sent, code = false): void {
  const back = goesBack(r);
  if (back && !code && x.own !== false) failed(x, new Error(back)); else saysOf(x, code).taken(x.text, r, x.session, x.pictures ?? []);
}
function failed(x: Pick<Sending, 'box' | 'session' | 'text' | 'pictures' | 'own'>, e: unknown, code = false): void {
  if (!(e instanceof NotKnown) && x.own !== false) putBack(x, errorText(e));
  saysOf(x, code).failed(e);
}

/**
 * Takes up what a page before this one sent and never heard of, as this one starts and as a box is drawn: what became of it is said as if that page
 * had been this one. That page may be another tab, which still waits for its answer: once it had it, this one says nothing.
 */
export function takeUp(): void {
  for (const x of kept()) {
    if (mine.has(x.mark)) continue;
    hold(x, true);
    // Both may have it at once: the one that sent it goes first.
    void deliver(x, true).finally(() => sleep(TICK_MS)).then((r) => { if (told(x)) settle(x, r); }, (e: unknown) => { if (told(x)) { giveBack(x, e); failed(x, e); } });
  }
}
/** Lets it go. Whether this page is the one to tell what became of it. */
function told(x: Sending): boolean {
  const is = kept().some((k) => k.mark === x.mark);
  letGo(x);
  return is;
}

/** What of this box's words is on its way, those of a page before this one too. `hears`: from who draws the box itself. */
export function useOnItsWay(box: string, hears?: Hears): OnItsWay {
  const now = useRef(hears);
  now.current = hears;
  useEffect(() => {
    const me = now as { current: Hears };
    if (hears) drawn.set(box, [...(drawn.get(box) ?? []), me]);
    takeUp();
    return () => { drawn.set(box, (drawn.get(box) ?? []).filter((d) => d !== me)); };
  }, [box]);
  return useSyncExternalStore(watch, () => boxes.get(box) ?? NOTHING);
}

// What the owner sent and nothing came back for: the network went, or the hub died or was replaced in that moment. It may have been
// done all the same, so nothing is said of it until the page has the hub again and can know. A message waits here, kept in this
// browser (a phone may throw the page away meanwhile), until the hub's records or its session say that it was read, or nothing can come of
// it any more: then it is back in its box, once. What cannot be told is in docs/spec.md, «What became of a prompt whose answer was lost».
// An answer to a question is answer.ts's.
import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { FleetEvent, RpcResults, SessionInfo } from '@fleet/protocol';
import { promptWords } from '@fleet/protocol/browser';
import { api, ApiError, get, unanswered } from './api.ts';
import { draftOf } from './store.ts';
import { wsManager, type StoreState } from './ws.ts';

/** What its reply says, or would have. `unrecorded`: read, but the hub's record of that is lost, so no conversation shows it. */
export type Sent = RpcResults['session.submit'] & { unrecorded?: true };
/** One message on its way. `after`: the newest event the page had as it went (the hub numbers them all in one row): what became of it is recorded later. */
export interface Sending {
  id: string; box: string; session: string; text: string; after: number; at: number;
  /** The last prompt its session had taken held these words already; it had nothing to do as they went. */
  again: boolean; rested: boolean;
  /**
   * The same words sent before it. Still on their way: of how many the page knows no record yet, and how many of those were not read. In Claude
   * Code's queue: `queued`, missing where the page's events do not reach back far enough to tell. What comes of them first is theirs.
   */
  ahead?: { unwritten: number; unread: number; queued?: number };
  /** False: not the owner's own words (a sticker), which are picked again and never put in the box. */
  own?: boolean;
}

/** Nothing says that it arrived, and nothing can any more. `back`: its words are in the box again. */
export class NotArrived extends Error {
  constructor(readonly back: boolean) { super('No answer came back.'); }
}

export const TICK_MS = 250;
/** A page that looks this much later than it meant to slept meanwhile, in a pocket: what it knew is old. Longer than the hub may take to answer it, and than a dead socket takes to be found out (ws.ts). */
export const SLEPT_MS = 6000;
/** How long a session has to have had nothing to do, and how long after the reply was lost: what it was given shows in less. */
const REST_MS = 1500;
const LOST_MS = 3000;
/** A hub that lives, and whose link to the session's computer held, has written down by then what became of any prompt it was given (it waits 30 s for the computer). */
const RECORDED_MS = 35_000;
/** A session the hub does not name after this long is gone, and not only its computer slow to come back. */
const MISSED_MS = 10_000;
/** Claude Code takes what waits in its queue as a turn ends, all of it or one after another: once its session had nothing to do for this long, nothing waits there. */
const DRAINED_MS = 5000;
/** How many of its session's newest events are read: the last ones, and all that are looked through where those do not tell. */
const NEAR = 400, FAR = 4000;
/** For how long the first try to read them is waited for, and the last: each has twice as long as the one before, for what a slow network does not bring in time it would only begin to bring again. */
const FIRST_TRY_MS = 5000, LAST_TRY_MS = 40_000;

// ------------------------------------------------------------------ what the hub's records say
/** The node passes on a prompt's first 2000 characters, which may end in the middle of a word or of a long paste's mark. */
const PROMPT_CAP = 2000, TORN = 40;

/** How often a session read these words in this prompt: they are whole lines of it, for prompts that waited for its turn go in as one, one per line. */
function timesRead(prompt: string, text: string): number {
  const words = promptWords(text), lines = prompt.split('\n').map(promptWords).filter(Boolean), cut = prompt.length === PROMPT_CAP;
  let times = 0;
  if (!words) return times;
  for (let first = 0; first < lines.length; first++) {
    // One line after another, for as long as they are what comes next of the words: a paste may have thousands.
    for (let n = first, at = 0; n < lines.length; n++) {
      const line = lines[n], end = at + line.length;
      if (cut && n === lines.length - 1 && end > TORN && words.startsWith(line.slice(0, -TORN), at)) return times + 1;
      if (!words.startsWith(line, at) || (end < words.length && words[end] !== ' ')) break;
      if (end === words.length) { times++; first = n; break; }
      at = end + 1;
    }
  }
  return times;
}
export const reads = (prompt: string, text: string): boolean => timesRead(prompt, text) > 0;

const readIn = (e: FleetEvent, text: string): number => (e.kind === 'hook.UserPromptSubmit' ? timesRead(String(e.data.prompt ?? ''), text) : 0);
/** The hub's record of these words of the owner's. What was sent to a login or at a setup screen is written down without them (P-3). */
const records = (e: FleetEvent, text: string): boolean =>
  e.kind === 'audit.prompt' && e.actor === 'human' && (e.data.text === undefined || e.data.text === text.slice(0, PROMPT_CAP));

/** Typed, and as it was written down Claude had not read it: it stood in Claude Code's queue. */
const queues = (e: FleetEvent, text: string): boolean => records(e, text) && e.data.text !== undefined && e.data.refused === undefined && e.data.accepted !== true;

/**
 * By these events: how many of the same words, sent before, wait in Claude Code's queue, and how often its session has read these since they went
 * beyond those that waited. A queue ends with its process, and is empty once its session has had nothing to do. No other turn says so, for it may
 * be of one that waited before them; nor does a SessionStart, which comes at a compaction in the middle of a turn too, and after what was typed as
 * Claude Code started. `sure`: they reach back to where the queue was empty, or the page knew it as they went.
 */
function counted(x: Words, events: readonly FleetEvent[]): { queued: number; read: number; sure: boolean } {
  const told = x.rested ? 0 : x.ahead?.queued;
  let queued = told ?? 0, read = 0, sure = told !== undefined, idleAt = NaN;
  for (const e of events) {
    const later = e.id > x.after, to = e.kind === 'session.state' ? e.data.to : null;
    if (!later && told !== undefined) continue;
    if (e.kind === 'session.started' || e.kind === 'session.exited' || (to !== null && to !== 'idle' && Date.parse(e.at) - idleAt >= DRAINED_MS)) { queued = 0; sure ||= read === 0; }
    if (to !== null) idleAt = to === 'idle' ? Date.parse(e.at) : NaN;
    const times = readIn(e, x.text), theirs = Math.min(queued, times);
    queued -= theirs;
    if (later) read += times - theirs; else if (queues(e, x.text)) queued++;
  }
  return { queued, read, sure };
}

/** The hub's word on it: taken (as its reply would have said), or refused with nothing typed (`record`: where it wrote that down). */
export type Became = Sent | { refused: string; record: number };

type Words = Pick<Sending, 'text' | 'after' | 'again' | 'rested' | 'ahead'>;
/** What the events there are hold: all of its session's `since` it went; and all before it that may have left the same words in Claude Code's `queue`. */
export interface Known { since: boolean; queue: boolean }

/**
 * Whether its session says that these words are what it took last, more often than the `first` of them that were sent before. A hub that dies
 * takes with it what it had only just heard, the record of a prompt too, and its computer sends that no second time. Words it had taken
 * before as well count once a turn it had not begun has run.
 */
function tookLast(x: Words, first: number, events: readonly FleetEvent[], s: SessionInfo | undefined): boolean {
  if (!s?.lastPrompt || timesRead(s.lastPrompt, x.text) <= first) return false;
  const last = events.findLast((e) => e.id > x.after && e.kind === 'hook.UserPromptSubmit');
  if (last?.data.prompt === s.lastPrompt.slice(0, PROMPT_CAP)) return false; // the record of it is there, and was counted
  return !x.again || (x.rested && (s.state === 'busy' || events.some((e) => e.id > x.after && e.kind === 'hook.Stop')));
}

/**
 * What became of it by these events of its session (each once, oldest first, those from before it too), and the session as it is now, or null
 * while they say nothing, or it takes more of them than are `known` to say whose it is. Read counts before anything else that is written down.
 * Of the same words sent several times each read, and each record, is of one: the first of them is of the first that was sent.
 */
export function becameOf(x: Words, events: readonly FleetEvent[], s?: SessionInfo, known: Known = { since: true, queue: true }): Became | null {
  const { queued, read, sure } = counted(x, events), { unwritten, unread } = x.ahead ?? { unwritten: 0, unread: 0 };
  const written = events.filter((e) => e.id > x.after && records(e, x.text)), mine = known.since ? written.at(unwritten) : undefined;
  const others = Math.max(0, unread - written.slice(0, unwritten).filter((e) => e.data.refused !== undefined).length), whose = sure || known.queue;
  if (whose && read > others) return { accepted: true };
  if (typeof mine?.data.refused === 'string') return { refused: mine.data.refused, record: mine.id };
  if (whose && tookLast(x, queued + Math.max(0, others - read), events, s)) return { accepted: true, unrecorded: true };
  if (!mine) return null;
  return { accepted: mine.data.accepted === true || mine.data.login === true, ...(mine.data.queued === true ? { queued: true } : {}) };
}

/** Whether the hub that was given it is still the one that would write it down, and its link to that computer never broke: both show as the computer coming (back) to the hub. */
const linkHeld = (events: readonly FleetEvent[], nodeId: string, after: number): boolean =>
  events.length > 0 && events[0].id <= after + 1 && !events.some((e) => e.kind === 'node.connected' && e.nodeId === nodeId && e.id > after);

/**
 * Whether nothing can come any more of a message no record tells of. `lostFor`, `liveFor`, `restsFor`: for how long its reply is lost, the page
 * has had the hub again, and its session has had nothing to do. While the session works, the words may stand in Claude Code's queue.
 */
export function isOver(x: Pick<Sending, 'session' | 'after'>, st: StoreState, lostFor: number, liveFor: number, restsFor: number): boolean {
  const s = st.sessions.find((v) => v.id === x.session);
  if (!s) return liveFor >= MISSED_MS;
  if (s.state === 'exited') return true;
  if (lostFor >= LOST_MS && restsFor >= REST_MS) return true;
  return lostFor >= RECORDED_MS && liveFor >= SLEPT_MS && here(st, x.session) && linkHeld(st.events, s.nodeId, x.after);
}
const here = (st: StoreState, session: string): boolean => { const s = st.sessions.find((v) => v.id === session); return !!s && st.nodes.some((n) => n.id === s.nodeId && n.online); };
const rests = (st: StoreState, session: string): boolean => here(st, session) && ['idle', 'limited'].includes(st.sessions.find((v) => v.id === session)!.state);

// ------------------------------------------------------------------ what waits
const KEY = 'fleet.sending';
const kept = (): Sending[] => { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown; return Array.isArray(v) ? v as Sending[] : []; } catch { return []; } };
const keep = (all: Sending[]): void => { try { if (all.length) localStorage.setItem(KEY, JSON.stringify(all)); else localStorage.removeItem(KEY); } catch { /* private mode */ } };

/** What of a box's words is on its way: `sending`, some wait for their answer; `looking`, those whose answer was lost. */
export interface OnItsWay { sending: boolean; looking: readonly string[] }
const NOTHING: OnItsWay = { sending: false, looking: [] };
const boxes = new Map<string, OnItsWay>();
const mine = new Map<string, Sending & { lost: boolean }>();
const watchers = new Set<() => void>();
const watch = (fn: () => void): (() => void) => { watchers.add(fn); return () => { watchers.delete(fn); }; };
function show(box: string): void {
  const all = [...mine.values()].filter((x) => x.box === box);
  boxes.set(box, { sending: all.some((x) => !x.lost), looking: all.filter((x) => x.lost).map((x) => x.text) });
  for (const fn of watchers) fn();
}
function hold(x: Sending, lost: boolean): void { mine.set(x.id, { ...x, lost }); show(x.box); }
function letGo(x: Sending): void {
  mine.delete(x.id);
  keep(kept().filter((k) => k.id !== x.id));
  show(x.box);
}

/** Those the hub answered and wrote down, and when (`at`), for as long as the page may not have heard of the record: its socket can have died while requests still get through, which it finds out in less than this. */
let answered: Sending[] = [];
const UNHEARD_MS = 35_000;
const wasAnswered = (x: Sending): void => { answered.push({ ...x, at: Date.now() }); };

/** `Sending.ahead` for these words, by the events the page has as they go. */
function aheadOf(session: string, text: string, rested: boolean, events: readonly FleetEvent[]): Sending['ahead'] {
  const ago = (x: Sending) => Date.now() - x.at;
  answered = answered.filter((x) => ago(x) >= 0 && ago(x) < UNHEARD_MS && (events[0]?.id ?? 0) <= x.after + 1); // events that begin later are those of a new socket
  const same = [...new Map([...kept(), ...mine.values(), ...answered].map((x) => [x.id, x])).values()].filter((x) => x.session === session && x.text === text);
  const since = Math.min(...same.map((x) => x.after)), its = events.filter((e) => e.sessionId === session), later = its.filter((e) => e.id > since);
  const unwritten = Math.max(0, same.length - later.filter((e) => records(e, text)).length);
  const { queued, sure } = counted({ text, after: Infinity, again: false, rested }, its);
  return { unwritten, unread: Math.max(0, unwritten - later.reduce((n, e) => n + readIn(e, text), 0)), ...(sure ? { queued } : {}) };
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * The hub's reply. Given up once nothing brings it any more: over a network that went silent the browser would wait for minutes on a
 * connection that is dead, while the page has long had a new one.
 */
async function reply(x: Sending): Promise<Sent> {
  const cut = new AbortController();
  let away = false, live = 0;
  const watching = setInterval(() => {
    if (!wsManager.getState().connected) { away = true; live = 0; } else if (away && Date.now() - (live ||= Date.now()) >= REST_MS) cut.abort();
    if (Date.now() - x.at >= RECORDED_MS) cut.abort();
  }, TICK_MS);
  try { return await api<Sent>('POST', `/api/sessions/${encodeURIComponent(x.session)}/prompt`, { text: x.text }, cut.signal); } finally { clearInterval(watching); }
}

interface Look { became: Became | null; /** For how long the page has known all of it, and its session has had nothing to do. */ liveFor: number; restsFor: number }
const NOT_KNOWN: Look = { became: null, liveFor: 0, restsFor: 0 };

/**
 * Looks what became of it, each time it is asked: in what comes over the hub's socket, and in the hub's records, read beside that once for each
 * connection and after each sleep of the page. More than the last of these are read only where those do not reach back to when it went, or to
 * where the same words cannot have waited. What a slow network never brings holds up only what it takes to say that nothing came of it.
 */
function looker(x: Sending): () => Look {
  let read: FleetEvent[] | null = null, whole = false, live = 0, rest = 0, last = Date.now(), within = FIRST_TRY_MS, asking: AbortController | null = null;
  const stop = () => { asking?.abort(); asking = null; };
  const away = () => { stop(); read = null; whole = false; live = rest = 0; within = FIRST_TRY_MS; return NOT_KNOWN; };
  const ask = async (limit: number): Promise<void> => {
    if (asking || within > LAST_TRY_MS) return;
    const cut = asking = new AbortController(), late = setTimeout(() => cut.abort(), within);
    const events = await get<{ events?: FleetEvent[] }>(`/api/sessions/${encodeURIComponent(x.session)}/events?limit=${limit}`, cut.signal)
      .then((r) => r.events ?? [], (e: unknown) => (e instanceof ApiError && e.status === 404 ? [] : null)); // 404: removed from the list
    clearTimeout(late);
    if (asking !== cut) return; // the page was away since, or knows
    asking = null;
    if (events) { read = events; whole = events.length < limit || limit === FAR; } else if (cut.signal.aborted) within *= 2;
  };
  return () => {
    const st = wsManager.getState(), now = Date.now(), slept = now - last > SLEPT_MS;
    last = now;
    if (slept) away();
    if (!st.connected || !st.loaded) return away();
    const s = st.sessions.find((v) => v.id === x.session), until = read?.at(-1)?.id ?? 0;
    const events = [...(read ?? []), ...st.events.filter((e) => e.sessionId === x.session && e.id > until)];
    const since = read ? whole || read[0].id <= x.after : st.events.length > 0 && st.events[0].id <= x.after + 1;
    const became = becameOf(x, events, s, { since, queue: whole || within > LAST_TRY_MS });
    if (became) { stop(); return { ...NOT_KNOWN, became }; }
    if (!read) { void ask(NEAR); return NOT_KNOWN; }
    if (!whole && (!since || becameOf(x, events, s))) { void ask(FAR); return NOT_KNOWN; }
    live ||= now;
    rest = rests(st, x.session) ? rest || now : 0;
    return { became, liveFor: now - live, restsFor: rest ? now - rest : 0 };
  };
}

/**
 * Waits until it is known what became of it. Resolves as the lost reply would have; throws the hub's refusal, or NotArrived once its words are
 * back in the box. `lostAt`: when its reply was given up. `waits`: false once another tab has settled it.
 */
async function settle(x: Sending, lostAt: number, waits = () => true): Promise<Sent> {
  const look = looker(x);
  for (;;) {
    await sleep(TICK_MS);
    if (!waits()) return { accepted: true };
    const { became, liveFor, restsFor } = look();
    if (became && 'refused' in became) throw new ApiError(409, became.refused, { error: became.refused, refusedEvent: became.record });
    if (became) return became;
    if (!liveFor || !isOver(x, wsManager.getState(), Date.now() - lostAt, liveFor, restsFor)) continue;
    const back = x.own !== false;
    if (back) { draftOf(x.box).giveBack(x.text, x.at); void correct(x, look); }
    throw new NotArrived(back);
  }
}

/** A computer under load may be slower than that to say it read them: then they go from the box again, before they are sent twice. Counted in looks: while the page sleeps no time goes by. */
async function correct(x: Sending, look: ReturnType<typeof looker>): Promise<void> {
  for (let left = RECORDED_MS; left > 0; left -= TICK_MS) {
    await sleep(TICK_MS);
    const { became } = look();
    if (became && !('refused' in became)) { draftOf(x.box).takeOut(x.text, x.at); return; }
  }
}

/**
 * Sends what was written in `box` to `session`. Resolves with what the hub says, also when its reply was lost: then once its records say it. Throws
 * when it was not taken: refused or never sent (its caller puts the words back), or NotArrived (they are back). `own`: Sending.own.
 */
export async function sendPrompt(box: string, session: string, text: string, own = true): Promise<Sent> {
  const st = wsManager.getState();
  if (!st.connected) throw new Error('Fleet is out of reach: nothing was sent.');
  const s = st.sessions.find((v) => v.id === session), rested = s?.state === 'idle';
  const x: Sending = {
    id: `${Date.now()} ${Math.random()}`, box, session, text, after: st.events.reduce((m, e) => Math.max(m, e.id), 0), at: Date.now(),
    again: reads(s?.lastPrompt ?? '', text), rested, ahead: aheadOf(session, text, rested, st.events), own,
  };
  // A login's code is written nowhere (P-3).
  if (s?.role !== 'login' && s?.state !== 'gate') keep([...kept(), x]);
  hold(x, false);
  try {
    try {
      const r = await reply(x);
      wasAnswered(x);
      return r;
    } catch (e) {
      if (e instanceof ApiError && !!e.body && typeof e.body === 'object' && 'refusedEvent' in e.body) wasAnswered(x);
      if (!unanswered(e)) throw e;
    }
    hold(x, true);
    return await settle(x, Date.now());
  } finally { letGo(x); }
}

/** Who draws a box and hears what became of the words a page before this one sent from it: taken, as `sendPrompt` would have said it, or not, as it would have thrown it. */
export interface Hears { taken(text: string, r: Sent, session: string): void; failed(e: unknown): void }

/**
 * Takes up what a page before this one sent from this box and never heard of: what became of it is told as if that page had been this one.
 * That page may be another tab, still waiting for its reply: nothing is over before the hub must have written it down.
 */
function takeUp(box: string, hears: () => Hears | undefined): void {
  for (const x of kept()) {
    if (x.box !== box || mine.has(x.id)) continue;
    hold(x, true);
    void settle(x, x.at + RECORDED_MS - LOST_MS, () => kept().some((k) => k.id === x.id)).then((r) => { letGo(x); hears()?.taken(x.text, r, x.session); }, (e: unknown) => {
      letGo(x);
      if (!(e instanceof NotArrived) && x.own !== false) draftOf(box).putBack(x.text);
      hears()?.failed(e);
    });
  }
}

/** What of this box's words is on its way, those of a page before this one too. */
export function useOnItsWay(box: string, hears?: Hears): OnItsWay {
  const now = useRef(hears);
  now.current = hears;
  useEffect(() => { if (box) takeUp(box, () => now.current); }, [box]);
  return useSyncExternalStore(watch, () => boxes.get(box) ?? NOTHING);
}

// What the owner sent and nothing came back for: the network went, or the hub died or was replaced in that moment. It may have been
// done all the same, so nothing is said of it until the page has the hub again and can know. A message waits here, kept in this
// browser (a phone may throw the page away meanwhile), until the hub's records or its session say that it was read, or nothing can come of
// it any more: then it is back in its box, once. An answer to a question waits for the question to go.
import { useEffect, useSyncExternalStore } from 'react';
import type { FleetEvent, RpcResults, SessionInfo } from '@fleet/protocol';
import { promptWords } from '@fleet/protocol/browser';
import { api, ApiError, errorText, get, unanswered } from './api.ts';
import { draftOf } from './store.ts';
import { wsManager, type StoreState } from './ws.ts';

/** What its reply says, or would have. `unrecorded`: read, but the hub's record of that is lost, so no conversation shows it. */
type Sent = RpcResults['session.submit'] & { unrecorded?: true };
/** One message on its way. `after`: the newest event the page had as it went (the hub numbers them all in one row): what became of it is recorded later. */
export interface Sending {
  id: string; box: string; session: string; text: string; after: number; at: number;
  /** The last prompt its session had taken held these words already; it had nothing to do as they went. */
  again: boolean; rested: boolean;
}

/** Nothing says that it arrived, and nothing can any more. */
export class NotArrived extends Error {
  constructor() { super('No answer came back.'); }
}

const TICK_MS = 250;
/** How long a session has to have had nothing to do, and how long after the reply was lost: what it was given shows in less. */
const REST_MS = 1500;
const LOST_MS = 3000;
/** A hub that lives, and whose link to the session's computer held, has written down by then what became of any prompt it was given (it waits 30 s for the computer). */
const RECORDED_MS = 35_000;
/** A session the hub does not name after this long is gone, and not only its computer slow to come back. */
const MISSED_MS = 10_000;

// ------------------------------------------------------------------ what the hub's records say
/** The node passes on a prompt's first 2000 characters, which may end in the middle of a word or of a long paste's mark. */
const PROMPT_CAP = 2000, TORN = 40;

/** Whether a session read these words in this prompt: they are whole lines of it, for prompts that waited for its turn go in as one, one per line. */
export function reads(prompt: string, text: string): boolean {
  const words = promptWords(text), lines = prompt.split('\n').map(promptWords).filter(Boolean), cut = prompt.length === PROMPT_CAP;
  if (!words) return false;
  for (let first = 0; first < lines.length; first++) {
    // One line after another, for as long as they are what comes next of the words: a paste may have thousands.
    for (let n = first, at = 0; n < lines.length; n++) {
      const line = lines[n], end = at + line.length;
      if (cut && n === lines.length - 1 && end > TORN && words.startsWith(line.slice(0, -TORN), at)) return true;
      if (!words.startsWith(line, at) || (end < words.length && words[end] !== ' ')) break;
      if (end === words.length) return true;
      at = end + 1;
    }
  }
  return false;
}

/** The hub's word on it: taken (as its reply would have said), or refused with nothing typed (`record`: where it wrote that down). */
export type Became = Sent | { refused: string; record: number };

/**
 * Whether its session says that these words are what it took last. A hub that dies takes with it what it had only just heard, the record
 * of a prompt too, and its computer sends that no second time. Words it had taken before as well count once a turn it had not begun has run.
 */
function tookLast(x: Pick<Sending, 'text' | 'after' | 'again' | 'rested'>, events: readonly FleetEvent[], s: SessionInfo | undefined): boolean {
  if (!s?.lastPrompt || !reads(s.lastPrompt, x.text)) return false;
  return !x.again || (x.rested && (s.state === 'busy' || events.some((e) => e.id > x.after && e.kind === 'hook.Stop')));
}

/** What became of it by these events of its session, and the session as it is now, or null while they say nothing. Read counts before anything else that is written down. */
export function becameOf(x: Pick<Sending, 'text' | 'after' | 'again' | 'rested'>, events: readonly FleetEvent[], s?: SessionInfo): Became | null {
  const later = events.filter((e) => e.id > x.after);
  if (later.some((e) => e.kind === 'hook.UserPromptSubmit' && reads(String(e.data.prompt ?? ''), x.text))) return { accepted: true };
  // What was sent to a login or at a setup screen is written down without its words (P-3).
  const mine = later.find((e) => e.kind === 'audit.prompt' && e.actor === 'human' && (e.data.text === undefined || e.data.text === x.text.slice(0, PROMPT_CAP)));
  if (typeof mine?.data.refused === 'string') return { refused: mine.data.refused, record: mine.id };
  if (tookLast(x, events, s)) return { accepted: true, unrecorded: true };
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
  return lostFor >= RECORDED_MS && here(st, x.session) && linkHeld(st.events, s.nodeId, x.after);
}
const here = (st: StoreState, session: string): boolean => { const s = st.sessions.find((v) => v.id === session); return !!s && st.nodes.some((n) => n.id === s.nodeId && n.online); };
const rests = (st: StoreState, session: string): boolean => here(st, session) && ['idle', 'limited'].includes(st.sessions.find((v) => v.id === session)!.state);

// ------------------------------------------------------------------ what waits
const KEY = 'fleet.sending';
const kept = (): Sending[] => { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown; return Array.isArray(v) ? v as Sending[] : []; } catch { return []; } };
const keep = (all: Sending[]): void => { try { if (all.length) localStorage.setItem(KEY, JSON.stringify(all)); else localStorage.removeItem(KEY); } catch { /* private mode */ } };

/** What of a box's words is on its way: `sending`, some wait for their answer; `looking`, those whose answer was lost; `back`, the last of those came back to the box. */
export interface OnItsWay { sending: boolean; looking: readonly string[]; back: boolean }
const NOTHING: OnItsWay = { sending: false, looking: [], back: false };
const boxes = new Map<string, OnItsWay>();
const mine = new Map<string, Sending & { lost: boolean }>();
const watchers = new Set<() => void>();
const watch = (fn: () => void): (() => void) => { watchers.add(fn); return () => { watchers.delete(fn); }; };
function show(box: string, back = boxes.get(box)?.back ?? false): void {
  const all = [...mine.values()].filter((x) => x.box === box);
  boxes.set(box, { sending: all.some((x) => !x.lost), looking: all.filter((x) => x.lost).map((x) => x.text), back });
  for (const fn of watchers) fn();
}
function hold(x: Sending, lost: boolean): void { mine.set(x.id, { ...x, lost }); show(x.box); }
function letGo(x: Sending, back = false): void {
  mine.delete(x.id);
  keep(kept().filter((k) => k.id !== x.id));
  show(x.box, back || undefined);
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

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

/** The session's events since it went, as the hub has them; null when it did not answer. */
async function recordsOf(x: Sending): Promise<FleetEvent[] | null> {
  let events: FleetEvent[] = [];
  for (const limit of [400, 4000]) {
    try { events = (await get<{ events?: FleetEvent[] }>(`/api/sessions/${encodeURIComponent(x.session)}/events?limit=${limit}`, AbortSignal.timeout(5000))).events ?? []; } catch (e) {
      if (e instanceof ApiError && e.status === 404) return []; // removed from the list
      return null;
    }
    if (events.length < limit || events[0].id <= x.after) break;
  }
  return events;
}

/** Looks what became of it, each time it is asked: over the hub's records, read once for each connection, and what came over that since. */
function looker(x: Sending): () => Promise<{ became: Became | null; liveFor: number; restsFor: number }> {
  let records: FleetEvent[] | null = null, live = 0, rest = 0;
  const away = () => { records = null; live = rest = 0; return { became: null, liveFor: 0, restsFor: 0 }; };
  return async () => {
    if (!wsManager.getState().connected) return away();
    records ??= await recordsOf(x);
    const st = wsManager.getState();
    if (!st.connected || !st.loaded || !records) return away();
    const now = Date.now();
    live ||= now;
    rest = rests(st, x.session) ? rest || now : 0;
    return { became: becameOf(x, [...records, ...st.events.filter((e) => e.sessionId === x.session)], st.sessions.find((v) => v.id === x.session)), liveFor: now - live, restsFor: rest ? now - rest : 0 };
  };
}

/**
 * Waits until it is known what became of it. Resolves as the lost reply would have; throws the hub's refusal, or NotArrived. `lostAt`: when
 * its reply was given up. `waits`: false once another tab has settled it.
 */
async function settle(x: Sending, lostAt: number, waits = () => true): Promise<Sent> {
  const look = looker(x);
  for (;;) {
    await sleep(TICK_MS);
    if (!waits()) return { accepted: true };
    const { became, liveFor, restsFor } = await look();
    if (became && 'refused' in became) throw new ApiError(409, became.refused, { error: became.refused, refusedEvent: became.record });
    if (became) return became;
    if (!liveFor || !isOver(x, wsManager.getState(), Date.now() - lostAt, liveFor, restsFor)) continue;
    void correct(x, look, lostAt + RECORDED_MS);
    throw new NotArrived();
  }
}

/** A computer under load may be slower than that to say it read them: then they go from the box again, before they are sent twice. */
async function correct(x: Sending, look: ReturnType<typeof looker>, until: number): Promise<void> {
  while (Date.now() < until) {
    await sleep(TICK_MS);
    const { became } = await look();
    if (!became || 'refused' in became) continue;
    draftOf(x.box).takeOut(x.text);
    boxes.set(x.box, { ...(boxes.get(x.box) ?? NOTHING), back: false });
    show(x.box);
    return;
  }
}

/**
 * Sends what was written in `box` to `session`. Resolves with what the hub says, also when its reply was lost: then once its records say it. Throws
 * when it was not taken (its caller puts the words back): refused, never sent, or NotArrived.
 */
export async function sendPrompt(box: string, session: string, text: string): Promise<Sent> {
  const st = wsManager.getState();
  if (!st.connected) throw new Error('Fleet is out of reach: nothing was sent.');
  const s = st.sessions.find((v) => v.id === session);
  const x: Sending = {
    id: `${Date.now()} ${Math.random()}`, box, session, text, after: st.events.reduce((m, e) => Math.max(m, e.id), 0), at: Date.now(),
    again: reads(s?.lastPrompt ?? '', text), rested: s?.state === 'idle',
  };
  // A login's code is written nowhere (P-3).
  if (s?.role !== 'login' && s?.state !== 'gate') keep([...kept(), x]);
  boxes.delete(box);
  hold(x, false);
  let back = false;
  try {
    try { return await reply(x); } catch (e) { if (!unanswered(e)) throw e; }
    hold(x, true);
    return await settle(x, Date.now());
  } catch (e) { back = e instanceof NotArrived; throw e; } finally { letGo(x, back); }
}

/**
 * Takes up what a page before this one sent from this box and never heard of: read, it goes; else it is back in the box, and `told` says so.
 * That page may be another tab, still waiting for its reply: nothing is over before the hub must have written it down.
 */
function takeUp(box: string, told: (e: unknown) => void): void {
  for (const x of kept()) {
    if (x.box !== box || mine.has(x.id)) continue;
    hold(x, true);
    void settle(x, x.at + RECORDED_MS - LOST_MS, () => kept().some((k) => k.id === x.id)).then(() => letGo(x), (e: unknown) => {
      letGo(x, e instanceof NotArrived);
      draftOf(box).putBack(x.text);
      told(e);
    });
  }
}

/** What of this box's words is on its way, those of a page before this one too. */
export function useOnItsWay(box: string, told: (e: unknown) => void = () => undefined): OnItsWay {
  useEffect(() => { if (box) takeUp(box, told); }, [box]);
  return useSyncExternalStore(watch, () => boxes.get(box) ?? NOTHING);
}

// ------------------------------------------------------------------ an answer to a question
/** How long what was answered has to go once the page has the hub again; and a session that moves to another account, which starts Claude Code anew. */
const GOES_MS = 5000;
export const MOVES_MS = 20_000;

/**
 * Why an answer did not count, in words, or null when it did or nobody can tell. One whose reply was lost (`e`) counted when its question
 * goes once the page has the hub again (`stands`: whether it is still asked); any other error is the hub's own word.
 */
export async function whyNotAnswered(e: unknown, stands: () => boolean, within = GOES_MS): Promise<string | null> {
  if (!unanswered(e)) return errorText(e);
  for (let live = 0; stands(); await sleep(TICK_MS)) {
    if (!wsManager.getState().connected) live = 0;
    else if (Date.now() - (live ||= Date.now()) >= within) return 'No answer came back, and it is still asked: answer again.';
  }
  return null;
}

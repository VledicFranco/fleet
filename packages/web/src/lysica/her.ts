// Which session is Lysica in the browser's fleet state (the same rule as the hub's findLysica: the newest supervisor
// named Lysica that has not exited and is not retired, on a computer that is online), what she is doing in words (in her
// conversation and under her face on the canvas; a decision card of hers counts as any session's does), whether she can take an order now, which reply is her newest and
// which the owner has already seen (kept on the hub for every device), and what her drive switch really allows. She is the fleet's
// one supervisor and the hub keeps her awake (ADR-008). Pure but for her name in what the hub says of her (`named`).
import type { AccountInfo, DecisionCard, FleetEvent, NodeInfo, SessionInfo, SessionState } from '@fleet/protocol';
import { isHerSession, named, save, saved, wentBack, type KeeperStatus, type LogBack, type LysicaStatus, type Reply } from '../data/index.ts';
import { accountRefused, answerWaits, askedBy, asksItsFolder, canTake, choosing, hasUsage, outOfUsage, saidLast, stuckOnUsage, usageAgain } from '../kit/index.ts';
import { newestId } from './chat.ts';
import { isNight } from './mood.ts';

export const isLysica: (s: SessionInfo) => boolean = isHerSession;

export function herSession(sessions: SessionInfo[], nodes: NodeInfo[], retired: readonly string[] = []): SessionInfo | null {
  const online = new Set(nodes.filter((n) => n.online).map((n) => n.id));
  return sessions.filter((s) => isLysica(s) && s.state !== 'exited' && online.has(s.nodeId) && !retired.includes(s.id))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
}

/** Whether words sent to her now reach her: not while she starts, stands at a question (they would answer it), or is out of usage. */
export const takesOrders = (s: SessionInfo): boolean => s.state === 'idle' || s.state === 'busy';

/** Whether trying to wake her now can help: an account with usage left on a computer that is online (the hub's pickAccount). */
export function canWake(nodes: readonly NodeInfo[], accounts: readonly AccountInfo[], now = Date.now()): boolean {
  const online = new Set(nodes.filter((n) => n.online).map((n) => n.id));
  return accounts.some((a) => online.has(a.nodeId) && hasUsage(a, now));
}

/** What the page holds of the owner's fleet: by it her line says when she has usage again, and whether another account is free. */
type Known = { readonly accounts: readonly AccountInfo[]; readonly sessions: readonly SessionInfo[] };

/** Out of usage: until when, and what keeps another account from taking her on, once the page knows the accounts. That one can is no promise: Fleet moves her, or says why not. */
function usedUp(s: SessionInfo, { accounts, sessions }: Known = { accounts: [], sessions: [] }): string {
  const own = accounts.find((a) => a.id === s.accountId), again = usageAgain(s, own, sessions), stuck = accounts.length ? stuckOnUsage(s, accounts, sessions) : null;
  if (again) return `${again === 'known' ? 'Has' : 'May have'} usage again: tell her to go on in her terminal`;
  const why = outOfUsage(own, saidLast(s, sessions));
  return `${why[0].toUpperCase()}${why.slice(1)}${!stuck ? '' : stuck.logIn ? `, ${stuck.logIn.name} is not logged in` : ', no other account is free'}`;
}

/** What the drive switch really allows (it is granted to the API token, which only Lysica holds). */
export const DRIVE_ALL_TITLE = 'When on, Lysica acts on every worker session as if you had granted her drive: '
  + 'prompt, answer permissions, send keys, interrupt, kill, forget and hand off. Never on herself, a login or a usage check, '
  + 'and you typing in a session still wins. Stays on until you turn it off.';

/** Her newest answer the owner has had in sight, on any device: one that came since stands over her line as a page opens (LysicaView). */
export function seenReply(): number { return Number(saved('lysica.seen', 0)) || 0; }
export function markSeen(id: number): void { if (id > seenReply()) save('lysica.seen', id); }
/** One seen after her `newest` is of a log the hub has no more (a backup restored), and its number would hide what she says next. */
export function seenAtMost(newest: number): void { if (newest < seenReply()) save('lysica.seen', newest); }

/** Her newest answer: the one among the events the page holds, or the one the hub remembers of this same session, whichever came later. */
export function newestReply(live: Reply | null, status: Pick<LysicaStatus, 'session' | 'lastReply'> | null, sid: string | null): Reply | null {
  const told = status?.session?.id === sid ? status?.lastReply ?? null : null;
  return told && told.id > (live?.id ?? 0) ? told : live;
}

export type Tone = 'ok' | 'busy' | 'speak' | 'listen' | 'warn' | 'rest';

/**
 * What she is doing, in a few words, and its tone. Without a session it says what the keeper is doing: she is always
 * being woken, so "resting" only ever means "on her way" or "waiting for something the owner can fix". `cards`: the hub's
 * decision cards (H-9). One she asked waits for the owner as a worker's does on the map (kit `attention`), once nothing
 * keeps her from taking an order (that is said first: her conversation says why she cannot); the owner's answer that has not reached
 * her yet says why in place of her idle line, as on a worker's card. `lost`: the hub is out of reach, so nothing known of her
 * is still true. `reasoned`: why she cannot wake stands under it (her page). `asks`: the question of hers that stands there to be answered; elsewhere it is the one that ends first.
 */
export function herStatus(s: SessionInfo | null, o: { keeper?: KeeperStatus | null; lost?: boolean; reasoned?: boolean; commanding?: boolean; speaking?: boolean; recording?: boolean; hour: number; cards: readonly DecisionCard[]; asks?: string | null; fleet?: Known }): { text: string; tone: Tone } {
  if (o.lost) return { text: 'Out of reach', tone: 'rest' };
  if (!s) {
    const k = o.keeper;
    if (k && k.state === 'asleep') return { text: 'Asleep: you put her to sleep', tone: 'rest' };
    if (k && k.state === 'waiting' && k.reason) return { text: `Can't wake yet${o.reasoned ? '' : `: ${k.reason}`}`, tone: 'warn' };
    if (k && !k.enabled) return { text: 'Not kept awake on this hub', tone: 'rest' };
    return { text: 'Waking up', tone: 'busy' };
  }
  if (o.recording) return { text: 'Listening to you', tone: 'listen' };
  if (o.speaking) return { text: 'Speaking', tone: 'speak' };
  switch (s.state) {
    case 'awaiting-permission': return { text: choosing(s) ? 'Asks you to choose' : 'Waiting for your permission', tone: 'warn' };
    case 'gate': return { text: asksItsFolder(s) ? 'Asks to enter her base camp' : GATE_ASKS[s.gate ?? 'other'], tone: 'warn' };
    case 'limited': return { text: usedUp(s, o.fleet), tone: 'warn' };
    case 'spawning': case 'exited': return { text: 'Waking up', tone: 'busy' }; // Fleet starts her again
  }
  const asks = o.asks ?? askedBy(o.cards).get(s.id);
  if (asks !== undefined) return { text: `Asks you: ${asks}`, tone: 'warn' };
  if (s.state === 'busy') return { text: o.commanding ? 'Commanding the fleet' : 'Thinking', tone: 'busy' };
  const waits = answerWaits(o.cards).get(s.id);
  if (waits !== undefined) return { text: `Your answer waits: ${named(waits)}`, tone: 'ok' };
  // At rest on an account that is refused, as another session of it was told, with none that would take her on: an order would come back. (Her line stays open: a turn that goes through is what says that it is paid.)
  const own = o.fleet?.accounts.find((a) => a.id === s.accountId);
  if (own && accountRefused(own) && !canTake(s, o.fleet!.accounts).length) return { text: usedUp(s, o.fleet), tone: 'warn' };
  return { text: isNight(o.hour) ? 'Keeping watch under the moon' : 'Ready for orders', tone: 'ok' };
}
/** What she asks that her terminal alone answers. */
const GATE_ASKS = { other: 'Waits at a question in her terminal', login: 'Asks to log in, in her terminal', trust: 'Asks about another folder, in her terminal', onboarding: 'Waits at a setup screen in her terminal' } as const;

/**
 * What stands in the place of the line to her while she is there and it takes nothing: why, in the words of her status, and whether what she waits for is
 * answered in her terminal, where the line leads then. Null: it takes words, or she is not there.
 */
export function lineOff(s: SessionInfo | null, lost: boolean, fleet: Known): { why: string; terminal: boolean } | null {
  if (!s || (!lost && takesOrders(s))) return null;
  const again = s.state === 'limited' && usageAgain(s, fleet.accounts.find((a) => a.id === s.accountId), fleet.sessions) !== null;
  return { why: herStatus(s, { lost, hour: new Date().getHours(), cards: [], fleet }).text, terminal: !lost && (again || (s.state === 'gate' && !asksItsFolder(s))) };
}

const ASK = 'Ask her to start work on any of your computers, check on your agents, paint something, or look something up.';

/** The first line of an empty conversation, true to her running session's state: "listening" only when she is. (Her
 *  page shows the conversation only with her session there; asleep or not started, it shows the waking panel.) `refused`: what she is at is no limit, but her account's plan. */
export function emptyLead(state: SessionState, refused = false): { lead: string; rest: string } {
  switch (state) {
    case 'gate': return { lead: 'She is waiting for you.', rest: 'Once you answer Claude Code\'s screen, she is ready for orders.' };
    case 'awaiting-permission': return { lead: 'She is waiting for your answer.', rest: 'Once you answer what she asks, she carries on.' };
    case 'limited': return refused ? { lead: 'Her account\'s plan has ended or is unpaid.', rest: 'Tell her to go on in her terminal once it is paid for: nothing starts her by itself.' } : { lead: 'Her account ran out of usage.', rest: 'Tell her to go on in her terminal once it has some again: nothing starts her by itself.' };
    case 'spawning': case 'exited': return { lead: 'She is waking.', rest: 'Fleet starts her; she is ready in a moment.' };
    case 'busy': return { lead: 'She is thinking.', rest: ASK };
    case 'idle': return { lead: 'She is listening.', rest: ASK };
  }
}

/** Whether her earlier conversation has arrived on her page. */
export type HistoryLoad = 'loading' | 'loaded' | 'failed';

/** How many of her newest events the page asks the hub for, and how many it keeps while it is open: each time she says or does something the conversation is made anew from all of them. */
export const HISTORY = 400;
export const KEPT = 1000;

/**
 * Her conversation as her page has it for one session: tagged with that session, so it is never shown for another, and with which load
 * it is (`gen`: her page opened, her session back, or a "Try again"; asked for again because the hub is back it is the same one, so her
 * voice goes on from where it was). `events`: what the hub answered last. `came`: what else of hers this page had, live or in an earlier
 * answer; the newest KEPT of the two stay, for the fleet's own list (data/ws.ts) is the newest of every session and begins anew with each connection. `gap`: her
 * newest event the page had when it asked, after which some may be missing until the hub has answered; null: none is. `back`: the hub's log went
 * back while the page had it (overOlderLog, settleHistory).
 */
export interface History { sid: string; gen: number; load: HistoryLoad; events: FleetEvent[]; came: FleetEvent[]; gap: number | null; back?: LogBack }

/** What her page shows for session `sid`: only history loaded for that very session (none, loading, for another). */
const NO_EVENTS: FleetEvent[] = [];

export function historyView(h: History | null, sid: string): Pick<History, 'load' | 'events' | 'came' | 'back'> & { key: string | null; /** It is read, and nothing is missing between it and what came since. */ whole: boolean } {
  // The same empty list every time, so a view built from it does not change on every render. `key` names this load, and a log gone back is another one: her voice goes by its numbers.
  return h?.sid === sid ? { load: h.load, events: h.events, came: h.came, whole: h.load === 'loaded' && h.gap === null, key: `${sid}:${h.gen}${h.back ? `:${h.back.times}` : ''}`, ...(h.back && { back: h.back }) } : { load: 'loading', events: NO_EVENTS, came: NO_EVENTS, whole: false, key: null };
}

/** Her history is asked for: as a new load, or again within the one shown (the same `gen`), which stands as it is until the hub answers. What the page had of this session stays. */
export function askHistory(h: History | null, sid: string, gen: number): History {
  const had = h?.sid === sid ? h : { sid, events: NO_EVENTS, came: NO_EVENTS, gap: null };
  return { ...had, gen, load: h?.sid === sid && h.gen === gen ? h.load : 'loading', gap: had.gap ?? newestId([...had.events, ...had.came]) };
}

/** Her newest KEPT events of what the page has. */
function newest(h: History): History {
  const from = [...h.events, ...h.came].map((e) => e.id).sort((a, b) => b - a)[KEPT - 1];
  return from === undefined ? h : { ...h, events: h.events.filter((e) => e.id >= from), came: h.came.filter((e) => e.id >= from) };
}

/**
 * The hub is back with an older log (a backup restored: `back`, the store's) and greeted with `now`. What the page had of hers that this log does not have goes at once, before
 * anything new comes under one of its numbers, and whatever the hub then answers: also that it has none of hers. Where the two share no event nothing tells what that is: all of it
 * goes, and the answer on its way brings what the log has. Her answers it greeted with count as there before: her voice says the next.
 */
export function overOlderLog(h: History, back: LogBack, now: readonly FleetEvent[]): History {
  const told = new Set(now.map((e) => e.id)), known = told.has(back.to) || h.gap === null;
  const still = known ? [...h.events, ...h.came].filter((e) => e.id <= back.to && !told.has(e.id)) : NO_EVENTS;
  return { ...h, events: [...still, ...now.filter((e) => e.sessionId === h.sid)], came: NO_EVENTS, gap: h.gap && Math.min(h.gap, back.to), back: { ...back, times: (h.back?.times ?? 0) + 1 } };
}

/** What came of hers just now stays on her page from here on. With nothing new it is `h` itself. */
export function keepCame(h: History | null, sid: string, live: readonly FleetEvent[]): History | null {
  if (h?.sid !== sid) return h;
  const had = new Set([...h.events, ...h.came].map((e) => e.id)), fresh = live.filter((e) => !had.has(e.id));
  return fresh.length ? newest({ ...h, came: [...h.came, ...fresh] }) : h;
}

/**
 * Where her voice starts for one load of her history: she speaks only replies after it. Loaded: her last reply in the
 * loaded history, so an old one is never spoken (a reply that lands after the hub answered is); failed: the last reply
 * on the page (nothing tells old from new then); loading: not yet.
 */
export function speechBaseline(load: HistoryLoad, historyLast: number, pageLast: number): number | null {
  if (load === 'loading') return null;
  return load === 'loaded' ? historyLast : pageLast;
}

/** What her voice remembers: the load it started from (`key`) and the last reply id it has passed. */
export interface Spoken { key: string; id: number }

/**
 * One step of her voice, run on every render: whether to speak the page's last reply. The start is taken once per load
 * of her history (a new `key`, set only when that load is the one shown), never from a render in between (a "Try
 * again" render still showing the failed load keeps the failed load's key).
 */
export function speechStep(prev: Spoken | null, key: string | null, base: number | null, lastId: number): { next: Spoken | null; speak: boolean } {
  if (key === null || base === null) return { next: prev, speak: false };
  const cur = prev?.key === key ? prev : { key, id: base };
  if (lastId <= cur.id) return { next: cur, speak: false };
  return { next: { key, id: lastId }, speak: true };
}

/**
 * A history request's result, applied only if it was made for the session still shown: one for a session she moved
 * off (start afresh, a new session) lands nowhere. What the page had stays beside it, unless she did more since than was asked for
 * (HISTORY): what is older than the answer then goes, as on a page just opened, for between the two something would be missing unsaid.
 * All of it goes where the hub's log went back (a backup restored) and the greeting did not show it (overOlderLog), for more was done since than that holds: the numbers began again
 * lower, and what the page had under them would hide what she says now. That is told by what the page had as it asked (`wentBack`): what came since may be later than the answer.
 */
export function settleHistory(h: History | null, sid: string, gen: number, result: { events: FleetEvent[] } | { failed: true }): History | null {
  if (h?.sid !== sid || h.gen !== gen) return h;
  if (!('events' in result)) return { ...h, load: 'failed' };
  const { events } = result, had = [...h.events, ...h.came], oldest = events[0]?.id ?? 0, told = new Map(events.map((e) => [e.id, e.at]));
  const now = { ...h, load: 'loaded' as const, events, gap: null }, asked = Math.max(h.gap ?? 0, newestId(events));
  const back = wentBack(h.back, had.filter((e) => e.id <= asked), events);
  if (back) return { ...now, came: had.filter((e) => e.id > asked), back };
  const whole = events.length < HISTORY || h.gap === null || oldest <= h.gap;
  return newest({ ...now, came: had.filter((e) => !told.has(e.id) && (whole || e.id > oldest)) });
}

/** The note a thread shows, or none: while her history loads and nothing is there yet it says so (never a confident
 *  "empty"); a failed load is said even above words that came since (earlier ones are missing), with a retry; once
 *  loaded and still empty, her state's line (emptyLead) with a tip only when she is idle. `lost`: the hub is out of reach, so nothing
 *  sent now would reach her. */
export function threadNote(history: HistoryLoad, empty: boolean, state: SessionState, lost = false, refused = false): { lead: string; rest: string; tip: boolean; retry: boolean } | null {
  if (history === 'failed') return { lead: 'Her earlier conversation did not load.', rest: lost ? '' : 'She still hears you.', tip: false, retry: true };
  if (!empty) return null;
  if (history === 'loading') return { lead: 'Loading her conversation…', rest: '', tip: false, retry: false };
  return { ...emptyLead(state, refused), tip: state === 'idle', retry: false };
}

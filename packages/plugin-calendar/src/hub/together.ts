// The owner's one day out of every account's: copies of the same meeting made one, what clashes between two accounts, when
// the owner is free, and what nobody knows. Pure, and never hopeful: an account that could not be read is said, because an
// hour is only free when every account says so.
import { addDays, dayOf, instantOf, MINUTE_MS } from '../zone.ts';
import { everyPairOf, pairOf, type CalEvent, type CalState, type Conn } from './model.ts';

/** One event as one account has it; `account` is its place among the connections. */
export interface Copy { account: number; event: CalEvent }
/** One meeting, however many accounts hold it: their copies in the accounts' order, and what they say together. */
export interface Meeting extends CalEvent { copies: Copy[]; /** The accounts that hold it, each once. */ by: number[] }

/** Whose words and links a meeting shows: an invitation nobody answered can be a stranger's, made to look like a copy of a real one. */
export function trusted(copies: readonly CalEvent[]): readonly CalEvent[] {
  const settled = copies.filter((e) => !e.tentative);
  return settled.length ? settled : copies;
}

function together(copies: Copy[]): Meeting {
  const each = copies.map((c) => c.event), sure = trusted(each), first = sure[0];
  const said = <K extends 'title' | 'place' | 'video' | 'open'>(k: K) => sure.find((e) => e[k])?.[k];
  const { away: _away, place: _place, video: _video, open: _open, ...same } = first;
  const place = said('place'), video = said('video'), open = said('open');
  return {
    ...same, title: said('title') ?? '', end: each.reduce((a, e) => (e.end > a ? e.end : a), first.end),
    busy: each.some((e) => e.busy), own: each.some((e) => e.own), tentative: each.every((e) => e.tentative),
    ...(each.some((e) => e.away) ? { away: true } : {}), ...(place ? { place } : {}), ...(video ? { video } : {}), ...(open ? { open } : {}),
    copies, by: [...new Set(copies.map((c) => c.account))].sort((a, b) => a - b),
  };
}

/**
 * Every meeting once, in order. Two copies are one meeting when the provider gives them one id, or they start together on the
 * same video call, or have the same title, start and end. The title is the weakest of these, since anyone can write it: it ties
 * only copies of different accounts (in one, the id says it) whose video calls are not two. An event without one is nobody's copy.
 */
export function meetings(all: readonly Conn[]): Meeting[] {
  const groupOf = new Map<string, Copy[]>();
  const groups = new Set<Copy[]>();
  all.forEach((c, account) => {
    for (const event of (c.data?.calendars ?? []).flatMap((k) => k.events)) {
      const { id, start, end, title, video } = event;
      const keys = [`id ${id}`, ...(video ? [`video ${start} ${video}`] : [])], named = title ? `title ${start} ${end} ${title.toLowerCase()}` : null;
      const alike = named === null ? undefined : groupOf.get(named);
      const another = alike?.some((c) => c.account === account || (c.event.video && video && c.event.video !== video));
      const known = [...new Set([...keys.map((k) => groupOf.get(k)), another ? undefined : alike].filter((g) => g !== undefined))];
      const group = known[0] ?? [];
      for (const other of known.slice(1)) { group.push(...other); groups.delete(other); for (const [k, g] of groupOf) if (g === other) groupOf.set(k, group); }
      group.push({ account, event });
      groups.add(group);
      for (const k of keys) groupOf.set(k, group);
      if (named !== null && !alike) groupOf.set(named, group);
    }
  });
  return [...groups].map((g) => together(g.sort((a, b) => a.account - b.account || a.event.id.localeCompare(b.event.id))))
    .sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end) || a.id.localeCompare(b.id));
}

// ------------------------------------------------------------ clashes
/** `id`: what settles it, and one for every time that two series meet in the same way. `repeats`: it is such a one. */
export interface Clash { id: string; repeats: boolean; a: Meeting; b: Meeting; start: string; end: string }
const taken = (m: Meeting) => m.busy && !m.allDay && m.end > m.start;

/** More are not looked for: somebody who sends a thousand invitations for one hour would keep the hub busy with their pairs. */
export const MAX_CLASHES = 100;

/**
 * Two different meetings at one time that are not both in one account only: there its own calendar shows it. `all` in order;
 * without those in `fine`, which the owner has settled: whichever of its copies the pair was settled by, since another
 * account can get the same invitation later.
 */
export function clashes(all: readonly Meeting[], now: Date, fine: ReadonlySet<string> = new Set()): Clash[] {
  const at = now.toISOString(), out: Clash[] = [];
  const open = all.filter((m) => taken(m) && !m.away && m.end > at);
  const settled = (a: Meeting, b: Meeting) => fine.size > 0 && a.copies.some(({ event: x }) => b.copies.some(({ event: y }) => {
    const every = everyPairOf(x, y, [a, b]);
    return fine.has(pairOf(x, y)) || (every !== null && fine.has(every));
  }));
  for (let i = 0; i < open.length && out.length < MAX_CLASHES; i++) {
    const a = open[i];
    for (let j = i + 1; j < open.length && open[j].start < a.end && out.length < MAX_CLASHES; j++) {
      const b = open[j], oneAccount = a.by.length === 1 && b.by.length === 1 && a.by[0] === b.by[0];
      if (oneAccount || settled(a, b)) continue;
      const every = everyPairOf(a, b);
      out.push({ id: every ?? pairOf(a, b), repeats: every !== null, a, b, start: b.start, end: a.end < b.end ? a.end : b.end });
    }
  }
  return out.sort((x, y) => x.start.localeCompare(y.start) || x.id.localeCompare(y.id));
}

/** The pairs the owner has called fine, in any account's state. */
export const fineIn = (all: readonly Conn[]): Set<string> => new Set(all.flatMap((c) => c.data?.fine ?? []));

// ------------------------------------------------------------ what is not known
export type Why = 'login' | 'starting' | 'unread' | Exclude<CalState, 'read'>;
export interface Unknown { account: number; instance: string; title: string; why: Why; /** Of its calendars; null: all of them. */ calendars: number | null }

/** Every account, or calendar of one, whose days are not known for certain now. */
export function unknown(all: readonly Conn[]): Unknown[] {
  return all.flatMap((c, account): Unknown[] => {
    const one = { account, instance: c.instance, title: c.title };
    if (c.health === 'auth') return [{ ...one, why: 'login', calendars: null }];
    if (c.health !== 'ok' || !c.data) return [{ ...one, why: c.health === 'starting' ? 'starting' : 'unread', calendars: null }];
    const states = new Map<Exclude<CalState, 'read'>, number>();
    for (const { state } of c.data.calendars) if (state !== 'read') states.set(state, (states.get(state) ?? 0) + 1);
    return [...states].map(([why, calendars]) => ({ ...one, why, calendars }));
  });
}

// ------------------------------------------------------------ free time
export interface Span { from: number; to: number }
/** The gaps of at least `minutes` between two hours of each of the next days, today's from `now` on. Unsettled meetings take their time too. */
interface Wanted { now: Date; zone: string; days: number; from: number; to: number; minutes: number }
export function freeTime(all: readonly Meeting[], o: Wanted): Array<Span & { day: string }> {
  const least = o.minutes * MINUTE_MS, step = 5 * MINUTE_MS;
  const busy = all.filter((m) => m.busy && m.end > m.start && !m.allDay)
    .map((m) => ({ from: Date.parse(m.start), to: Date.parse(m.end) })).sort((a, b) => a.from - b.from);
  const whole = all.filter((m) => m.busy && m.allDay);
  const today = dayOf(o.now.getTime(), o.zone);
  return Array.from({ length: o.days }, (_, i) => addDays(today, i)).flatMap((day) => {
    if (whole.some((m) => m.start <= day && day <= m.end)) return [];
    const out: Array<Span & { day: string }> = [];
    const last = instantOf(day, o.to * 60, o.zone);
    let at = Math.max(instantOf(day, o.from * 60, o.zone), Math.ceil(o.now.getTime() / step) * step);
    const gap = (to: number) => { if (to - at >= least) out.push({ day, from: at, to }); };
    for (const b of busy) {
      if (b.to <= at) continue;
      if (b.from >= last) break;
      gap(b.from);
      at = Math.max(at, b.to);
    }
    gap(last);
    return out;
  });
}

/** The hours free time is looked for in: from the earliest of the accounts' to the latest. */
export const hoursOf = (all: readonly Conn[]): { from: number; to: number } => ({
  from: Math.min(...all.map((c) => c.config.dayFrom)), to: Math.max(...all.map((c) => c.config.dayTo)),
});

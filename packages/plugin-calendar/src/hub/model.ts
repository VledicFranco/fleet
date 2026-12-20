// What a connection keeps of its calendars (ADR-017): its settings, its events cut down to what the day needs, and for each
// calendar whether it was really read. A guest's address or an event's description never gets this far. Also what each
// provider's reader needs of a window and of the connection's own state.
import { hostAllowed, linkAllowed, plain, ref, z, type Connection, type PluginContext } from '@fleet/plugin-kit';
import { addDays, dayOf, instantOf, localIso } from '../zone.ts';

const DAY_MS = 86_400_000;
/** How far ahead is read. */
export const DAYS_AHEAD = 14;

export const Config = z.object({
  how: z.enum(['google', 'ical']).default('google'),
  clientId: z.string().optional(),
  dayFrom: z.number().default(9), dayTo: z.number().default(18),
}).refine((c) => c.dayFrom >= 0 && c.dayFrom < c.dayTo && c.dayTo <= 24, 'Free time has to start before it ends, both between 0 and 24');
export type Config = z.infer<typeof Config>;

export const CalEvent = z.object({
  /** Of the event and its start: the same in every account that holds it, as far as the provider says so. */
  id: z.string(),
  /** Of a repeating event's series and the clock time it is at: the same for every day of it, until it moves. */
  series: z.string().optional(),
  title: z.string(),
  /** Instants in UTC; of a whole day (`allDay`) days, the last one included. Either way they sort as text. */
  start: z.string(), end: z.string(), allDay: z.boolean(),
  /** It takes the owner's time. */
  busy: z.boolean(),
  /** Not settled: it says so itself, or the owner has not answered. */
  tentative: z.boolean(),
  /** On a calendar that is the owner's to change. What others share for reading is not the owner's day. */
  own: z.boolean(),
  /** Out of office: whatever stands beside it is the reason, not a clash. */
  away: z.boolean().optional(),
  place: z.string().optional(),
  /** The video call, from the provider's own field for it only. */
  video: z.string().optional(),
  /** Opens it in the calendar itself. */
  open: z.string().optional(),
});
export type CalEvent = z.infer<typeof CalEvent>;

/** What the provider asks the owner before it hands a calendar over, in its own words. */
export const Ask = z.object({ question: z.string(), message: z.string(), choices: z.array(z.object({ value: z.string(), label: z.string() })) });
export type Ask = z.infer<typeof Ask>;

/**
 * `read`: whole and current. Anything else means that not all of its days are known: `waiting` for the owner's answer to
 * `ask`, `refused` by the owner, read `once` because the owner allowed that and no more, `blocked` by the account's
 * administrator, `partial` (some events could not be placed), `failed`.
 */
export const CalState = z.enum(['read', 'waiting', 'refused', 'once', 'blocked', 'partial', 'failed']);
export type CalState = z.infer<typeof CalState>;

export const Cal = z.object({
  id: z.string(), title: z.string(), state: CalState, own: z.boolean(),
  /** When it was read. */
  at: z.string(),
  events: z.array(CalEvent), ask: Ask.optional(),
});
export type Cal = z.infer<typeof Cal>;

export const Data = z.object({
  calendars: z.array(Cal),
  /** The clashes the owner said are fine, by their id: a copy of the connection's own state, for drawing. */
  fine: z.array(z.string()),
});
export type Data = z.infer<typeof Data>;

export type Ctx = PluginContext<Config, Data>;
export type Conn = Connection<Config, Data>;

export interface Window { from: number; to: number }
/** From twelve hours back, or the start of the owner's day when that is earlier, to the end of the day fourteen days ahead: no day is read in part. */
export function windowOf(now: Date, zone: string): Window {
  const ms = now.getTime(), today = dayOf(ms, zone);
  return { from: Math.min(ms - DAY_MS / 2, instantOf(today, 0, zone)), to: instantOf(addDays(today, DAYS_AHEAD + 1), 0, zone) };
}

export interface Found {
  uid: string; title: unknown; place: unknown; video: unknown; open: unknown; tentative: boolean; busy: boolean; own: boolean; away?: boolean;
  when: { allDay: boolean; start: string; end: string };
  /** One day of a series, and the zone whose clock the series goes by: there its time stays when the clocks move. */
  repeats?: string;
}

const videoLink = (v: unknown): string | undefined => {
  const href = typeof v === 'string' && v.length <= 2000 && linkAllowed(v, ['*']) ? URL.parse(v)!.href : '';
  return href && href.length <= 2000 ? href : undefined;
};
const googleLink = (v: unknown): string | undefined => {
  const href = videoLink(v);
  return href && hostAllowed(new URL(href).hostname, ['google.com', '*.google.com']) ? href : undefined;
};

/** One event made safe to keep. */
export function eventOf(f: Found): CalEvent {
  const place = plain(f.place, 120), video = videoLink(f.video), open = googleLink(f.open);
  const time = f.repeats && !f.when.allDay ? localIso(Date.parse(f.when.start), f.repeats).slice(11, 16) : '';
  return {
    id: ref(`${f.uid} ${f.when.start}`), ...(time ? { series: ref(`${f.uid} ${time}`) } : {}), title: plain(f.title, 200), ...f.when,
    busy: f.busy && f.own, tentative: f.tentative, own: f.own,
    ...(f.away ? { away: true } : {}), ...(place && !/^\S+:\/\//.test(place) ? { place } : {}), ...(video ? { video } : {}), ...(open ? { open } : {}),
  };
}

/** A timed event's start and end, or a whole day's, whose end the providers give as the day after. Null: no such time. */
export const timed = (from: number, to: number): Found['when'] => ({
  allDay: false, start: new Date(from).toISOString(), end: new Date(Math.max(from, to)).toISOString(),
});
export function wholeDays(from: string, after: string): Found['when'] | null {
  const day = /^\d{4}-\d\d-\d\d$/;
  if (!day.test(from) || Number.isNaN(Date.parse(from))) return null;
  const last = day.test(after) && !Number.isNaN(Date.parse(after)) ? addDays(after, -1) : from;
  return { allDay: true, start: from, end: last < from ? from : last };
}

// ------------------------------------------------------------ the clashes the owner said are fine
const Fine = z.object({ at: z.string() });
const fineState = (ctx: Ctx) => ctx.state('fine', (v) => Fine.parse(v));

/** What a clash is settled by: the two meetings, or, when both repeat, the two series and how they meet. */
export const pairOf = (a: CalEvent, b: CalEvent): string => ref([a.id, b.id].sort().join(' '));
const EVERY = 'every.';
type Times = Pick<CalEvent, 'start' | 'end'>;
const minutes = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 60_000);
/**
 * One for every day that two series meet in the same way: so far apart, and each so long. A day on which one is longer, or the
 * clocks of one zone moved and the other's did not, is another clash, perhaps a worse one. `of`: the whole meetings, when `a`
 * and `b` are one account's copies of them.
 */
export function everyPairOf(a: CalEvent, b: CalEvent, of: readonly [Times, Times] = [a, b]): string | null {
  if (!a.series || !b.series) return null;
  const [x, y] = [{ series: a.series, ...times(of[0]) }, { series: b.series, ...times(of[1]) }].sort((p, q) => (p.series < q.series ? -1 : 1));
  return `${EVERY}${ref([x.series, y.series, minutes(x.start, y.start), minutes(x.start, x.end), minutes(y.start, y.end)].join(' '))}`;
}
const times = ({ start, end }: Times): Times => ({ start, end });

/** Those kept, without the ones so old that the meetings are long over: a month, or a year for what repeats. */
export function fineOf(ctx: Ctx): string[] {
  const all = [...fineState(ctx).all()], now = ctx.now().getTime();
  const over = ([id, f]: (typeof all)[number]) => now - Date.parse(f.at) > (id.startsWith(EVERY) ? 365 : 30) * DAY_MS;
  for (const one of all) if (over(one)) fineState(ctx).delete(one[0]);
  return all.filter((one) => !over(one)).map(([id]) => id).sort();
}

export function setFine(ctx: Ctx, pair: string, fine = true): void {
  if (fine) fineState(ctx).set(pair, { at: ctx.now().toISOString() }); else fineState(ctx).delete(pair);
  if (ctx.data) ctx.save({ ...ctx.data, fine: fineOf(ctx) });
}

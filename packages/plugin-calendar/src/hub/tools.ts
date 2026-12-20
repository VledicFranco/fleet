// What Lysica can ask: the agenda and the free time, over every account and in the owner's own time zone. Facts are times,
// states and ids; titles and places are other people's words and go apart, by the account that holds them. The accounts
// nobody could read are named in the facts, so that she never calls an hour free that only looks it.
import { z, type AskedContext, type ToolDef, type ToolResult } from '@fleet/plugin-kit';
import { addDays, dayOf, instantOf, localIso, MINUTE_MS, weekday } from '../zone.ts';
import { DAYS_AHEAD, type Config, type Data } from './model.ts';
import { clashes, fineIn, freeTime, hoursOf, meetings, trusted, unknown, type Meeting, type Unknown } from './together.ts';

type All = ReadonlyArray<AskedContext<Config, Data>>;
const MAX_EVENTS = 150, MAX_SLOTS = 80;

const Days = z.number().int().min(1).max(DAYS_AHEAD);
const Hour = z.number().min(0).max(24);
const Agenda = z.object({ days: Days.default(1).describe('How many days, today the first') });
const Free = z.object({
  minutes: z.number().int().min(5).max(1440).default(30).describe('How long it has to be free for'),
  days: Days.default(5).describe('How many days, today the first'),
  from: Hour.optional().describe('The hour of the day to look from, 9 or 9.5. Left out: the owner\'s own, or 0 when `to` is before that'),
  to: Hour.optional().describe('The hour of the day to look until. Left out: the owner\'s own, or 24 when `from` is after that'),
}).refine((o) => (o.from ?? 0) < (o.to ?? 24), { path: ['to'], message: 'has to be after from' });

const missing = (lost: readonly Unknown[]) => lost.map((u) => ({ connection: u.instance, why: u.why, calendars: u.calendars }));

/** An account that is not set up is in no list here: the hub names it, and nothing is whole without it. */
type At = { missing: readonly string[] };
const NONE: At = { missing: [] };

export function agenda(all: All, raw: Record<string, unknown>, at_: At = NONE): ToolResult {
  const { days } = Agenda.parse(raw);
  const now = all[0].now(), zone = all[0].zone, at = now.toISOString();
  const today = dayOf(now.getTime(), zone), last = addDays(today, days - 1), end = new Date(instantOf(addDays(last, 1), 0, zone)).toISOString();
  const list = meetings(all);
  // As on the card: of what others share only the whole days, or a colleague's meetings would crowd out the owner's.
  const shown = list.filter((m) => (m.allDay ? m.start <= last && m.end >= today : m.own && m.start < end && (m.end > at || m.start >= at)));
  const first = shown.slice(0, MAX_EVENTS);
  const clash = clashes(first, now, fineIn(all));
  const time = (m: Meeting, t: string) => (m.allDay ? t : localIso(Date.parse(t), zone));
  return {
    facts: {
      from: today, to: last, complete: !unknown(all).length && !at_.missing.length, unknown: missing(unknown(all)),
      events: first.map((m) => ({
        id: m.id, start: time(m, m.start), end: time(m, m.end), allDay: m.allDay, busy: m.busy, tentative: m.tentative, own: m.own,
        join: m.video !== undefined, connections: m.by.map((i) => all[i].instance),
        clashesWith: clash.filter((c) => c.a.id === m.id || c.b.id === m.id).map((c) => (c.a.id === m.id ? c.b.id : c.a.id)),
      })),
      more: shown.length - first.length,
    },
    // Each account's own copy: a title must not travel with the grant of another account.
    words: Object.fromEntries(all.map((c, i) => [c.instance, Object.fromEntries(first.flatMap((m) => {
      const mine = trusted(m.copies.filter((x) => x.account === i).map((x) => x.event));
      const title = mine.find((e) => e.title)?.title, place = mine.find((e) => e.place)?.place;
      return title || place ? [[m.id, { ...(title ? { title } : {}), ...(place ? { place } : {}) }]] : [];
    }))])),
  };
}

export function freeSlots(all: All, raw: Record<string, unknown>, at: At = NONE): ToolResult {
  const o = Free.parse(raw);
  const now = all[0].now(), zone = all[0].zone, set = hoursOf(all);
  // «Free after seven?» is asked about the evening, not answered with the end of the working day.
  const from = o.from ?? (o.to === undefined || o.to > set.from ? set.from : 0), to = o.to ?? (from < set.to ? set.to : 24);
  const list = meetings(all), lost = unknown(all), today = dayOf(now.getTime(), zone);
  const slots = freeTime(list, { now, zone, days: o.days, from, to, minutes: o.minutes });
  const days = Array.from({ length: o.days }, (_, i) => addDays(today, i));
  return { facts: {
    complete: !lost.length && !at.missing.length, unknown: missing(lost), hours: { from, to }, minutes: o.minutes, days: o.days,
    slots: slots.slice(0, MAX_SLOTS).map((s) => ({
      weekday: weekday(s.day), start: localIso(s.from, zone), end: localIso(s.to, zone), minutes: Math.round((s.to - s.from) / MINUTE_MS),
    })), more: Math.max(0, slots.length - MAX_SLOTS),
    wholeDaysTaken: days.filter((d) => list.some((m) => m.allDay && m.busy && m.start <= d && d <= m.end)),
  } };
}

export const tools: Record<'agenda' | 'free_slots', ToolDef<Config, Data>> = {
  agenda: {
    description: 'What is in the owner\'s calendars from now on, over every connected account, copies of one meeting made one, with what clashes and the owner has not said is fine. Times are '
      + 'the owner\'s own. `tentative`: not settled, perhaps an invitation nobody answered. `own` false: a whole day in a calendar others share, such as a '
      + 'holiday. `complete` false: the connections under `unknown` may hold more, so say that those days are not certain. Read only.',
    input: Agenda, effect: 'read', words: true, run: agenda,
  },
  free_slots: {
    description: 'When the owner is free, over every connected account, between two hours of each day, in the owner\'s own time. A meeting they have not '
      + 'answered takes its time too. `complete` false: the connections under `unknown` could not be read, so a slot is free only in the others, and you must '
      + 'say which is missing. Read only.',
    input: Free, effect: 'read', words: false, run: freeSlots,
  },
};

// One calendar read from its secret iCal address, for an account whose administrator allows no login. The address is a
// password: it is checked, put together again from its parts, and never said. The text is cut down to the lines the day
// needs before node-ical parses it and spreads out what repeats, so nothing a stranger wrote reaches that library's log.
import ical, { type VEvent } from 'node-ical';
import { AuthNeeded, NeedsSetup, plain, ref } from '@fleet/plugin-kit';
import { addDays, zoneExists } from '../zone.ts';
import { refusal } from './google-login.ts';
import { eventOf, fineOf, timed, wholeDays, windowOf, type Cal, type CalEvent, type Ctx, type Window } from './model.ts';

const NOT_ONE = 'That is not a calendar\'s secret address. It starts with https://calendar.google.com/calendar/ical/ and ends with /basic.ics';

/** The address, put together again from its two parts, and the calendar's own id; null when it is not such an address. */
export function feedOf(given: string): { url: string; calendar: string } | null {
  const u = URL.parse(given.trim());
  if (!u || u.protocol !== 'https:' || u.hostname !== 'calendar.google.com' || u.port || u.username || u.password) return null;
  const parts = /^\/calendar\/ical\/([^/]+)\/([^/]+)\/basic\.ics$/.exec(u.pathname);
  if (!parts) return null;
  try {
    const [calendar, key] = [decodeURIComponent(parts[1]), decodeURIComponent(parts[2])];
    if (![calendar, key].every((p) => /^[\w.@#%+=-]+$/.test(p) && !/^\.+$/.test(p))) return null;
    return { calendar, url: `https://calendar.google.com/calendar/ical/${encodeURIComponent(calendar)}/${encodeURIComponent(key)}/basic.ics` };
  } catch { return null; }
}

// ------------------------------------------------------------ the text, before it is parsed
const KEPT = new Set([
  'BEGIN', 'END', 'UID', 'SEQUENCE', 'DTSTART', 'DTEND', 'DURATION', 'RRULE', 'RDATE', 'EXDATE', 'RECURRENCE-ID', 'SUMMARY', 'LOCATION', 'STATUS', 'TRANSP',
  'ATTENDEE', 'X-GOOGLE-CONFERENCE', 'X-WR-CALNAME',
]);
/** What these may hold; another value is left out, and the event with it when it needs it. */
const VALUES: Record<string, RegExp> = {
  DTSTART: /^[\dTZ]+$/, DTEND: /^[\dTZ]+$/, 'RECURRENCE-ID': /^[\dTZ]+$/, EXDATE: /^[\dTZ,]+$/,
  RDATE: /^[\dTZ,/P+HMSDW-]+$/, DURATION: /^[+-]?P[\dTDHMSW]+$/, RRULE: /^[A-Z0-9=;,+-]+$/i, SEQUENCE: /^\d{1,9}$/,
};
const ZONE = /;TZID=(?:"([^"]*)"|([^;:]*))/i;

/** One line as it may go on; null to leave it out. */
function line(raw: string): string | null {
  const name = /^[A-Za-z-]+/.exec(raw)?.[0].toUpperCase() ?? '';
  if (!KEPT.has(name)) return null;
  if (name === 'UID') return `UID:${ref(raw.slice(raw.indexOf(':') + 1).trim().replace(/@google\.com$/, ''))}`;
  if (!VALUES[name]) return raw;
  const named = ZONE.exec(raw);
  const zone = named ? named[1] ?? named[2] : null;
  const value = raw.slice(raw.lastIndexOf(':') + 1).trim();
  if (!VALUES[name].test(value)) return null;
  // A zone nobody knows is one word here: the event is then counted as one that cannot be placed.
  return `${name}${/;VALUE=DATE(?=[;:])/i.test(raw) ? ';VALUE=DATE' : ''}${zone === null ? '' : `;TZID=${zoneExists(zone) ? zone : 'Unknown'}`}:${value}`;
}

/** Zones are known by name here, and alarms are the calendar app's. */
const tidy = (text: string): string => text.replace(/\r?\n[ \t]/g, '')
  .replace(/^BEGIN:(VTIMEZONE|VALARM)\r?\n[\s\S]*?^END:\1\r?\n/gm, '').split(/\r?\n/).map(line).filter((l) => l !== null).join('\r\n');

// ------------------------------------------------------------ the events
/** Text, or text with parameters, as node-ical gives either. */
const said = (v: unknown): string => (typeof v === 'string' ? v : typeof (v as { val?: unknown } | null)?.val === 'string' ? (v as { val: string }).val : '');

/** The owner's own answer to an invitation: the feed has it under the calendar's own address. */
function answerOf(e: VEvent, owner: string): string {
  const all = [e.attendee ?? []].flat() as Array<string | { val?: string; params?: Record<string, unknown> }>;
  const me = all.find((a) => typeof a !== 'string' && a.val?.toLowerCase() === `mailto:${owner.toLowerCase()}`);
  return me && typeof me !== 'string' ? String(me.params?.PARTSTAT ?? '') : '';
}

/** A day as node-ical gives one: midnight on this computer's own clock. */
const two = (n: number) => String(n).padStart(2, '0');
const localDay = (d: Date): string => `${String(d.getFullYear()).padStart(4, '0')}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

/** Whether an added date (RDATE, which node-ical does not spread out) may fall in the window. */
const addedIn = (v: unknown, w: Window): boolean => {
  const near = (d: string) => {
    const t = Date.parse(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T12:00:00Z`);
    return t > w.from - 86_400_000 && t < w.to + 86_400_000;
  };
  return (JSON.stringify(v ?? '').match(/\d{8}/g) ?? []).some(near);
};

/** A feed's events in the window, spread out, and how many could not be placed. */
export async function eventsIn(text: string, w: Window, owner: string): Promise<{ title: string; events: CalEvent[]; lost: number }> {
  if (!/^\s*BEGIN:VCALENDAR/.test(text) || !/END:VCALENDAR\s*$/.test(text)) throw new Error('that is not a whole calendar');
  const parsed = await ical.async.parseICS(tidy(text));
  const events = new Map<string, CalEvent>();
  let lost = 0;
  for (const e of Object.values(parsed)) {
    if (e?.type !== 'VEVENT') continue;
    const v = e as VEvent & Record<string, unknown>;
    if (!(v.start instanceof Date) || Number.isNaN(v.start.getTime())) { lost++; continue; }
    if (addedIn(v.rdate, w)) lost++;
    let each: ReturnType<typeof ical.expandRecurringEvent>;
    const spread = (x: VEvent) => ical.expandRecurringEvent(x, { from: new Date(w.from), to: new Date(w.to), expandOngoing: true });
    // Single days of a series: a changed one is read as it is, since it can be a whole day in a series that is not, or the
    // other way round. Without the series itself (the owner is invited to some of its days) they are all there is, and
    // node-ical gives back only the first.
    const single = v.rrule ? [] : Object.values(v.recurrences ?? {}) as VEvent[];
    // A rule that repeats every second, or makes no sense, gives up instead of holding the hub.
    try { each = [...spread(v).flatMap((i) => (i.isOverride ? spread(i.event as VEvent) : [i])), ...single.flatMap(spread)]; } catch { lost++; continue; }
    for (const i of each) {
      const x = i.event as VEvent & Record<string, unknown>;
      const answer = answerOf(x, owner);
      if (x.status === 'CANCELLED' || answer === 'DECLINED') continue;
      const zone = i.start.tz;
      if (!i.isFullDay && (!zone || !zoneExists(zone))) { lost++; continue; }
      const when = i.isFullDay ? wholeDays(localDay(i.start), localDay(i.end)) : timed(i.start.getTime(), i.end.getTime());
      if (!when) { lost++; continue; }
      const out = eventOf({
        uid: x.uid, title: said(i.summary), place: said(x.location), video: said(x['GOOGLE-CONFERENCE']), open: undefined, when, own: true,
        ...(zone && (i.isRecurring || x.recurrenceid) ? { repeats: zone } : {}),
        busy: x.transparency !== 'TRANSPARENT', tentative: x.status === 'TENTATIVE' || answer === 'NEEDS-ACTION' || answer === 'TENTATIVE',
      });
      events.set(out.id, out);
    }
  }
  return { title: plain(said(parsed.vcalendar?.['WR-CALNAME' as never]), 80), events: [...events.values()], lost };
}

export async function readIcal(ctx: Ctx): Promise<void> {
  const given = ctx.secret('address');
  if (!given) throw new NeedsSetup('The calendar\'s secret address is missing');
  const feed = feedOf(given);
  if (!feed) throw new NeedsSetup(NOT_ONE);
  const res = await ctx.fetch(feed.url, { headers: { accept: 'text/calendar' } });
  if (res.status === 401) throw new AuthNeeded('Google wants a login at this address: copy the secret one, not the public one');
  if ([403, 404, 410].includes(res.status)) throw new NeedsSetup('Google no longer knows this address: copy the secret address again');
  if (!res.ok) throw await refusal(res, ctx.now());
  const w = windowOf(ctx.now(), ctx.zone);
  const { title, events, lost } = await eventsIn(await res.text(), w, feed.calendar);
  const cal: Cal = { id: ref(feed.calendar), title, state: lost ? 'partial' : 'read', own: true, at: ctx.now().toISOString(), events };
  ctx.log('read', { calendars: 1, whole: lost ? 0 : 1, events: events.length });
  ctx.save({ calendars: [cal], fine: fineOf(ctx) });
}

// Every calendar of a Google account, read from Google's Calendar MCP server. Google can hold a calendar back until the
// owner says yes: that question is kept, put to the owner with Google's own choices, and their answer sent with the very
// arguments it was asked about. Until then its days are not known, and nothing here makes them look empty.
import { plain, ref, z, type ActionResult } from '@fleet/plugin-kit';
import { instantFrom, zoneExists } from '../zone.ts';
import { callTool, type Args, type Reply } from './mcp.ts';
import { Ask, Cal, CalEvent, eventOf, fineOf, timed, wholeDays, windowOf, type CalState, type Ctx, type Found, type Window } from './model.ts';

const HOUR_MS = 3_600_000, DAY_MS = 24 * HOUR_MS;
const PAGES = 20;

// ------------------------------------------------------------ what Google answers, read as loosely as it can be
const text = z.string().nullish();
const When = z.object({ date: text, dateTime: text, timeZone: text });
const GoogleEvent = z.object({
  id: z.string().min(1), recurringEventId: text, status: text, summary: text, location: text, htmlLink: text, availability: text, eventType: text,
  start: When.nullish(), end: When.nullish(), recurrence: z.array(z.string()).nullish(),
  attendees: z.array(z.object({ self: z.boolean().nullish(), responseStatus: text })).nullish(),
  conferenceData: z.object({ videoEntryPoint: z.object({ uri: text }).nullish() }).nullish(),
});
const Events = z.object({ events: z.array(z.unknown()).nullish(), nextPageToken: text, accessRole: text, timeZone: text });
const Calendars = z.object({ calendars: z.array(z.object({ id: z.string().min(1), summary: text })).nullish(), nextPageToken: text });

/** Google's event as the day needs it. Null: it is not in the owner's day (called off, or declined). Undefined: it cannot be placed. */
export function found(raw: unknown, calendar: { own: boolean; timeZone?: string | null }): CalEvent | null | undefined {
  const p = GoogleEvent.safeParse(raw);
  if (!p.success) return undefined;
  const e = p.data;
  const mine = e.attendees?.find((a) => a.self)?.responseStatus;
  if (e.status === 'cancelled' || mine === 'declined') return null;
  let when: Found['when'] | null = null;
  if (e.start?.date) when = wholeDays(e.start.date, e.end?.date ?? '');
  else {
    const at = (w: z.infer<typeof When> | null | undefined) => (w?.dateTime ? instantFrom(w.dateTime, w.timeZone ?? calendar.timeZone ?? undefined) : null);
    const from = at(e.start), to = at(e.end);
    if (from !== null && to !== null) when = timed(from, to);
  }
  // A rule instead of its days: Google did not spread it out, and its start is only the first of them.
  if (!when || e.recurrence?.length) return undefined;
  // An instance's id is its series' and a time: without it, the same in another account read another way.
  const series = e.id.replace(/_\d{8}(T\d{6}Z)?$/, '');
  // The zone Google gives beside a time is the one the event was made in, whatever zone the time is written in.
  const zone = [e.start?.timeZone, calendar.timeZone].find((name) => name && zoneExists(name)) ?? 'UTC';
  return eventOf({
    uid: ref(series), ...(e.recurringEventId || series !== e.id ? { repeats: zone } : {}), title: e.summary, place: e.location, open: e.htmlLink,
    video: e.conferenceData?.videoEntryPoint?.uri, when, own: calendar.own,
    busy: e.availability !== 'AVAILABILITY_FREE', // birthdays and working places are not sent unless asked for
    tentative: e.status === 'tentative' || mine === 'needsAction' || mine === 'tentative', away: e.eventType === 'OUT_OF_OFFICE',
  });
}

// ------------------------------------------------------------ what Google asks the owner
/** What was read of a calendar before Google asked about its next page. */
const Before = z.object({ events: z.array(CalEvent), lost: z.number(), own: z.boolean() });
const Approval = z.object({
  calendar: z.string(), title: z.string(), status: z.enum(['waiting', 'refused', 'once']), at: z.string(),
  args: z.record(z.string(), z.union([z.string(), z.number()])), requestState: z.string(), ask: Ask, before: Before.optional(),
});
type Approval = z.infer<typeof Approval>;
const approvals = (ctx: Ctx) => ctx.state('approvals', (v) => Approval.parse(v));

/** A new login may be another account, so what Google asked in the one before is forgotten. A calendar the owner closed stays closed. */
export function forgetQuestions(ctx: Ctx): void { for (const [key, a] of approvals(ctx).all()) if (a.status !== 'refused') approvals(ctx).delete(key); }

interface Place { id: string; title: string }
const keyOf = (c: Place) => ref(c.id);
const calendar = (ctx: Ctx, c: Place, state: CalState, over: Partial<Cal> = {}): Cal => ({
  id: keyOf(c), title: c.title, state, own: true, at: ctx.now().toISOString(), events: [], ...over,
});

/**
 * While Google asks about a calendar or fails to give it, what was known of it stays: an invitation from outside is enough to
 * make Google ask, and a stranger must not empty the owner's day with one. The calendar's state says that it is not certain.
 * Where nothing was known, the pages that did come are.
 */
const keeping = (c: Cal, was: Cal | undefined): Cal => (
  was?.events.length && (c.state === 'waiting' || c.state === 'failed') ? { ...c, own: was.own, events: was.events } : c
);

const argsFor = (c: Place, w: Window): Args => {
  // As Google wants them: a clock's time, and the zone of that clock beside it.
  const clock = (ms: number) => new Date(ms).toISOString().slice(0, 19);
  return { calendarId: c.id, startTime: clock(w.from), endTime: clock(w.to), timeZone: 'UTC', orderBy: 'startTime', pageSize: 250 };
};

const NOTHING: z.infer<typeof Before> = { events: [], lost: 0, own: true };

/** Every page of a calendar's events from `args` on; `first`: the first of them, when it was already read; `before`: what came before it. */
async function eventsOf(ctx: Ctx, c: Place, args: Args, first?: Reply, before = NOTHING): Promise<Cal> {
  const events = new Map(before.events.map((e) => [e.id, e]));
  let { lost, own } = before, asked = args;
  for (let page = 0; page < PAGES; page++) {
    const r = page === 0 && first ? first : await callTool(ctx, 'list_events', asked);
    if (r.kind === 'no') return calendar(ctx, c, r.why === 'administrator' ? 'blocked' : 'failed');
    if (r.kind === 'ask') {
      // «Once» is for this one page: those already here would not come with it.
      const some = { events: [...events.values()], own };
      approvals(ctx).set(keyOf(c), {
        calendar: c.id, title: c.title, status: 'waiting', at: ctx.now().toISOString(), args: asked, requestState: r.requestState, ask: r.ask,
        ...(asked.pageToken ? { before: { ...some, lost } } : {}),
      });
      return calendar(ctx, c, 'waiting', { ask: r.ask, ...some });
    }
    const got = Events.parse(r.data);
    own = got.accessRole !== 'reader' && got.accessRole !== 'freeBusyReader' && got.accessRole !== 'none';
    for (const raw of got.events ?? []) {
      const e = found(raw, { own, timeZone: got.timeZone });
      if (e) events.set(e.id, e); else if (e === undefined) lost++;
    }
    if (!got.nextPageToken) return calendar(ctx, c, lost ? 'partial' : 'read', { own, events: [...events.values()] });
    asked = { ...args, pageToken: got.nextPageToken };
  }
  return calendar(ctx, c, 'partial', { own, events: [...events.values()] });
}

async function calendarsOf(ctx: Ctx): Promise<Place[]> {
  const out = new Map<string, Place>();
  let token = '';
  for (let page = 0; page < PAGES; page++) {
    const r = await callTool(ctx, 'list_calendars', { pageSize: 250, ...(token ? { pageToken: token } : {}) });
    if (r.kind !== 'data') throw new Error(r.kind === 'no' ? `Google did not list the calendars (${r.why})` : 'Google asks before it lists the calendars');
    const got = Calendars.parse(r.data);
    for (const c of got.calendars ?? []) out.set(c.id, { id: c.id, title: plain(c.summary, 80) });
    token = got.nextPageToken ?? '';
    if (!token) break;
  }
  // Every account has a calendar, and one left out would be a day that only looks free.
  if (token || !out.size) throw new Error('Google did not list all the calendars');
  return [...out.values()];
}

// ------------------------------------------------------------ reading, and the owner's answers
/** A question is put again after a day: the days it was about move on. So is one answered with «once». */
function settled(ctx: Ctx, key: string, before: Cal | undefined): Cal | null {
  const a = approvals(ctx).get(key);
  if (!a || (a.status !== 'refused' && ctx.now().getTime() - Date.parse(a.at) > DAY_MS)) return null;
  if (a.status === 'once') return before?.state === 'once' ? before : null;
  const c = { id: a.calendar, title: a.title };
  return a.status === 'refused' ? calendar(ctx, c, 'refused') : calendar(ctx, c, 'waiting', { at: a.at, ask: a.ask });
}

/** Others' calendars only give whole days, and every read counts against the project's 5,000 a day: theirs once an hour. */
const recent = (ctx: Ctx, c: Cal | undefined): boolean => c !== undefined && c.state === 'read' && !c.own && ctx.now().getTime() - Date.parse(c.at) < HOUR_MS;

export async function readGoogle(ctx: Ctx): Promise<void> {
  const window = windowOf(ctx.now(), ctx.zone);
  const places = await calendarsOf(ctx);
  const read = new Map<string, Cal>();
  for (const c of places) {
    const key = keyOf(c), before = ctx.data?.calendars.find((x) => x.id === key);
    if (!settled(ctx, key, before) && !recent(ctx, before)) read.set(key, await eventsOf(ctx, c, argsFor(c, window)));
  }
  for (const key of approvals(ctx).all().keys()) if (!places.some((c) => keyOf(c) === key)) approvals(ctx).delete(key);
  // Nothing is awaited from here: an answer the owner gave meanwhile is in the state, and what came of it in data newer than this read's.
  const calendars = places.map((c): Cal => {
    const key = keyOf(c), now = ctx.data?.calendars.find((x) => x.id === key), mine = read.get(key);
    return keeping(settled(ctx, key, now) ?? (mine && now && now.at > mine.at ? now : mine) ?? now ?? calendar(ctx, c, 'failed'), now);
  });
  if (calendars.length && calendars.every((c) => c.state === 'failed')) throw new Error('Google gave none of the calendars');
  ctx.log('read', {
    calendars: calendars.length, whole: calendars.filter((c) => c.state === 'read').length, events: calendars.reduce((n, c) => n + c.events.length, 0),
  });
  ctx.save({ calendars, fine: fineOf(ctx) });
}

function put(ctx: Ctx, c: Cal): void {
  if (ctx.data) ctx.save({ ...ctx.data, calendars: ctx.data.calendars.map((x) => (x.id === c.id ? keeping(c, x) : x)) });
}

const SAYS: Partial<Record<CalState, string>> = {
  read: 'Read, and kept up to date from now on', partial: 'Read, but not every event could be placed', waiting: 'Google asks again: answer it on the card',
  blocked: 'The account\'s administrator does not allow it',
};

/** The owner's answer to what Google asked about a calendar, as the choice Google offered. */
export async function answer(ctx: Ctx, key: string, choice: string): Promise<ActionResult> {
  const a = approvals(ctx).get(key);
  if (!a || a.status !== 'waiting' || !a.ask.choices.some((c) => c.value === choice)) return { message: 'Google no longer asks that' };
  const c = { id: a.calendar, title: a.title }, { before, ...said } = a;
  const r = await callTool(ctx, 'list_events', a.args, { requestState: a.requestState, choice });
  const at = ctx.now().toISOString();
  if (r.kind === 'no' && r.why === 'denied') {
    approvals(ctx).set(key, { ...said, status: 'refused', at });
    put(ctx, calendar(ctx, c, 'refused'));
    return { message: 'That calendar stays closed to Fleet' };
  }
  approvals(ctx).delete(key);
  const now = argsFor(c, windowOf(ctx.now(), ctx.zone));
  // «Always»: read as it is now. A question that ran out, or an answer Google did not take: it is put again, as Google puts it now.
  const anew = r.kind === 'no' || (r.kind === 'data' && choice.endsWith('_ALWAYS'));
  const read = await (anew ? eventsOf(ctx, c, now) : eventsOf(ctx, c, a.args, r, before));
  const once = r.kind === 'data' && !choice.endsWith('_ALWAYS') && (read.state === 'read' || read.state === 'partial');
  if (once) approvals(ctx).set(key, { ...said, status: 'once', at });
  put(ctx, once ? { ...read, state: 'once' } : read);
  return { message: once ? 'Read this once. Google will ask again tomorrow' : SAYS[read.state] ?? 'Google did not hand it over' };
}

/** The owner changed their mind about a calendar they refused: Google is asked, and asks, again. */
export async function askAgain(ctx: Ctx, key: string): Promise<ActionResult> {
  const a = approvals(ctx).get(key);
  if (!a) return { message: 'It is read already' };
  approvals(ctx).delete(key);
  const c = { id: a.calendar, title: a.title };
  put(ctx, await eventsOf(ctx, c, argsFor(c, windowOf(ctx.now(), ctx.zone))));
  return { message: SAYS[ctx.data?.calendars.find((x) => x.id === key)?.state ?? 'failed'] ?? 'Google did not hand it over' };
}

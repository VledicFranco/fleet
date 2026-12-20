// The one card over every account: what waits for the owner (clashes, and what Google asks), the rest of today, the first
// of each next day, and which days nobody knows. Pure. The page's own face draws the same day from `data`.
import { plain } from '@fleet/plugin-kit';
import type { CardAction, CardBlock, CardDraft, CardItem } from '@fleet/protocol';
import type { DayBlock, DayFace } from '../day.ts';
import { addDays, dayOf, instantOf, MINUTE_MS } from '../zone.ts';
import { DAYS_AHEAD, type Ask, type Cal, type Conn } from './model.ts';
import { clashes, fineIn, MAX_CLASHES, meetings, unknown, type Clash, type Meeting, type Unknown, type Why } from './together.ts';

const MAX_SHOWN = 20, MAX_WAITS = 50, MAX_TODAY = 30, MAX_CLOSED = 10, NEXT_DAYS = 6, MAX_BLOCKS = 120, MAX_BANNERS = 12, MAX_LATER = 6;
const VIDEO = 'M3 7h11v10H3zM14 11l7-4v10l-7-4';
const NO_TITLE = 'No title';

/** Google's choices as the card's actions: their ids here, and of more than four the ones that help a calendar that is read all day. */
export const CHOICES = {
  'allow-tool-always': 'ALLOW_TOOL_ALWAYS', 'allow-owner-always': 'ALLOW_OWNER_ALWAYS', 'deny-once': 'DENY_ONCE', 'allow-once': 'ALLOW_ONCE',
  'allow-resource-always': 'ALLOW_RESOURCE_ALWAYS', 'allow-audience-always': 'ALLOW_AUDIENCE_ALWAYS',
} as const;

const titleOf = (m: { title: string }) => m.title || NO_TITLE;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** «Join» is the thing to do only about when it begins, and only for a meeting the owner said yes to: anyone can send an invitation. */
function links(m: Meeting, now: Date): CardAction[] {
  const on = !m.tentative && Date.parse(m.start) <= now.getTime() + 10 * MINUTE_MS && Date.parse(m.end) > now.getTime();
  return [
    ...(m.video ? [{ id: 'join', label: 'Join', icon: VIDEO, href: m.video, ...(on ? { primary: true } : {}) }] : []),
    ...(m.open ? [{ id: 'open', label: 'Open', icon: 'calendar', href: m.open }] : []),
  ];
}

function itemOf(m: Meeting, all: readonly Conn[], now: Date): CardItem {
  const actions = links(m, now);
  return {
    id: m.id, instance: all[m.by[0]].instance, title: titleOf(m), tone: 'quiet', at: m.start, ...(m.end > m.start ? { until: m.end } : {}),
    ...(m.place || m.tentative ? { detail: [m.tentative ? 'Not settled' : '', m.place].filter(Boolean).join(' · ') } : {}), ...(actions.length ? { actions } : {}),
  };
}

/** The accounts that hold it, by the names the owner gave them. */
const inWhich = (m: Meeting, all: readonly Conn[]) => m.by.map((i) => plain(all[i].title, 60)).join(' and ');
/** One question, however often the two meet so: `times` in order, and it is drawn at the next. */
function clashItem(times: readonly Clash[], all: readonly Conn[]): CardItem {
  const c = times[0], often = times.length > 1 ? `, ${times.length} times in the next ${DAYS_AHEAD} days` : '';
  return {
    id: c.id, instance: all[c.a.by[0]].instance, title: `«${plain(titleOf(c.a), 120)}» and «${plain(titleOf(c.b), 120)}»`,
    tone: 'needs-you', icon: 'alert', at: c.start, until: c.end, actions: [{ id: 'fine', label: 'It\'s fine', icon: 'check' }],
    detail: `The first is in ${inWhich(c.a, all)}, the second in ${inWhich(c.b, all)}`
      + (c.repeats ? `. Both repeat${often}: «It's fine» holds for every day they overlap like this` : ''),
  };
}

/** The owner's answers to what Google asks, with Google's own words on them, and none of them recommended: what to open is theirs. */
function answers(ask: Ask): CardAction[] {
  const known = Object.entries(CHOICES).filter(([, value]) => ask.choices.some((c) => c.value === value)).slice(0, 4);
  return ask.choices.flatMap((c) => {
    const id = known.find(([, value]) => value === c.value)?.[0];
    return id ? [{ id, label: c.label }] : [];
  });
}

/** A calendar's line: what Google asks about it, or that the owner keeps it closed. Two accounts can hold one calendar, and each asks for itself. */
const calendarLine = (conn: Conn, c: Cal): string => `cal.${conn.instance}.${c.id}`;
/** The calendar a line of the card is about, from its id; null: the line is none of those. */
export const calendarOf = (item: string | null): string | null => (item?.startsWith('cal.') ? item.slice(item.lastIndexOf('.') + 1) : null);
const named = (c: Cal) => (c.title ? `«${plain(c.title, 80)}»` : 'a calendar');

function askItems(all: readonly Conn[]): CardItem[] {
  return all.flatMap((conn) => (conn.data?.calendars ?? []).filter((c) => c.state === 'waiting' && c.ask).map((c): CardItem => ({
    id: calendarLine(conn, c), instance: conn.instance, title: `Google asks before Fleet may read ${named(c)}`,
    detail: [c.ask!.question, c.ask!.message].filter(Boolean).join('\n'), tone: 'needs-you', icon: 'calendar', at: c.at, actions: answers(c.ask!),
  })));
}

const closedItems = (all: readonly Conn[]): CardItem[] => all.flatMap((conn) => {
  const closed = (conn.data?.calendars ?? []).filter((c) => c.state === 'refused');
  return closed.map((c): CardItem => ({
    id: calendarLine(conn, c), instance: conn.instance, title: `You keep ${named(c)} closed`, tone: 'quiet', actions: [{ id: 'ask-again', label: 'Ask again' }],
  }));
});

// ------------------------------------------------------------ what is said about what was read
const WHY: Record<Why, string> = {
  login: 'needs a login', starting: 'is being read', unread: 'could not be read again',
  waiting: 'waiting for your answer to Google', refused: 'closed by you', once: 'read only once, as you allowed',
  blocked: 'blocked by the administrator', partial: 'with events that could not be placed', failed: 'that Google did not give',
};
function coverage(all: readonly Conn[], lost: readonly Unknown[]): string {
  // What an account gave before its login ended, or before it failed, is still drawn, and not counted as read.
  const calendars = all.flatMap((c) => (c.health === 'ok' && c.data ? c.data.calendars : []));
  const read = calendars.filter((c) => c.state === 'read').length, others = calendars.filter((c) => !c.own).length;
  const missing = lost.map((u) => (u.calendars === null ? `«${u.title}» ${WHY[u.why]}` : `${count(u.calendars, 'calendar')} of «${u.title}» ${WHY[u.why]}`));
  return plain([
    ...(missing.length ? [`Days not known: ${missing.join('; ')}`] : []),
    `${count(read, 'calendar')} read in ${count(all.length, 'account')}, ${DAYS_AHEAD} days ahead`
      + (others ? `; of ${count(others, 'calendar')} of others only whole days` : ''),
  ].join('. '), 300);
}

/** `capped`: there may be more clashes, not looked for. */
function headline(o: { asks: number; clashes: number; capped: boolean; next?: Meeting; now?: Meeting; known: 'all' | 'some' | 'none' | 'soon' }): string {
  const clash = `${count(o.clashes, 'clash', 'clashes')}${o.capped ? ' or more' : ''}`;
  const waits = [...(o.clashes ? [clash] : []), ...(o.asks ? [`${count(o.asks, 'calendar')} to allow`] : [])];
  if (waits.length) return waits.join(', ');
  if (o.known === 'soon') return 'Reading your calendars';
  if (o.known === 'none') return 'Your day is not known';
  if (o.next) return `${o.known === 'all' ? 'Next' : 'Next known'}: ${plain(titleOf(o.next), 150)}`;
  if (o.now) return `Now: ${plain(titleOf(o.now), 150)}`;
  return o.known === 'all' ? 'Nothing more today' : 'Nothing more known today';
}

// ------------------------------------------------------------ the card
export function dayCard(all: readonly Conn[], { now, zone, missing = [] }: { now: Date; zone: string; missing?: readonly string[] }): CardDraft[] {
  if (!all.length) return [];
  const at = now.toISOString(), today = dayOf(now.getTime(), zone);
  const start = (day: string) => new Date(instantOf(day, 0, zone)).toISOString();
  const list = meetings(all);
  const on = (day: string) => {
    const from = start(day), to = start(addDays(day, 1));
    return list.filter((m) => (m.allDay ? m.start <= day && day <= m.end : m.own && m.start < to && (m.end > from || m.start >= from)));
  };

  const left = on(today).filter((m) => m.allDay || m.end > at || m.start >= at);
  const order = (m: Meeting) => (m.allDay ? '' : m.start);
  left.sort((a, b) => order(a).localeCompare(order(b)));
  // Of each day ahead the first whole day that begins and the first meeting: a look, not the whole week.
  const nextDays = Array.from({ length: NEXT_DAYS }, (_, i) => addDays(today, i + 1)).map((day) => on(day).filter((m) => m.start >= (m.allDay ? day : start(day))));
  const ahead = nextDays.flatMap((begun) => [begun.find((m) => m.allDay), begun.find((m) => !m.allDay)].filter((m) => m !== undefined));

  const open = clashes(list, now, fineIn(all)), questions = [...Map.groupBy(open, (c) => c.id).values()];
  const asks = askItems(all), closed = closedItems(all), lost = unknown(all);
  const waits = [...questions.slice(0, MAX_SHOWN).map((times) => clashItem(times, all)), ...asks].slice(0, MAX_WAITS);
  const none = all.every((c) => c.data === null);
  const block = (title: string, items: CardItem[], more = 0): CardBlock[] => (
    items.length || more > 0 ? [{ type: 'list', title, items, ...(more > 0 ? { more } : {}) }] : []
  );
  const timed = left.filter((m) => !m.allDay);

  return [{
    id: 'day', kind: 'day', title: 'Your day', icon: 'calendar', size: 'l', tone: waits.length ? 'needs-you' : none ? 'unknown' : 'quiet',
    headline: headline({
      asks: asks.length, clashes: questions.length, capped: open.length === MAX_CLASHES,
      next: timed.find((m) => m.start > at), now: timed.find((m) => m.start <= at),
      known: none ? (all.every((c) => c.health === 'starting') ? 'soon' : 'none') : lost.length || missing.length ? 'some' : 'all',
    }),
    blocks: [
      ...block('For you', waits, questions.length + asks.length - waits.length),
      ...block('Today', left.slice(0, MAX_TODAY).map((m) => itemOf(m, all, now)), left.length - MAX_TODAY),
      ...block('First of each next day', ahead.map((m) => itemOf(m, all, now)), nextDays.flat().length - ahead.length),
      ...block('Closed', closed.slice(0, MAX_CLOSED), closed.length - MAX_CLOSED),
    ],
    coverage: coverage(all, lost),
    data: faceOf(all, list, open, { lost, missing, today, start, now }),
  }];
}

/** The day for the page's own face: no address in it, since every link is an item's. */
function faceOf(
  all: readonly Conn[], list: readonly Meeting[], open: readonly Clash[],
  o: { lost: readonly Unknown[]; missing: readonly string[]; today: string; start: (day: string) => string; now: Date }
): DayFace {
  const inClash = new Set(open.flatMap((c) => [c.a.id, c.b.id]));
  const blockOf = (m: Meeting): DayBlock => ({
    id: m.id, start: m.start, end: m.end, title: plain(titleOf(m), 100), by: m.by,
    ...(inClash.has(m.id) ? { clash: true } : {}), ...(m.tentative ? { tentative: true } : {}),
  });
  const mine = list.filter((m) => !m.allDay && m.own);
  const [from, next, to] = [o.start(o.today), o.start(addDays(o.today, 1)), o.start(addDays(o.today, 2))];
  const ahead = mine.filter((m) => m.start >= next);
  const firstDay = ahead.length
    ? Array.from({ length: DAYS_AHEAD + 1 }, (_, i) => addDays(o.today, i + 1)).find((d) => ahead[0].start < o.start(addDays(d, 1))) : undefined;
  const both = mine.filter((m) => m.start < to && (m.end > from || m.start >= from));
  // Too many for the card: first those that are long over, which the canvas does not draw.
  const over = new Date(o.now.getTime() - 3_600_000).toISOString();
  const blocks = (both.length > MAX_BLOCKS ? both.filter((m) => m.end > over) : both).slice(0, MAX_BLOCKS);
  const later = firstDay ? ahead.filter((m) => m.start < o.start(addDays(firstDay, 1))) : [];
  const more = later.slice(MAX_LATER).filter((m) => !blocks.includes(m)).length;
  return {
    accounts: [
      ...all.map((c, i) => ({ id: c.instance, title: plain(c.title, 60), known: !o.lost.some((u) => u.account === i) })),
      // Not set up, they gave nothing, and an hour that looks empty may be taken there.
      ...o.missing.map((title, i) => ({ id: `missing.${i}`, title: plain(title, 60), known: false })),
    ],
    blocks: blocks.map(blockOf),
    banners: list.filter((m) => m.allDay && m.start <= addDays(o.today, 1) && m.end >= o.today)
      .slice(0, MAX_BANNERS).map((m) => ({ id: m.id, from: m.start, to: m.end, title: plain(titleOf(m), 100), by: m.by })),
    later: later.slice(0, MAX_LATER).map(blockOf), ...(more ? { laterMore: more } : {}),
  };
}


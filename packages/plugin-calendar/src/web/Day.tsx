// The owner's day as a timeline: the hours, every account's meetings, where now is, and what comes after. Two stand side by
// side where they would lie on each other as they are drawn: they overlap, or the first is so short that its name takes
// more height than its time. On the canvas it is the next few hours in a fixed box; opened it is the whole day and its lines
// with their buttons; where the next hours are empty, the canvas says what comes after them instead. An account that could
// not be read is marked, so an empty hour never passes for a free one.
import type { CSSProperties, ReactNode } from 'react';
import type { FaceProps } from '@fleet/plugin-kit/web';
import type { CardAction, CardItem } from '@fleet/protocol';
import { dayFace, hours, placed, type DayBanner, type DayBlock, type DayFace, type Placed } from '../day.ts';
import { addDays, dayOf, instantOf, MINUTE_MS } from '../zone.ts';

const HOUR_MS = 60 * MINUTE_MS;
/** On the canvas no block is drawn lower than this, a line of its name in the lowest card. */
const LOW_MS = 55 * MINUTE_MS;
/** Each account's own hue, none of them the page's amber or red: those mean something. */
const HUES = [236, 158, 200, 286, 112, 322, 182, 262];
const hue = (account: number): CSSProperties => ({ '--cal-hue': HUES[account % HUES.length] }) as CSSProperties;

const here = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;
const clock = (ms: number) => new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(ms);
const hourName = (ms: number) => new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).format(ms);
/** A day's name; a day is the same everywhere, so it is written as it is. */
function dayName(day: string, today: string): string {
  if (day === today) return 'Today';
  if (day === addDays(today, 1)) return 'Tomorrow';
  return new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(Date.parse(`${day}T00:00:00Z`));
}

/** When a line of the card is, as the owner reads it. */
export function when(item: Pick<CardItem, 'at' | 'until'>, today: string, zone: string): string {
  if (!item.at) return '';
  if (!item.at.includes('T')) return [...new Set([item.at, item.until ?? item.at])].map((day) => dayName(day, today)).join(' – ');
  const from = Date.parse(item.at), to = item.until?.includes('T') ? Date.parse(item.until) : null;
  const moment = (ms: number, named: boolean) => `${named ? `${dayName(dayOf(ms, zone), today)}, ` : ''}${clock(ms)}`;
  // Over a night the hour says enough; a day or more later it does not.
  return [moment(from, dayOf(from, zone) !== today), ...(to === null ? [] : [moment(to, to - from >= 24 * HOUR_MS)])].join(' – ');
}

/** What the timeline shows: on the canvas from an hour ago for six hours, opened the day as it is lived, with all that is in it. */
export function span(face: DayFace, where: FaceProps['where'], now: number, zone: string): { from: number; to: number; midnight: number } {
  const today = dayOf(now, zone), midnight = instantOf(today, 0, zone), end = instantOf(addDays(today, 1), 0, zone);
  if (where === 'card') return { from: now - HOUR_MS, to: now + 5 * HOUR_MS, midnight };
  const mine = face.blocks.map((b) => ({ from: Math.max(Date.parse(b.start), midnight), to: Math.min(Date.parse(b.end), end) }))
    .filter((b) => b.from < end && b.to > midnight);
  const from = Math.min(instantOf(today, 7 * 60, zone), now - HOUR_MS / 2, ...mine.map((b) => b.from));
  const to = Math.max(instantOf(today, 21 * 60, zone), now + HOUR_MS / 2, ...mine.map((b) => b.to));
  return { from: Math.max(midnight, from), to: Math.min(end, to), midnight };
}

interface Draw { face: DayFace; props: FaceProps; now: number; zone: string; today: string; items: ReadonlyMap<string, CardItem> }

/** Where a link goes: whoever sent the invitation chose it. */
const hostOf = (href: string): string => URL.parse(href)?.hostname.replace(/^www\./, '') ?? '';

/** A press on a button of the face is not also a press on the card under it. */
function Button({ a, item, d, of }: { a: CardAction; item: string; d: Draw; of?: string }) {
  const kind = `cal-btn${a.primary ? ' cal-primary' : ''}`;
  const host = a.href ? hostOf(a.href) : '';
  return (
    <button type="button" className={kind} title={host || undefined} disabled={d.props.lost && !a.href} aria-disabled={d.props.busy(a.id, item) || undefined}
      onClick={(e) => { e.stopPropagation(); d.props.act(a.id, item); }}>
      {a.label}{of && <span className="cal-title">{of}</span>}{host && <span className="cal-host">{host}</span>}
    </button>
  );
}

function Block({ p, at, d }: { p: Placed; at: (ms: number) => number; d: Draw }) {
  const { block } = p, start = Date.parse(block.start), end = Date.parse(block.end);
  const marks = [
    end <= d.now && start < d.now ? 'cal-past' : '', block.clash ? 'cal-clash' : '', block.tentative ? 'cal-tentative' : '',
  ].filter(Boolean).join(' ');
  const who = block.by.map((i) => d.face.accounts[i]?.title).filter(Boolean).join(', ');
  const time = when({ at: block.start, until: block.end }, d.today, d.zone);
  const says = `${block.title}, ${time}, ${who}${block.clash ? ', clashes' : ''}${block.tentative ? ', not settled' : ''}`;
  return (
    <div role="listitem" aria-label={says} title={says} className={`cal-block ${marks}`}
      style={{ ...hue(block.by[0]), top: `${at(p.from)}%`, height: `${at(p.to) - at(p.from)}%`, left: `${(p.lane / p.of) * 100}%`, width: `${100 / p.of}%` }}>
      <span className="cal-body">
        {block.clash && <b className="cal-mark" aria-hidden="true">!</b>}
        <span className="cal-title">{block.title}</span>
        {d.props.where === 'panel' && <span className="cal-when">{time}</span>}
        {block.by.length > 1 && <span className="cal-dots" aria-hidden="true">{block.by.slice(0, 4).map((i) => <i key={i} style={hue(i)} />)}</span>}
      </span>
    </div>
  );
}

/** The hours, each named where its name fits under its line: not the last one, at the edge. */
function Timeline({ d, window: { from, to, midnight } }: { d: Draw; window: ReturnType<typeof span> }) {
  const at = (ms: number) => ((ms - from) / (to - from)) * 100;
  const shown = placed(d.face.blocks, from, to, d.props.where === 'card' ? LOW_MS : 28 * MINUTE_MS);
  const next = instantOf(addDays(d.today, 1), 0, d.zone);
  const unsure = d.face.accounts.some((a) => !a.known);
  const tall = d.props.where === 'panel' ? { height: `${Math.round(((to - from) / HOUR_MS) * 46)}px` } : undefined;
  return (
    <div className={`cal-line${unsure ? ' cal-unsure' : ''}`} style={tall}>
      {hours(midnight, from, to).map((h) => (
        <div key={h} className={`cal-hour${h === next ? ' cal-midnight' : ''}`} style={{ top: `${at(h)}%` }}>
          {to - h >= 35 * MINUTE_MS && <span>{h === next ? 'Tomorrow' : hourName(h)}</span>}
        </div>
      ))}
      <div className="cal-blocks" role="list">{shown.map((p) => <Block key={p.block.id} p={p} at={at} d={d} />)}</div>
      {!shown.length && <p className="cal-empty">{unsure ? 'Nothing known here' : 'Nothing planned'}</p>}
      <div className="cal-now" style={{ top: `${at(d.now)}%` }} aria-hidden="true" />
    </div>
  );
}

const Banner = ({ b }: { b: DayBanner }) => <span className="cal-banner" style={hue(b.by[0])} title={b.title}>{b.title}</span>;

/** What comes after the timeline, by day: at most `limit`, and how many more the last day told of has. */
function Later({ blocks, limit, d }: { blocks: readonly DayBlock[]; limit: number; d: Draw }) {
  const dayIs = (b: DayBlock) => dayOf(Date.parse(b.start), d.zone);
  const shown = blocks.slice(0, limit), last = shown.length ? dayIs(shown[shown.length - 1]) : null;
  if (last === null) return null;
  const isLast = (b: DayBlock) => dayIs(b) === last;
  const more = blocks.slice(limit).filter(isLast).length + (d.face.later.some(isLast) ? d.face.laterMore ?? 0 : 0);
  return (
    <div className="cal-later">
      {[...Map.groupBy(shown, dayIs)].map(([day, some]) => [
        <b key={day}>{day === d.today ? 'Later today' : dayName(day, d.today)}</b>,
        ...some.map((b) => (
          <span key={b.id} className={`cal-row${b.tentative ? ' cal-open' : ''}`} style={hue(b.by[0])}>
            <i /><time>{clock(Date.parse(b.start))}</time><span className="cal-title">{b.title}</span>
            {b.tentative && <span className="cal-more">not settled</span>}{b.clash && <b className="cal-mark" aria-label="clashes">!</b>}
          </span>
        )),
      ])}
      {more > 0 && <span className="cal-more">and {more} more</span>}
    </div>
  );
}

/**
 * On the canvas, what can be joined about now, as buttons of a size to press: a block of the day is too low for one. There is
 * room for two: what the owner said yes to comes first, since anyone can send an invitation, and then what began last, since
 * who wants to join is hardly late by hours.
 */
function Joins({ d }: { d: Draw }) {
  const now = d.face.blocks.filter((b) => Date.parse(b.start) <= d.now + 15 * MINUTE_MS && Date.parse(b.end) > d.now)
    .sort((a, b) => Number(a.tentative ?? false) - Number(b.tentative ?? false) || b.start.localeCompare(a.start))
    .flatMap((b) => (d.items.get(b.id)?.actions ?? []).filter((a) => a.id === 'join').map((a) => ({ a, b })));
  if (!now.length) return null;
  return <div className="cal-joins">{now.slice(0, 2).map(({ a, b }) => <Button key={b.id} a={a} item={b.id} of={b.title} d={d} />)}</div>;
}

/** The canvas: the next hours while there is anything in them, and what comes after; else only that, with room for more of it. */
function Ahead({ d }: { d: Draw }) {
  const window = span(d.face, 'card', d.now, d.zone);
  const { blocks, later, accounts } = d.face;
  // What begins at the very edge has no room there for its name: it is told with what comes after.
  const edge = window.to - LOW_MS, inside = (b: DayBlock) => Date.parse(b.start) <= edge;
  const busy = blocks.some((b) => inside(b) && Date.parse(b.end) > d.now);
  const after = [...new Map([...blocks, ...later].filter((b) => !inside(b)).map((b) => [b.id, b])).values()];
  if (busy) return <><Timeline d={{ ...d, face: { ...d.face, blocks: blocks.filter(inside) } }} window={window} /><Later blocks={after} limit={2} d={d} /></>;
  return (
    <div className="cal-ahead">
      <p>{accounts.some((a) => !a.known) ? 'Nothing known in the next hours' : 'Nothing in the next hours'}</p>
      <Later blocks={after} limit={6} d={d} />
    </div>
  );
}

/** The card's own lines with all their buttons: what waits for the owner first, as the hub put them. */
function Lines({ d }: { d: Draw }): ReactNode {
  return d.props.card.blocks.map((block, n) => (block.type !== 'list' ? null : (
    <section key={n} className="cal-list">
      {block.title && <h4>{block.title}</h4>}
      {block.items.map((i) => {
        const account = d.face.accounts.findIndex((a) => a.id === i.instance);
        // A clash is between accounts: its own words say which.
        const named = d.face.accounts.length > 1 && !i.actions?.some((a) => a.id === 'fine');
        return (
          <div key={i.id} className={`cal-item${i.tone === 'needs-you' ? ' cal-needs' : ''}`} style={hue(Math.max(0, account))}>
            <i title={d.face.accounts[account]?.title} />
            <div>
              <span className="cal-title">{i.title}</span>
              <span className="cal-when">{[when(i, d.today, d.zone), named ? d.face.accounts[account]?.title : ''].filter(Boolean).join(' · ')}</span>
              {i.detail && <p>{i.detail}</p>}
            </div>
            {i.actions && <span className="cal-acts">{i.actions.map((a) => <Button key={a.id} a={a} item={i.id} d={d} />)}</span>}
          </div>
        );
      })}
      {block.more ? <p className="cal-more">and {block.more} more</p> : null}
    </section>
  )));
}

export function Day(props: FaceProps) {
  const face = dayFace(props.card.data);
  if (!face) return props.blocks;
  const zone = here(), now = props.now.getTime(), today = dayOf(now, zone);
  const items = new Map(props.card.blocks.flatMap((b) => (b.type === 'list' ? b.items : [])).map((i) => [i.id, i]));
  const d: Draw = { face, props, now, zone, today, items };
  const banners = face.banners.filter((b) => b.from <= today && today <= b.to);
  const wide = props.where === 'panel', shown = banners.slice(0, wide ? 12 : 3);
  return (
    <div className={`cal-face cal-in-${props.where}`}>
      <div className="cal-who">
        {face.accounts.map((a, i) => (
          <span key={a.id} className={a.known ? '' : 'cal-not-known'} style={hue(i)} title={a.known ? a.title : `${a.title}: its days are not all known`}>
            <i />{a.title}{a.known ? '' : ' ?'}
          </span>
        ))}
      </div>
      {banners.length > 0 && (
        <div className="cal-banners">
          {shown.map((b) => <Banner key={b.id} b={b} />)}{banners.length > shown.length && <span className="cal-rest">+{banners.length - shown.length}</span>}
        </div>
      )}
      {wide
        ? <div className="cal-two"><div className="cal-lists"><Lines d={d} /></div><Timeline d={d} window={span(face, 'panel', now, zone)} /></div>
        : <><Joins d={d} /><Ahead d={d} /></>}
    </div>
  );
}

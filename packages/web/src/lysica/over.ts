// What of hers stands over her line (UX.md rule 10), what her open conversation opens at, and which of her replies count as seen (A-25, ADR-041).
// Whether anything stands over the line goes by where her conversation is, never by what is in sight in it: a strip laid by a measure it changes itself comes and goes. Where her
// line stands alone, on another of her tabs and while she sleeps that is each of her words on ended work until it was read, and, alone, the newest answer somebody asked
// for; no reply to anything else takes their place. Alone, her newest reply that is not laid there, for nobody asked for it or this page cannot place it, is marked in one line instead
// (`marked`). The open conversation has all of them in it, also what an earlier session of hers said, opens at the oldest and says of any other where it is (`useWatch`).
// Seen is one number for all of the owner's devices (`lysica.seen`), so a page moves it only while they are at it, to a reply whose words were in sight to their end or that they closed or
// answered, never past words on ended work that were not, and never further than the hub has said what of those is still to be seen. While a page that comes back waits for that (`useHere`), what
// stood there as it was left stays, but for what the owner closes or another device showed: nothing is laid, marked or counted.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { savedTold, seenElsewhere, type LysicaStatus, type Reply } from '../data/index.ts';
import { useMedia } from '../kit/index.ts';
import { onEndedWork, wanted, type ThreadItem } from './chat.ts';
import { markSeen, seenReply } from './her.ts';
import type { useReading } from './reading.tsx';
import { AGAIN_MS } from './useLysica.ts';

/** One of her replies over her line. `at`: since when it is there. `work`: what she said of work that ended; any other gives its place to the next that somebody asked for. */
export interface Said { id: number; at: number; text: string; work: boolean }

/** How much of it is drawn in `within`, not scrolled or cut out of any of them, in pixels. */
function shown(e: Element, within: readonly Element[]): number {
  const own = e.getBoundingClientRect(), all = within.map((w) => w.getBoundingClientRect());
  return own.height > 0 ? Math.min(own.bottom, ...all.map((b) => b.bottom)) - Math.max(own.top, ...all.map((b) => b.top)) : 0;
}
/** Whether any of it stands there: about half a line. */
export const inView = (e: Element, within: readonly Element[]): boolean => shown(e, within) >= 10;
/** Whether the end of it does: of what scrolls, the rest was scrolled past, or is in sight as well. */
export const toItsEnd = (e: Element, within: readonly Element[]): boolean => inView(e, within) && within.every((w) => e.getBoundingClientRect().bottom <= w.getBoundingClientRect().bottom + 2);
/** Whether its box holds all of its words, and the stylesheet cut none. */
const uncut = (e: Element): boolean => e.scrollHeight <= e.clientHeight + 2 && e.scrollWidth <= e.clientWidth + 2;

/** In less than this the button «New» would lie over all there is to read, for as long as a reply is unread: there it says only what just came. */
const ROOM_PX = 72;
/** And in less than this over the end of the reply that is read there: it says that one is unread once that end was in sight. */
const LOW_PX = 110;
/**
 * Tells which of the `watched` replies are in sight to the end of their words: at each drawing (one a second at the least), and as `look` is called, when the reader scrolls. `missed`: the
 * first of the `unread` that is not in sight at all, and whether it is further up.
 */
export function useWatch(reading: ReturnType<typeof useReading>, watched: readonly number[], unread: readonly number[], tell?: (ids: readonly number[] | null) => void) {
  const [missed, setMissed] = useState<{ id: number; above: boolean } | null>(null);
  const look = () => {
    const box = reading.box.current!, page = box.closest('.lys'), within = page ? [box, page] : [box];
    if (!tell || reading.passes()) return;
    const words = (id: number) => { const e = reading.line(id); return e?.querySelector('.lys-bubble') ?? e; };
    tell(box.clientHeight ? watched.filter((id) => { const e = words(id); return !!e && toItsEnd(e, within); }) : null);
    const high = box.clientHeight, reads = high < LOW_PX && unread.some((x) => { const e = words(x); return !!e && inView(e, within) && !toItsEnd(e, within); });
    const id = high < ROOM_PX || reads ? undefined : unread.find((x) => { const e = words(x); return !!e && !inView(e, within); });
    const next = id === undefined ? null : { id, above: words(id)!.getBoundingClientRect().top < box.getBoundingClientRect().top };
    setMissed((had) => (had?.id === next?.id && had?.above === next?.above ? had : next));
  };
  useLayoutEffect(look);
  useEffect(() => () => tell?.(null), [tell]);
  return { look, missed };
}

/** With one more over her line, the oldest first. */
export const withSaid = (all: readonly Said[], next: Said): Said[] => [...all.filter((x) => x.id !== next.id && (x.work || next.work)), next].sort((a, b) => a.id - b.id);

const inOrder = <T extends { id: number }>(all: readonly T[]): T[] => [...new Map(all.map((x) => [x.id, x])).values()].sort((a, b) => a.id - b.id);
/**
 * What she said of ended work that no device has shown yet, the oldest first. The hub knows it for every session of hers, up to `upTo` (useLysica.ts); of what came after that, this page's
 * conversation tells. `upTo` null: the hub says nothing of it, and the conversation all.
 */
export const workToSee = (items: readonly ThreadItem[], status: Pick<LysicaStatus, 'endedWork'> | null, upTo: number | null, seen: number): Reply[] =>
  inOrder<Reply>([...onEndedWork(items).filter((r) => upTo === null || r.id > upTo), ...(upTo ? status?.endedWork ?? [] : [])]).filter((r) => r.id > seen);

/** The newest answer somebody asked for, not of ended work, that the owner has yet to see; null: there is none. Words of theirs after it are no sign that they saw it: an order waits behind her answer to the one before (what they do answer on a page counts as seen there, `answers`). */
export function askedToRead(items: readonly ThreadItem[], newest: Reply | null, work: ReadonlySet<number>, seen: number): Reply | null {
  const is = (id: number) => id > seen && !work.has(id) && wanted(items, id);
  return newest && is(newest.id) ? newest : items.findLast((i): i is Extract<ThreadItem, { kind: 'her' }> => i.kind === 'her' && is(i.id)) ?? null;
}

/** How far the owner has seen her replies: to the newest of `ids` in `sight`, no further than `most`, with none of `work` before it that is not. 0: to none of them. */
export function seenUpTo(ids: readonly number[], work: ReadonlySet<number>, sight: (id: number) => boolean, most = Infinity): number {
  const all = [...new Set(ids)].sort((a, b) => a - b), missed = all.find((id) => work.has(id) && !sight(id)) ?? Infinity;
  return all.findLast((id) => id < missed && id <= most && sight(id)) ?? 0;
}

const visible = () => document.visibilityState !== 'hidden';
/** Whether the page is on show, and knows since then what the owner saw on another device: it asks each time it comes back, and as it opened where it was not told (app/App.tsx, `loadSaved`). */
function useHere(refresh: () => Promise<void>): boolean {
  const [at, setAt] = useState(() => ({ on: visible(), known: visible() && savedTold() }));
  useEffect(() => {
    const look = () => setAt((was) => (was.on === visible() ? was : { on: visible(), known: false }));
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);
  useEffect(() => {
    if (!at.on || at.known) return undefined;
    let over = false, again: ReturnType<typeof setTimeout> | undefined;
    const ask = () => {
      void Promise.all([seenElsewhere(), refresh()]).then(() => { if (!over) setAt({ on: true, known: true }); }, () => { if (!over) again = setTimeout(ask, AGAIN_MS); });
    };
    ask();
    return () => { over = true; clearTimeout(again); };
  }, [at, refresh]);
  return at.on && at.known;
}

const ACTS = ['keydown', 'pointerdown', 'wheel'] as const;
/**
 * Whether the owner did anything on the page since the reply `id` was there: where her conversation is in sight whether anybody looks or not (`acts`), only that says that they are at it. What
 * they do while her line stands alone counts too, so the tap that opens the conversation does, and one that opens by itself, as a question over it goes, is no sign of them. Not what they do on a
 * page or a dialog that lies over it (`covered`): that says nothing of what is under it.
 */
function useActed(id: number, acts: boolean, covered: boolean): boolean {
  const [acted, setActed] = useState(-1);
  useEffect(() => {
    if (covered) return undefined;
    const act = () => setActed(id);
    for (const what of ACTS) window.addEventListener(what, act, { capture: true, passive: true });
    return () => { for (const what of ACTS) window.removeEventListener(what, act, true); };
  }, [id, covered]);
  return !acts || acted >= id;
}

/** How many things over her line have room there, and how many lines each: seven in all (UX.md rule 10), three in a low window or over the mark, which takes a row of its own. */
export function roomOver(all: number, low: boolean): { things: number; lines: number } {
  const most = low ? 3 : 7, things = all > most ? most - 1 : all;
  return { things, lines: Math.max(1, Math.floor((most - (all > things ? 1 : 0)) / Math.max(1, things))) };
}

export interface Over {
  /** What stands there, the oldest first, how many lines each has at most, and how many more there is no room for. */
  over: readonly Said[]; lines: number; more: number;
  /** Where these are drawn, each a child of it in this order. */
  strip: RefObject<HTMLSpanElement>;
  /** Her newest reply where only her line is drawn and it is not laid over it: one nobody asked for (to Fleet's note about outside events or idle workers), or one this page cannot place. Said in one line. */
  marked: Reply | null;
  /** Her conversation as it is drawn: `drawn`, and what she said of ended work that this page has from the hub alone. */
  whole: ThreadItem[];
  /** What the owner has yet to read in it, the oldest first; null: that is not known just now, for the page is out of sight, or has not asked since. And what it opens at: the first of them, or what stood over the line until then. Null: at her newest answer. `led`: they pressed what leads there (`leads`); null is its end then. */
  unread: readonly number[] | null; opensAt: number | null; led: boolean;
  /** The replies the conversation looks out for (Thread.tsx, `watched`), and which of them it had in sight to their end; null: it is not drawn. */
  watched: readonly number[]; onSight: (ids: readonly number[] | null) => void;
  /** An answer came to the open page. One that comes while that waits for the hub's word is laid after it, as all that came meanwhile. */
  came: (id: number, text: string) => void;
  /** All that stands there is closed: seen, whole or not. And the mark is. */
  close: () => void; unmark: () => void;
  /** The owner goes to the conversation by the words that stand there; by the mark, and what that tells of is seen by it, where the conversation holds it; or by words of their own that wait at its end to be sent as theirs. */
  leads: (by: 'said' | 'marked' | 'sent') => void;
  /** Words of the owner's, begun at `begun`, are on their way: what stood there by then was read, and gives way to them; where she did not take them (`failed`), it is back. */
  answers: (begun: number) => { taken: () => void; failed: () => void };
}

const NONE: readonly number[] = [];
/** The same list for as long as it holds the same: what goes by it is not made anew. */
const useIds = (ids: readonly number[]): readonly number[] => { const key = ids.join(' '); return useMemo(() => (key ? key.split(' ').map(Number) : NONE), [key]); };

/**
 * `items`: her conversation. `drawn`: as the page shows it. `newest`: her newest reply. `loaded`: her earlier conversation is there, or does not come; `placed`: this page holds what the newest answers. `upTo`: how far the hub has said what of ended work is still to be seen (useLysica.ts). `log`: which log of the hub's the
 * numbers are of. `alone`: only her line is drawn. `thread`: the conversation is open, or would be if her line were not alone. `covered`: a page or a dialog lies over all of it.
 * `greeted`: the hub has said all that waits for the owner (data/ws.ts): a question folded over her line leaves her words fewer lines there (pane.css), and what was whole for a moment before it came was in nobody's sight.
 */
export function useOver({ items, drawn, newest, loaded, placed, upTo, status, refresh, sid, log, alone, thread, covered, greeted }: {
  items: readonly ThreadItem[]; drawn: ThreadItem[]; newest: Reply | null; loaded: boolean; placed: boolean; upTo: number | null; status: LysicaStatus | null; refresh: () => Promise<void>; sid: string | null; log: number;
  alone: boolean; thread: boolean; covered: boolean; greeted: boolean;
}): Over {
  const [laid, setLaid] = useState<readonly Said[]>([]), [leaving, setLeaving] = useState<readonly number[]>([]);
  const [sight, setSight] = useState<readonly number[] | null>(null);
  /** The mark the owner closed, or went by: no more on this page. */
  const [passed, setPassed] = useState(0);
  const strip = useRef<HTMLSpanElement>(null), strips = alone || !thread, mark = useRef<Reply | null>(null);
  /** Closed or answered on this page; and what the owner had over the line on it, which stays there though it is seen. `met`: her answers, not what she said of ended work, that the open conversation held with
   *  the owner at it. Folded to her line again, as a question that lacks the room for its answers does, it lays none of these over the line, read to the end or not: the conversation is where they are read on. */
  const read = useRef(new Set<number>()), stood = useRef(new Set<number>()), met = useRef(new Set<number>());
  const low = useMedia('(max-height: 480px)'), here = useHere(refresh), seen = seenReply();
  // What the hub gave stays in the conversation for as long as the page is open, seen or not: nothing goes from under who reads it.
  const given = useMemo(() => new Map<number, Reply>(), [log]);
  const work = useMemo(() => { if (upTo) for (const r of status?.endedWork ?? []) given.set(r.id, r); return inOrder<Reply>([...onEndedWork(items), ...given.values()]); }, [items, status, upTo, given]);
  const ofWork = useMemo(() => new Set(work.map((r) => r.id)), [work]);
  const whole = useMemo(() => {
    const has = new Set(drawn.map((i) => i.id)), more = [...given.values()].filter((r) => !has.has(r.id));
    return more.length ? inOrder<ThreadItem>([...drawn, ...more.map(({ id, at, text }) => ({ kind: 'her' as const, id, at, text, given: true as const }))]) : drawn;
  }, [drawn, work, given]);
  const toSee = useMemo(() => workToSee(items, status, upTo, seen), [items, status, upTo, seen]), unseen = toSee.filter((r) => !read.current.has(r.id));
  const asked = useMemo(() => (placed ? askedToRead(items, newest, ofWork, seen) : null), [items, newest?.id, ofWork, seen, placed]);
  // Before the hub has said what is of ended work, this page cannot tell such words from one nobody asked for.
  const other = here && loaded && upTo !== 0 && newest && newest.id > seen && !ofWork.has(newest.id) && !(placed && wanted(items, newest.id)) ? newest : null, held = (r: Reply | null) => whole.some((i) => i.kind === 'her' && i.id === r?.id);
  if (here || !alone || covered) mark.current = alone && !covered && other && !met.current.has(other.id) ? other : null;
  const marked = mark.current && mark.current.id > Math.max(seen, passed) ? mark.current : null;
  const unread = useIds(here ? inOrder([...unseen, ...[asked, held(other) ? other : null].filter((r) => r !== null && !read.current.has(r.id)) as Reply[]]).map((r) => r.id) : []);
  const acted = useActed(Math.max(newest?.id ?? 0, ...unseen.map((r) => r.id)), !alone, covered);

  // In the open conversation an answer stands in its place among the rest; another commander's is not hers. What she said of ended work is told in whichever session.
  useEffect(() => { setLaid((now) => (now.every((x) => x.work) ? now : now.filter((x) => x.work))); }, [alone, sid]);
  useEffect(() => { if (!strips) { stood.current.clear(); setLaid((now) => (now.length ? [] : now)); } }, [strips]);
  useEffect(() => { setLaid((now) => (now.length ? [] : now)); read.current.clear(); stood.current.clear(); met.current.clear(); mark.current = null; setPassed(0); }, [log]);
  const laidOut = (now: readonly Said[]): readonly Said[] => {
    const stays = now.filter((x) => stood.current.has(x.id) || x.id > seen).map((x) => (!x.work && ofWork.has(x.id) ? { ...x, work: true } : x));
    const next = [...unseen, ...(alone && asked && !read.current.has(asked.id) && !met.current.has(asked.id) ? [asked] : [])].filter((r) => !stays.some((x) => x.id === r.id));
    const all = next.reduce((some, r) => withSaid(some, { id: r.id, text: r.text, at: Date.now(), work: ofWork.has(r.id) }), stays);
    return all.length === now.length && all.every((x, k) => x === now[k]) ? now : all;
  };
  useEffect(() => { if (here && !covered && strips && laidOut(laid) !== laid) setLaid(laidOut); });

  const all = strips ? laid.filter((x) => (alone || x.work) && !leaving.includes(x.id) && (stood.current.has(x.id) || x.id > seen)) : [];
  const { things, lines } = roomOver(all.length, low || marked !== null), over = all.slice(0, things);
  // Opened from her line alone, the conversation is at the first of what stood there, seen by now or not; by the mark, at what that tells of.
  const first = useRef<number | null>(null), led = useRef<{ to: number | null } | null>(null);
  if (strips) first.current = [...over.map((x) => x.id), ...unread].reduce<number | null>((a, id) => (a === null ? id : Math.min(a, id)), null);
  useEffect(() => { first.current = led.current = null; }, [sid, log]);

  /** Which of what stands there passes `is`, where the strip and all it is in draw it: a low window leaves it one line, elsewhere it scrolls, and while she sleeps the pane scrolls with it. */
  const those = (is: (e: Element, within: readonly Element[]) => boolean): Set<number> => {
    const at = strip.current, within = [at?.parentElement, at?.closest('.lys-said'), at?.closest('.lys-panel')].filter((e): e is HTMLElement => !!e);
    return new Set(over.filter((_, k) => !!at?.children[k] && is(at.children[k], within)).map((x) => x.id));
  };
  useEffect(() => {
    if (!here || !greeted || covered || !acted) return;
    if (!strips) for (const id of unread) if (!ofWork.has(id)) met.current.add(id);
    const ended = strips ? those((e, within) => toItsEnd(e, within) && uncut(e)) : new Set(sight ?? NONE);
    const to = seenUpTo([...read.current, ...[...unseen, ...laid, ...(asked ? [asked] : []), ...(newest ? [newest] : [])].map((r) => r.id)], new Set(unseen.map((r) => r.id)), (id) => read.current.has(id) || ended.has(id), upTo ?? Infinity);
    // What a newer one took along stays as well, until the owner is done with it.
    if (strips) for (const id of those(inView)) if (id <= to) stood.current.add(id);
    markSeen(to);
  });

  /** Those that stand there in sight, or did: to close or to answer goes for these, and the next then has the room. */
  const had = () => { const now = those(inView), to = seenReply(); return over.filter((x) => now.has(x.id) || x.id <= to); };
  const gone = (ids: readonly number[]) => { for (const id of ids) read.current.add(id); setLaid((now) => now.filter((x) => !ids.includes(x.id))); setLeaving((now) => now.filter((id) => !ids.includes(id))); };
  return {
    over, lines, more: all.length - over.length, strip, marked, whole, unread: here ? unread : null, opensAt: led.current ? led.current.to : first.current ?? unread[0] ?? null, led: led.current !== null,
    watched: useIds(newest && !unread.includes(newest.id) ? [...unread, newest.id] : unread),
    // Told of what is in sight, the conversation stands where it opened: from then on what it was opened from is no matter.
    onSight: useMemo(() => (now: readonly number[] | null) => { if (now) first.current = led.current = null; setSight((was) => (was?.join() === now?.join() ? was : now)); }, []),
    came: (id, text) => { if (alone && here) setLaid((now) => withSaid(now, { id, text, at: Date.now(), work: ofWork.has(id) })); },
    close: () => gone(had().map((x) => x.id)),
    unmark: () => { if (marked) { read.current.add(marked.id); setPassed(marked.id); } },
    leads: (by) => {
      if (by !== 'marked') led.current = { to: by === 'said' ? over[0]?.id ?? null : null };
      else if (marked) { if (held(marked)) { read.current.add(marked.id); led.current = { to: marked.id }; } setPassed(marked.id); }
    },
    answers: (begun) => {
      const these = had().filter((x) => x.at <= begun).map((x) => x.id);
      setLeaving(these);
      return { taken: () => gone(these), failed: () => setLeaving([]) };
    },
  };
}

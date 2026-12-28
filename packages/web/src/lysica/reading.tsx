// Where a conversation stands while it is read: hers (Thread.tsx), and a worker's on its session's page (session/Chat.tsx).
import { Component, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { ThreadItem } from './chat.ts';
import type { HistoryLoad } from './her.ts';

/** What reading needs to know of a line: an answer (`her`) is gone to, a step (`act`) and the reader's own words (`you`) are no news, and any other is told. Words that are still
 *  written (`says`) are followed at their end like any growth; who reads further up is led to the first of them, and once they are done to their end. */
export interface ReadLine { id: number; kind: ThreadItem['kind'] | 'says' }

const isHers = (i: ReadLine): boolean => i.kind === 'her' || i.kind === 'says';

/** How near its end the conversation still follows what comes. */
const NEAR_PX = 80;
/** How long a smooth move goes on at the least: what comes until then belongs to it. */
const GLIDE_MS = 800;
/** Drawn frames in a row in which a smooth move stands still before it counts as dropped. Frames and not time: on one processor shared by four
 * browsers a move that was running stood for up to 2.1 s, and for 3 frames at the most. */
const DROPPED_FRAMES = 30;

/** Calls `tell` when another `on` is about to be drawn, while all still stands where it did: no hook can read that. */
export class Before extends Component<{ on: string; tell: () => void; children: ReactNode }> {
  getSnapshotBeforeUpdate(was: { on: string }) { if (was.on !== this.props.on) this.props.tell(); return null; }
  componentDidUpdate() { /* React wants the two together */ }
  render() { return this.props.children; }
}

/** What came and was not seen: her first answer of it (`hers`), or with none the first line that came in above what was being read, or the end (null). `above`: that is where it came in. */
interface Fresh { to: number | null; hers: boolean; above: boolean }
/** Whether `f` is gone to and not `next`: her answer before what is none, and the earlier of two. */
const first = (f: Fresh, next: Fresh): boolean => (f.hers === next.hers ? (f.to ?? Infinity) <= (next.to ?? Infinity) : f.hers);

/**
 * Where the conversation stands. It opens at her newest answer (`answer`; null: at its end) and follows what comes for as long as the reader is there, or once they send
 * something (`mine`: the newest send of this page); an answer longer than the view is shown from its first line. Somebody
 * reading further up is left where they are, and `fresh` says that something came: `go` takes them to it.
 * What comes in above what they read, or goes from there, moves nobody: what stood a third down the view, at the end the last line, or the
 * nearest to it that is still there, is put back where it was. Chromium does not do that itself for lines that come in with a motion, and another browser may never do.
 * It is as high as it is only once its pictures and stickers are there, which come after the words: where it stood it is held.
 * Folded to her line it is not drawn (`drawn`, pane.css) and nobody reads it: nothing is measured or moved, and drawn again it opens at what she answered
 * or the owner sent meanwhile, as a page does, else where it was left.
 */
export function useReading(items: readonly ReadLine[], history: HistoryLoad, answer: number | null, mine: number, rest: string, drawn: boolean) {
  const box = useRef<HTMLDivElement>(null), lines = useRef<HTMLDivElement>(null), at = useRef(new Map<number, HTMLElement>());
  const was = useRef<{ history: HistoryLoad; ids: ReadonlySet<number>; /** Of these, what was still being written. */ says: ReadonlySet<number>; mine: number; height: number; view: number } | null>(null);
  /** Before what comes is drawn: how far it was scrolled, whether that is its end, and what was in view, each with where it stood, what is being read first. */
  const seen = useRef<{ top: number; end: boolean; lines: [HTMLElement, number][] } | null>(null);
  /** A move of the page's own: over once it is `there` and `until` has passed, however long a slow phone or a hidden page takes for it, or at the
   * reader's hand. Known limit: who is scrolled away during it by something else (a screen reader) is taken on by the next thing that comes. */
  const glide = useRef<{ to: number | null; until: number; there: boolean } | null>(null), moving = () => (glide.current && (!glide.current.there || Date.now() < glide.current.until) ? glide.current : null);
  /** What the last move went to, and how far down that was; null: nothing is held in place. */
  const stood = useRef<{ to: number | null; top: number } | null>(null);
  const frame = useRef(0), [fresh, setFresh] = useState<Fresh | null>(null);
  /** Where it stands, as last looked at while it was drawn (a box that is not says 0), and, while it is not, where it was left: `news`, she answered or the
   *  owner sent something meanwhile, or it was never drawn yet; `lines`, what was in view then with where it stood, for what comes in above meanwhile. */
  const stand = useRef({ top: 0, end: true }), away = useRef<{ top: number; end: boolean; news: boolean; lines: [HTMLElement, number][] } | null>(null);
  const live = useRef({ answer, drawn, empty: false });
  live.current = { answer, drawn, empty: items.length === 0 && mine === 0 };
  const key = [items.length, items[0]?.id, items.at(-1)?.id, items.at(-1)?.kind, history, mine, rest].join(' ');
  /** How far down the first line of the answer `id` is, or the end when that shows all of it. */
  const place = (id: number | null): number => {
    const b = box.current!, answer = id === null ? undefined : at.current.get(id), end = b.scrollHeight - b.clientHeight;
    return answer ? Math.max(0, Math.min(end, answer.offsetTop - b.offsetTop - 14)) : end;
  };
  const go = (id: number | null, opening = false) => {
    const b = box.current!, top = place(id), smooth = !opening && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    glide.current = smooth ? { to: id, until: Date.now() + GLIDE_MS, there: Math.abs(b.scrollTop - top) <= 2 } : null;
    stood.current = { to: id, top };
    stand.current = { top, end: place(null) - top <= NEAR_PX };
    // What lies above where it goes, or under it, is still to be read; at the end all of it is.
    setFresh((f) => (f && f.to !== id && (f.above || (id !== null && (f.to ?? Infinity) > id)) ? f : null));
    if (smooth || Math.abs(b.scrollTop - top) >= 1) b.scrollTo({ top, behavior: smooth ? 'smooth' : 'instant' });
    cancelAnimationFrame(frame.current);
    if (smooth) arrive();
  };
  /** A browser can drop a smooth move and tells nobody: one that stands still short of where it goes is brought there. Not while the page is
   * hidden, for nothing is drawn then, and not once something else took it further away from there. Known limit: who that took nearer is brought there too. */
  const arrive = (left = Infinity, still = 0) => {
    frame.current = requestAnimationFrame(() => {
      const g = glide.current;
      if (!g || g.there) return;
      const now = Math.abs(box.current!.scrollTop - stood.current!.top);
      if (now < left) arrive(now);
      else if (now > left + 2) return;
      else if (still < DROPPED_FRAMES || Date.now() < g.until) arrive(left, still + 1);
      else go(g.to, true);
    });
  };
  /** Whether it is not drawn just now: a move of the page's own ends there. */
  const gone = (): boolean => {
    if (live.current.drawn) return false;
    if (!away.current) { away.current = { ...stand.current, news: false, lines: seen.current?.lines ?? [] }; glide.current = null; cancelAnimationFrame(frame.current); }
    return true;
  };
  const back = () => {
    const b = box.current!, left = away.current!;
    away.current = null;
    if (was.current) was.current = { ...was.current, height: b.scrollHeight, view: b.clientHeight };
    if (live.current.empty) b.scrollTo({ top: left.top, behavior: 'instant' }); // what an empty one says is read from its beginning, or on from where it was left
    else if (left.news) go(live.current.answer, true);
    else if (left.end) go(null, true);
    else {
      // What came in above meanwhile moves nobody: the line that was read is where it stood.
      const line = left.lines.find(([e]) => e.parentElement === lines.current), moved = line ? line[0].offsetTop - b.offsetTop - line[1] : 0;
      if (stood.current) stood.current = { ...stood.current, top: stood.current.top + moved };
      stand.current = { top: left.top + moved, end: false };
      b.scrollTo({ top: left.top + moved, behavior: 'instant' });
    }
  };
  const grew = useRef(() => undefined as void);
  grew.current = () => {
    if (gone()) return;
    if (away.current) { back(); return; }
    const b = box.current!, then = was.current, held = stood.current;
    if (!then || (then.height === b.scrollHeight && then.view === b.clientHeight)) return;
    was.current = { ...then, height: b.scrollHeight, view: b.clientHeight };
    if (!held) return;
    if (moving()) go(glide.current!.to);
    // Where it was, or at the first line it went to, where that is now: for a picture above it the browser goes along by itself.
    else if (Math.abs(b.scrollTop - held.top) <= 2 || (place(held.to) < place(null) && Math.abs(b.scrollTop - place(held.to)) <= 2)) go(held.to, true);
    else if (then.height - b.scrollTop - then.view <= NEAR_PX) go(null, true);
  };
  useEffect(() => {
    const watch = new ResizeObserver(() => grew.current());
    watch.observe(box.current!);
    watch.observe(lines.current!);
    return () => { watch.disconnect(); cancelAnimationFrame(frame.current); };
  }, []);
  const before = () => {
    const b = box.current!, top = b.scrollTop, all = [...at.current.values()].map((e): [HTMLElement, number] => [e, e.offsetTop - b.offsetTop]).sort((x, y) => x[1] - y[1]);
    const last = (down: number) => Math.max(0, all.findLastIndex(([, y]) => y <= top + down));
    const end = was.current !== null && was.current.height - top - was.current.view <= NEAR_PX, read = last(end ? b.clientHeight : b.clientHeight / 3);
    seen.current = { top, end, lines: [...all.slice(read, last(b.clientHeight) + 1), ...all.slice(last(0), read).reverse()] };
  };
  // Before the page is drawn, so that what came is gone to as what it is and not as mere growth.
  useLayoutEffect(() => {
    const folded = gone(), b = box.current!, then = was.current, from = seen.current ?? { top: b.scrollTop, end: false, lines: [] };
    seen.current = null;
    const came = then ? items.filter((i) => !then.ids.has(i.id)) : [];
    // Her first answer that is newer than all that was there: what comes in above is never gone to.
    const last = Math.max(0, ...(then?.ids ?? [])), now = came.find((i) => i.kind === 'her' && i.id > last)?.id ?? null;
    // What the hub greeted with is read already while her earlier conversation is on its way: that this comes, does not, or is asked for once more moves only who is at the end.
    const stage = then && then.history !== 'loading' && history !== 'loaded' ? then.history : history;
    if (away.current) {
      // Not drawn, or drawn again with this very change: what came is for when it is back.
      if (!then || now !== null || mine > then.mine) away.current.news = true;
      was.current = { history: stage, ids: new Set(items.map((i) => i.id)), says: new Set(items.filter((i) => i.kind === 'says').map((i) => i.id)), mine: Math.max(mine, then?.mine ?? 0), height: then?.height ?? 0, view: then?.view ?? 0 };
      if (!folded) back();
      return;
    }
    const under = moving();
    const line = from.lines.find(([e]) => e.parentElement === lines.current), moved = line ? line[0].offsetTop - b.offsetTop - line[1] : 0;
    if (moved) {
      b.scrollTo({ top: from.top + moved, behavior: 'instant' });
      if (stood.current) stood.current = { ...stood.current, top: stood.current.top + moved };
    }
    setFresh((f) => (f && f.to !== null && !at.current.has(f.to) ? null : f)); // it is there no more (an older log of the hub's)
    // Older than all that was there is her earlier conversation, and no news.
    const oldest = then?.ids.size ? Math.min(...then.ids) : 0, told = came.filter((i) => i.kind !== 'act' && i.kind !== 'you' && i.id > oldest);
    const isAbove = (i: ReadLine, top: number) => at.current.get(i.id)!.offsetTop - b.offsetTop < top;
    const unseen = (i: ReadLine | undefined, top: number) => {
      const next = { to: i?.id ?? null, hers: i !== undefined && isHers(i), above: i !== undefined && isAbove(i, top) };
      setFresh((f) => (f && first(f, next) ? f : next));
    };
    if (items.length === 0 && mine === 0) { /* what an empty one says is read from its beginning */ }
    else if (!then || (then.history !== stage && (!then.ids.size || from.end))) go(answer, true);
    else if (mine > then.mine) go(null);
    else if (under || from.end) {
      // An answer of hers that it is on its way to is unread until it is there: it goes on to that one, and what comes after it is told. Known
      // limits: one just reached is passed by the next that comes within GLIDE_MS, and a note at the end by a long answer right after it.
      const kept = under && !under.there && under.to !== null && at.current.has(under.to) ? under.to : null;
      go(kept ?? now ?? under?.to ?? null);
      const { top } = stood.current!, untold = told.filter((i) => isAbove(i, top) || (kept !== null && i.id > kept));
      if (untold.length) unseen(untold.find(isHers) ?? untold.find((i) => isAbove(i, top)), top);
      // (what was being written is done: its end came just now, under whoever reads further up)
    } else if (told.length || items.some((i) => i.kind === 'her' && then.says.has(i.id))) unseen(told.find(isHers) ?? told.find((i) => isAbove(i, b.scrollTop)), b.scrollTop);
    was.current = { history: stage, ids: new Set(items.map((i) => i.id)), says: new Set(items.filter((i) => i.kind === 'says').map((i) => i.id)), mine: Math.max(mine, then?.mine ?? 0), height: b.scrollHeight, view: b.clientHeight };
  }, [key]);
  // After the above, which has taken what came with the same drawing.
  useLayoutEffect(() => { if (!gone() && away.current) back(); }, [drawn]);
  return {
    box, lines, fresh, key, before, go: () => go(fresh?.to ?? null),
    /** The reader's own hand ends a move that is under way. */
    hold: () => { glide.current = null; },
    /** A note the reader opens grows under their finger: they read it from its beginning. */
    pressed: () => { glide.current = stood.current = null; },
    scrolled: () => {
      const b = box.current!, end = b.scrollHeight - b.scrollTop - b.clientHeight <= NEAR_PX;
      if (!live.current.drawn) return;
      if (glide.current && Math.abs(b.scrollTop - stood.current!.top) <= 2) glide.current.there = true;
      // What came in above is seen once they are back up at it, not by reading on to the end, nor while the page itself moves on past it.
      const up = fresh?.above ? at.current.get(fresh.to!) : undefined, from = moving() ? stood.current!.top : b.scrollTop;
      if (fresh && (up ? up.offsetTop - b.offsetTop >= from : end)) setFresh(null);
      if (end) stood.current ??= { to: null, top: b.scrollTop };
      const on = moving();
      stand.current = on ? { top: stood.current!.top, end: on.to === null } : { top: b.scrollTop, end };
    },
    row: useCallback((id: number, e: HTMLElement | null) => { if (e) at.current.set(id, e); else at.current.delete(id); }, []),
  };
}

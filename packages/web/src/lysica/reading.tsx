// Where a conversation stands while it is read, and who moves it (UX.md, «What comes never takes away what is being read»): hers (Thread.tsx), and a worker's on its session's page
// (session/Chat.tsx). What it opens at, what it follows, what leaves the reader where they are. What is drawn in it is theirs; what the owner has yet to read of it is asked for by hers alone
// (`Hers`; over.ts says what that is, and which of her replies are in sight).
import { Component, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { ThreadItem } from './chat.ts';
import type { HistoryLoad } from './her.ts';

/** What reading needs to know of a line: an answer (`her`) is gone to, a step (`act`) and the reader's own words (`you`) are no news, and any other is told. Words that are still
 *  written (`says`) are followed at their end like any growth; who reads further up is led to the first of them, and who is part-way in them to their end. `given`: an answer that only the hub gave (chat.ts).
 *  `of`: the message it is, by which it is known again where its `id` is another once more is known of what came before it (session/turns.ts). `letters`: how much is there of what Claude writes, or wrote; `short`: that is not all of
 *  it, and it says so at its end: who stands there reads on from there once the rest comes, and does not go along to where that ends. */
export interface ReadLine { id: number; kind: ThreadItem['kind'] | 'says'; given?: true; of?: string; letters?: number; short?: boolean }
type Lines = ReadonlyMap<number, ReadLine>;

const isHers = (i: ReadLine): boolean => i.kind === 'her' || i.kind === 'says';

/** How near its end the conversation still follows what comes. */
const NEAR_PX = 80;
/** How long a smooth move goes on at the least: what comes until then belongs to it. */
const GLIDE_MS = 800;
/** Drawn frames in a row in which a smooth move stands still before it counts as dropped. Frames and not time: on one processor shared by four
 * browsers a move that was running stood for up to 2.1 s, and for 3 frames at the most. */
const DROPPED_FRAMES = 30;

/** Drawn frames in a row in which it stands still before a scroll of the reader's is over: frames for the same reason, and one that sets out slowly stands for one or two. */
const RESTS_FRAMES = 10;

/** Which way a key scrolls the conversation it is pressed in, or null. On a button in there Space is the button's, and the others scroll all the same; in a field each is the field's. With Ctrl, Alt or Cmd only the arrows, and Ctrl with Home and End, as one system or the other has them. */
type Pressed = Pick<globalThis.KeyboardEvent, 'key' | 'shiftKey' | 'ctrlKey' | 'altKey' | 'metaKey' | 'defaultPrevented'> & { target: EventTarget | null };
function scrolls(e: Pressed): 'up' | 'down' | null {
  const way = /^(PageUp|Home|ArrowUp)$/.test(e.key) || (e.key === ' ' && e.shiftKey) ? 'up' : /^(PageDown|End|ArrowDown| )$/.test(e.key) ? 'down' : null;
  const free = !(e.ctrlKey || e.altKey || e.metaKey) || /^Arrow/.test(e.key) || (e.ctrlKey && /^(Home|End)$/.test(e.key));
  return way && free && !e.defaultPrevented && !(e.target as Element).closest(`input, textarea, select${e.key === ' ' ? ', button, summary' : ''}`) ? way : null;
}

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

/** What the owner has yet to read of it. `to`: the reply it opens at; null: none. `all`: each of them; null: that is not known just now (the page is out of sight, or has not heard from the hub since). `led`: they pressed what leads to it over her line: its words, the mark that tells of it, or, with `to` null, their own words that wait at the end. */
interface Unread { to: number | null; all: readonly number[] | null; led: boolean }
/** What her conversation asks for besides, and a worker's does not: that one opens at its newest answer and later at no other, and where it was left goes by its end and the lines in view alone. `unread`: it opens at
 *  what the owner has yet to read, and is held at the reply it was put at. `shown`: the newest send it has shown, also before another tab of hers took its place: one that still waits was not just sent. */
export interface Hers { unread: Unread; shown: { current: number } }
const ALL_READ: Unread = { to: null, all: [], led: false };
/** A line of it, and how far down it is. */
interface Stands { e: HTMLElement; y: number }

/**
 * Where the conversation stands. It opens at what the owner has yet to read (`unread`), else at her newest answer (`answer`; null: at its end), and follows what comes for as long as the reader is there, or once they send
 * something (`mine`: the newest send of this page); an answer longer than the view is shown from its first line. Somebody
 * reading further up is left where they are, and `fresh` says that something came: `go` takes them to it.
 * What comes in above what they read, or goes from there, moves nobody: what stood a third down the view, at the end the last line, or the
 * nearest to it that is still there, is put back where it was; before those a line that only the hub gave, for what comes joins right under it, and while her earlier conversation comes the reply they were put at. Chromium does not do that itself for lines that come in with a motion, and another browser may never do.
 * It is as high as it is only once its pictures and stickers are there, which come after the words: where it stood it is held.
 * Folded to her line, or behind its session's browser, it is not drawn (`drawn`; pane.css, browser.css) and nobody reads it: nothing is measured or moved. Drawn again after something came it opens as a page does (`opens`): after an answer of hers, after something
 * unread that was not known as it was left, or where the owner pressed her words over the line; at its end after what they sent and she has not answered, or where they pressed that; else it is where it was left.
 */
export function useReading(items: readonly ReadLine[], history: HistoryLoad, answer: number | null, mine: number, rest: string, drawn: boolean, hers?: Hers, there = true) {
  const none = useRef(0), { unread, shown } = hers ?? { unread: ALL_READ, shown: none };
  const box = useRef<HTMLDivElement>(null), lines = useRef<HTMLDivElement>(null), at = useRef(new Map<number, HTMLElement>());
  const was = useRef<{ history: HistoryLoad; lines: Lines; mine: number; height: number; view: number } | null>(null);
  /** Before what comes is drawn: how far it was scrolled, whether that is its end, and what was in view, each with where it stood, what is being read first. `at`: the reply the page put them at, for as long
   *  as they stand there (hers alone). `given`: the first line there that only the hub gave (chat.ts, `given`), at least half of it in view. */
  const seen = useRef<{ top: number; end: boolean; at: number | null; given: Stands | null; lines: Stands[] } | null>(null);
  /** A move of the page's own: over once it is `there` and `until` has passed, however long a slow phone or a hidden page takes for it, or at the
   * reader's hand. Known limit: who is scrolled away during it by something else (a screen reader) is taken on by the next thing that comes. */
  const glide = useRef<{ to: number | null; until: number; there: boolean } | null>(null), moving = () => (glide.current && (!glide.current.there || Date.now() < glide.current.until) ? glide.current : null);
  /** What the last move went to, and how far down that was; null: nothing is held in place. */
  const stood = useRef<{ to: number | null; top: number } | null>(null);
  const frame = useRef(0), [fresh, setFresh] = useState<Fresh | null>(null);
  /** Where it stands, as last looked at while it was drawn (a box that is not says 0), and, while it is not or they are not `there`, where it was left: `news`, it was never drawn yet, or, in hers, she answered or the
   *  owner sent something meanwhile; `sent`, of these what they sent came last; `late`, her earlier conversation came, or did not; `at`, `given` and `lines`, what was in view then (`seen`), for what comes in above meanwhile; `had`, all that was there, and `height`, how high that was;
   *  `covered`, it is not drawn; `hand`, they moved it themselves meanwhile: a link that was cut takes nobody's page away. */
  const stand = useRef({ top: 0, end: true }), away = useRef<{ top: number; end: boolean; news: boolean; sent: boolean; late: boolean; at: number | null; given: Stands | null; lines: Stands[]; had: Lines; height: number; covered: boolean; hand: boolean } | null>(null);
  /** What was unread as it was last drawn, and that was known: the reader could go to it then, and did not. */
  const known = useRef<{ to: number | null; all: readonly number[] }>({ to: null, all: [] });
  /** Whether what it is to open at was not. */
  const isNew = () => { const { to } = live.current.unread; return to !== null && to !== known.current.to && !known.current.all.includes(to); };
  /** The reader's own hand scrolls it up from its end, and that has yet to come to rest. `left`: how far from the end they are by that alone, whatever came meanwhile; `moved`: it scrolled at all. The rest: how it stood as it was last drawn (`line`: what they went by), and for how many frames it stands.
   *  Known limit: a page cannot tell another scroll from the browser's own (it holds what is in view as a picture comes above), so who is scrolled by something else (a screen reader, find in page) is followed as at the end until 80 px from it. */
  const leaves = useRef<{ frame: number; left: number; moved: boolean; top: number; line: Stands | null; still: number } | null>(null);
  const live = useRef({ answer, unread, drawn, there, items, fresh, empty: false });
  live.current = { answer, unread, drawn, there, items, fresh, empty: items.length === 0 && mine === 0 };
  /** It opened, and what it opens at may still come (hers alone): the hub says what is unread after her history, or before it. Over at the reader's hand, once they stand elsewhere than the page put them or sent something, once something new
   * came, where they pressed what led there, once the reply it opened at counts as seen (they are at it), or where it opened so with all that was there. Known limit: who has read on in sight for as long, and touched nothing, is
   * taken there. `owed`: the unread reply it opened at; null: at her newest answer. */
  const opening = useRef(!!hers), owed = useRef<number | null>(null);
  /** The one way it opens, as the page draws it first and out of her line alone: at what is unread, else at her newest answer. */
  const opens = (stage: HistoryLoad) => { const { answer, unread: { to, led } } = live.current; go(to ?? answer, true); owed.current = to; opening.current = !!hers && !led && (to === null || stage === 'loading'); };
  /** It stays at the reply the page put them at, where that is now. */
  const stays = (id: number, stage: HistoryLoad) => { go(id, true); if (stage !== 'loading' && live.current.unread.to !== null) opening.current = false; };
  // (The sum: a missed step's end can give the sentence after it another number while the first and the last line keep theirs.)
  const key = [items.length, items[0]?.id, items.at(-1)?.id, items.at(-1)?.kind, items.reduce((n, i) => (i.of ? n + i.id : n), 0), history, mine, rest].join(' ');
  /** How far down the first line of the answer `id` is, or the end when that shows all of it. */
  const place = (id: number | null): number => {
    const b = box.current!, answer = id === null ? undefined : at.current.get(id), end = b.scrollHeight - b.clientHeight;
    return answer ? Math.max(0, Math.min(end, answer.offsetTop - b.offsetTop - 14)) : end;
  };
  /** Whether `top` is where the page put them, or where that is by now: for a picture above it the browser goes along by itself, and may tell that before `grew` does. */
  const put = (top: number) => [stood.current?.top ?? Infinity, place(stood.current?.to ?? null)].some((there) => Math.abs(top - there) <= 2);
  /** They stand elsewhere than the page put them: it opens nowhere any more. Asked as the browser tells of a scroll, and before anything opens: it tells that as it draws next, and what comes until then is drawn first.
   *  While nothing of hers is there the page put them nowhere yet. */
  const strayed = () => { if (opening.current && stood.current && !moving() && !put(box.current!.scrollTop)) opening.current = false; };
  /** Whether they are at its end, with so much of it under the view. A browser scrolls over many frames and begins one or more after a key, so what comes meanwhile finds who leaves still near it: to follow it there would take the scroll from them. */
  const near = (left: number) => !leaves.current && left <= NEAR_PX;
  /** They leave no more. */
  const settles = () => { cancelAnimationFrame(leaves.current?.frame ?? 0); leaves.current = null; };
  /** Whether who leaves is still at its end as things stand: any scroll that ends near it takes hold of it, and with none it is as it was (they may stand where a long answer stopped, and follow nothing). */
  const stay = ({ left, moved }: { left: number; moved: boolean }) => left <= NEAR_PX && (moved || stood.current !== null);
  /** The first line that begins in view, or the last one above it: what grows under where it begins moves it nowhere. */
  const topmost = (): Stands | null => {
    const b = box.current!, all = [...at.current.values()].map((e) => ({ e, y: e.offsetTop - b.offsetTop })), inView = all.filter(({ y }) => y >= b.scrollTop);
    return inView.length ? inView.reduce((a, z) => (z.y < a.y ? z : a)) : all.reduce<Stands | null>((a, z) => (a && a.y >= z.y ? a : z), null);
  };
  /** (While they are gone from it nothing is followed: what comes is for when they are back.) */
  const leaving = () => {
    if (leaves.current) leaves.current.still = 0;
    else if (!away.current && under() <= NEAR_PX) leaves.current = { frame: requestAnimationFrame(rests), left: under(), moved: false, top: box.current!.scrollTop, line: topmost(), still: 0 };
  };
  /** Once that is at rest: within reach of its end they follow it as ever, so they are taken to what came under them meanwhile. How far they went is how far the line they go by did in their view: what grows above it while the browser keeps it in place, or under it, is not theirs.
   *  Known limits: a picture that loads in the answer they are in, which begins above the view. In sight it counts as their way up; above it the browser scrolls for it, that counts as their way down, and they are taken to the end. */
  const rests = () => {
    const l = leaves.current!, top = box.current!.scrollTop, left = Math.min(under(), Math.max(0, l.left + l.top - top + movedBy([l.line]))), moved = l.moved || top !== l.top, still = top === l.top ? l.still + 1 : 0;
    if (still <= RESTS_FRAMES) { leaves.current = { left, moved, top, line: topmost(), still, frame: requestAnimationFrame(rests) }; return; }
    leaves.current = null;
    const { fresh, items } = live.current, to = fresh?.above ? undefined : items.find((i) => i.id === fresh?.to && i.kind === 'her');
    if (stay({ left, moved }) && under() > left + 2) go(to?.id ?? null, !fresh || fresh.above);
    else if (moved) scrolled();
  };
  /** Whether they are back up at what came in above; null: that is not what `f` says. */
  const reached = (f: Fresh, from: number): boolean | null => { const up = f.above ? at.current.get(f.to!) : undefined; return up ? up.offsetTop - box.current!.offsetTop >= from : null; };
  /** A line whose `id` is another now is the line it was: what is known of it goes on for it, and it is not one that came. */
  const renamed = () => {
    const then = was.current, old = new Map([...then?.lines.values() ?? []].map((i) => [i.of, i.id]));
    const ids = new Map(items.flatMap((i) => { const id = i.of ? old.get(i.of) : undefined; return id === undefined || id === i.id ? [] : [[id, i.id] as const]; }));
    if (!then || !ids.size) return;
    const as = (id: number): number => ids.get(id) ?? id, all = (x: Lines): Lines => new Map([...x.values()].map((i) => [as(i.id), { ...i, id: as(i.id) }])), to = <T extends { to: number | null }>(x: T | null): T | null => (x && x.to !== null ? { ...x, to: as(x.to) } : x);
    was.current = { ...then, lines: all(then.lines) };
    if (away.current) away.current.had = all(away.current.had);
    glide.current = to(glide.current);
    stood.current = to(stood.current);
    setFresh(to);
  };
  const go = (id: number | null, opening = false) => {
    const b = box.current!, top = place(id), smooth = !opening && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    glide.current = smooth ? { to: id, until: Date.now() + GLIDE_MS, there: Math.abs(b.scrollTop - top) <= 2 } : null;
    stood.current = { to: id, top };
    settles();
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
  /** It follows no more. A move of the page's own that is under way is over at once. */
  const stops = () => {
    if (moving() && !glide.current!.there) box.current!.scrollTo({ top: stood.current!.top, behavior: 'instant' });
    glide.current = stood.current = null;
    cancelAnimationFrame(frame.current);
    settles();
  };
  /** Whether it is not drawn just now, or nobody looks: a move of the page's own ends there. */
  const gone = (): boolean => {
    if (live.current.drawn && live.current.there) return false;
    if (!away.current) { const { at, given, lines } = seen.current ?? { at: null, given: null, lines: [] }; away.current = { top: stand.current.top, end: leaves.current ? stay(leaves.current) : stand.current.end, news: false, sent: false, late: false, at, given, lines, had: was.current?.lines ?? new Map(), height: was.current?.height ?? 0, covered: !live.current.drawn, hand: leaves.current !== null }; glide.current = null; cancelAnimationFrame(frame.current); settles(); }
    return true;
  };
  const back = () => {
    const b = box.current!, left = away.current!, { answer, unread: { to, led }, empty } = live.current, stage = was.current?.history ?? 'loading', given = givenTo(left), { told, now, done, more } = since(left.had, left.late);
    /** How far over its end they stood. */
    const over = left.height - (was.current?.view ?? 0) - left.top;
    away.current = null;
    if (was.current) was.current = { ...was.current, lines: drawnNow(), height: b.scrollHeight, view: b.clientHeight };
    if (empty) b.scrollTo({ top: left.top, behavior: 'instant' }); // what an empty one says is read from its beginning, or on from where it was left
    else if (led ? to === null : left.sent && answer === null) { opening.current = false; go(null, true); }
    else if (left.news || led || isNew() || (opening.current && owed.current === null)) opens(stage);
    else if (left.at !== null && at.current.has(left.at)) stays(left.at, stage);
    else if (left.end && !given) {
      // Of a worker's, the first that was finished meanwhile, also where they had seen it begin: they did not see it go on. Hers were news.
      const first = hers ? null : done[0]?.id ?? now, later = first === null ? [] : told.filter((i) => i.id > first);
      // With nothing to go to, and as high as it was, it is as they left it: who stood a little over its end stands there.
      if (!hers && first === null && b.scrollHeight === left.height) {
        stand.current = { top: place(null) - over, end: true };
        b.scrollTo({ top: stand.current.top, behavior: 'instant' });
      } else go(first, true);
      if (later.length && !stand.current.end) unseen(later.find(isHers), stand.current.top, done);
    } else {
      // What came in above meanwhile moves nobody: the line that was read is where it stood.
      const moved = movedBy([given, ...left.lines]);
      if (stood.current) stood.current = { ...stood.current, top: stood.current.top + moved };
      stand.current = { top: left.top + moved, end: false };
      b.scrollTo({ top: left.top + moved, behavior: 'instant' });
      if (!hers) tells(told, done, more);
    }
  };
  /** The line of the hub's alone that is held. Who stands at the end goes along with what comes, but not with her earlier conversation (`late`). */
  const givenTo = (from: { end: boolean; given: Stands | null; late: boolean }): Stands | null => (from.late || !from.end ? from.given : null);
  /** How far down the first of these that is still there has gone since. */
  const movedBy = (all: readonly (Stands | null)[]): number => { const line = all.find((l) => l?.e.parentElement === lines.current); return line ? line.e.offsetTop - box.current!.offsetTop - line.y : 0; };
  /** What was read stands where it stood, `moved` further down by now. Also where the browser cut the scroll: WebKit does as a line of Claude's is put elsewhere, whose words are laid out empty first (session/chat.css). */
  const holds = (top: number, moved: number) => {
    if (moved || (!hers && box.current!.scrollTop < Math.min(top, place(null)) - 1)) box.current!.scrollTo({ top: top + moved, behavior: 'instant' });
    if (stood.current) stood.current = { ...stood.current, top: stood.current.top + moved };
  };
  /** What is there by now and was not as it had these. */
  const since = (had: Lines | undefined, late: boolean) => {
    const came = had ? items.filter((i) => !had.has(i.id)) : [];
    // Older than all that was there of this page's own log is her earlier conversation, and no news. What the hub alone gave says nothing of that; with nothing else there, it is all that comes now.
    const own = [...had?.values() ?? []].filter((i) => !i.given).map((i) => i.id), oldest = own.length ? Math.min(...own) : late ? Infinity : 0, last = Math.max(0, ...had?.keys() ?? []);
    return {
      came, last, told: came.filter((i) => i.kind !== 'act' && i.kind !== 'you' && i.id > oldest),
      /** Her first answer that is newer than all that was there: what comes in above is never gone to. */
      now: came.find((i) => i.kind === 'her' && i.id > Math.max(last, oldest))?.id ?? null,
      /** What was being written and is done now: its end came just now. */
      done: items.filter((i) => i.kind === 'her' && had?.get(i.id)?.kind === 'says'),
      more: had ? longer(had) : [],
    };
  };
  const drawnNow = (): Lines => new Map(items.map((i) => [i.id, i])), isAbove = (i: { id: number }, top: number) => at.current.get(i.id)!.offsetTop - box.current!.offsetTop < top;
  /** Something came that is not seen with `top` over the view: `i`, or with none it is at the end. What led to a line of a turn that goes on in one of `on`, which begins above them, leads to its end from here on: they
   *  came from there, or went by it. (One of an earlier turn, which they may never have seen, stays.) */
  const unseen = (i: ReadLine | undefined, top: number, on: readonly ReadLine[]) => {
    // Which lines begin in the view or under it is looked up here: React asks for what follows as late as it next draws, and by then a line can be gone, or have another number.
    const down = new Set([...at.current.keys()].filter((id) => !isAbove({ id }, top)));
    const over = ({ to }: Fresh) => to !== null && on.some((d) => to <= d.id && !down.has(d.id) && items.every((i) => i.id < to || i.id >= d.id || i.kind === 'says' || i.kind === 'act'));
    const next = { to: i?.id ?? null, hers: i !== undefined && isHers(i), above: i !== undefined && isAbove(i, top) };
    // (A browser tells of a scroll a frame later: what they are back up at by now is seen, or it would stand for this one and be gone with that.)
    setFresh((f) => (f && !(f.above && down.has(f.to!)) && !over(f) && first(f, next) ? f : next));
  };
  /** More is there of these than as they were last drawn; and whether one of them had stopped short: then nobody is taken along to where it ends. */
  const longer = (then: Lines) => items.filter((i) => i.letters !== undefined && i.letters > (then.get(i.id)?.letters ?? Infinity)), beyond = (more: readonly ReadLine[], then: Lines) => more.some((i) => then.get(i.id)!.short);
  /** How much is under the view. */
  const under = () => box.current!.scrollHeight - box.current!.scrollTop - box.current!.clientHeight;
  /** They are not at its end, and are left where they are: what of this they do not see. Of what goes on, or is done, that is its first line where all of it is under the view, else its end. */
  const tells = (told: readonly ReadLine[], done: readonly ReadLine[], more: readonly ReadLine[]) => {
    const { scrollTop: top, clientHeight } = box.current!, on = [...done, ...more], next = told.find(isHers), below = on.find((i) => !isAbove(i, top + clientHeight));
    if (told.length || done.length || (more.length && under() > 2)) unseen((below && (!next || below.id < next.id) ? below : next) ?? told.find((i) => isAbove(i, top)), top, on);
  };
  /** Not there, they went elsewhere in it, or opened a row, which put the lines under it further down: they come back to how it stood just now. (Whether that is its end is told as they scroll or press.) */
  const theirs = ({ top, given, lines }: { top: number; given: Stands | null; lines: Stands[] }) => { const left = away.current!; if (left.hand && !left.covered) Object.assign(left, { top, given, lines }); };
  /** The reader's own hand ends a move that is under way. `up`: it may scroll up. */
  const hold = (up: boolean) => { glide.current = null; opening.current = false; if (away.current) away.current.hand = true; if (up) leaving(); };
  const keyed = (e: Pressed) => { const way = scrolls(e); if (way && (way === 'up' ? box.current!.scrollTop : under()) > 1) hold(way === 'up'); };
  const keys = useRef(keyed);
  keys.current = keyed;
  // Who pressed something in it that takes no keys has them on nothing, and a browser scrolls what they pressed in all the same.
  useEffect(() => {
    let here = false;
    const pressed = (e: PointerEvent) => { here = box.current!.contains(e.target as Node); }, key = (e: globalThis.KeyboardEvent) => { if (here && e.target === document.body) keys.current(e); };
    document.addEventListener('pointerdown', pressed, true);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', pressed, true); document.removeEventListener('keydown', key); };
  }, []);
  const scrolled = () => {
    const b = box.current!, end = near(under());
    if (!live.current.drawn || (away.current && !away.current.hand)) return;
    // One that leaves them at the line they were at takes nobody from the end: the page put the scroll back, and is told of it a frame later, with what came already under the view.
    if (away.current && (end || Math.abs(b.scrollTop - away.current.top - movedBy(away.current.lines)) > 1)) { before(); Object.assign(away.current, seen.current, { end, height: b.scrollHeight }); }
    if (glide.current && Math.abs(b.scrollTop - stood.current!.top) <= 2) glide.current.there = true;
    strayed();
    // What came in above is seen once they are back up at it, not by reading on to the end, nor while the page itself moves on past it.
    const from = moving() ? stood.current!.top : b.scrollTop, { fresh } = live.current;
    if (fresh && (reached(fresh, from) ?? end)) setFresh(null);
    if (end) stood.current ??= { to: null, top: b.scrollTop };
    const on = moving();
    // (A last answer shorter than the view is at its end too. Hers is held at the reply itself, `at`.)
    stand.current = on ? { top: stood.current!.top, end: on.to === null || (!hers && place(null) - stood.current!.top <= NEAR_PX) } : { top: b.scrollTop, end };
  };
  const grew = useRef(() => undefined as void);
  grew.current = () => {
    const b = box.current!, then = was.current;
    if (gone()) {
      const left = away.current!, less = then?.view ? then.view - b.clientHeight : 0;
      if (!drawn || !then) return;
      was.current = { ...then, height: b.scrollHeight, view: b.clientHeight };
      // The box they write in takes room from it, or gives some back: its foot stays the foot.
      if (left.end && less && !left.covered) b.scrollTo({ top: left.top += less, behavior: 'instant' });
      return;
    }
    if (away.current) { back(); return; }
    if (!then || (then.height === b.scrollHeight && then.view === b.clientHeight)) return;
    const more = longer(then.lines);
    if (beyond(more, then.lines) && (moving() ?? stood.current)?.to === null) stops();
    const held = stood.current;
    was.current = { ...then, lines: drawnNow(), height: b.scrollHeight, view: b.clientHeight };
    if (!held || leaves.current) { /* they read what they opened, or on from where it stopped short; or are on their way up */ }
    else if (moving()) go(glide.current!.to);
    // Where it was, or at the first line it went to, where that is now: for a picture above it the browser goes along by itself.
    else if (Math.abs(b.scrollTop - held.top) <= 2 || (place(held.to) < place(null) && Math.abs(b.scrollTop - place(held.to)) <= 2)) go(held.to, true);
    else if (near(then.height - b.scrollTop - then.view)) go(null, true);
    if (!hers && !moving()) stand.current = { top: b.scrollTop, end: near(under()) };
    // Nothing is under the view any more, as where a row was closed again: they stand at its end and follow it, and what was new there is in sight.
    if (!hers && !moving() && under() <= 2) { stood.current ??= { to: null, top: b.scrollTop }; setFresh((f) => (f?.above ? f : null)); }
    // More of what is written, and they do not go along with it: what is under the view is new.
    if (!more.length || moving()?.to === null || under() <= 2) return;
    tells([], [], more);
  };
  useEffect(() => {
    const watch = new ResizeObserver(() => grew.current());
    watch.observe(box.current!);
    watch.observe(lines.current!);
    return () => { watch.disconnect(); cancelAnimationFrame(frame.current); settles(); };
  }, []);
  const before = () => {
    strayed();
    const b = box.current!, top = b.scrollTop, all = [...at.current].map(([id, e]) => ({ id, e, y: e.offsetTop - b.offsetTop })).sort((x, y) => x.y - y.y);
    const last = (down: number) => Math.max(0, all.findLastIndex(({ y }) => y <= top + down));
    const end = was.current !== null && near(was.current.height - top - was.current.view), read = last(end ? b.clientHeight : b.clientHeight / 3);
    const given = all.find(({ id, e, y }) => was.current?.lines.get(id)?.given && y + e.getBoundingClientRect().height / 2 >= top && y < top + b.clientHeight) ?? null;
    // Where it is left if this folds it: the browser may not have told. Of a worker's only where they scrolled: who stands where a long answer stopped is not at its end, however near that is.
    if (!moving() && b.clientHeight && (hers || Math.abs(top - stand.current.top) > 1)) stand.current = { top, end };
    seen.current = { top, end, at: hers && !leaves.current && put(top) ? stood.current?.to ?? null : null, given, lines: [...all.slice(read, last(b.clientHeight) + 1), ...all.slice(last(0), read).reverse()] };
  };
  // Before what follows moves anybody for the next that is unread. What stood over the line whole counts as seen before the conversation opens at it.
  useLayoutEffect(() => { if (drawn && !away.current && owed.current !== null && unread.all && !unread.all.includes(owed.current)) opening.current = false; });
  // Before the page is drawn, so that what came is gone to as what it is and not as mere growth.
  useLayoutEffect(() => {
    renamed();
    const folded = gone(), b = box.current!, then = was.current, from = seen.current ?? { top: b.scrollTop, end: false, at: null, given: null, lines: [] };
    seen.current = null;
    // What the hub greeted with is read already while her earlier conversation is on its way: that this comes, does not, or is asked for once more moves only who is at the end.
    const stage = then && then.history !== 'loading' && history !== 'loaded' ? then.history : history, late = then !== null && then.history !== stage;
    const { came, last, now, told, done, more } = since(then?.lines, late), sends = mine > (then?.mine ?? shown.current);
    const drew = (height: number, view: number) => { was.current = { history: stage, lines: drawnNow(), mine: Math.max(mine, then?.mine ?? 0), height, view }; };
    if (away.current) {
      // Not drawn, or drawn again with this very change: what came is for when it is back.
      const left = away.current, answered = now !== null;
      // One that was never drawn opens as a new page does. A worker's that was there and had nothing in it yet was drawn: all of it came meanwhile.
      if (!then || (!then.lines.size && (hers || then.history !== 'loaded')) || (hers && (answered || sends))) left.news = true;
      if (hers && (answered || sends)) left.sent = !answered;
      left.late ||= late;
      theirs(from);
      // What they sent takes them to its end, and what is finished from here on is what they come back to.
      if (sends && !hers) Object.assign(left, { top: place(null), end: true, lines: [], had: drawnNow(), hand: false });
      if (drawn) drew(b.scrollHeight, b.clientHeight); else drew(then?.height ?? 0, then?.view ?? 0);
      if (!folded) back();
      else if (drawn && !left.covered && !left.news) { const top = left.top + movedBy(left.lines); if (Math.abs(b.scrollTop - top) > 1) b.scrollTo({ top, behavior: 'instant' }); }
      return;
    }
    if (then && beyond(more, then.lines) && !sends && (leaves.current || (moving() ? moving()!.to === null : from.end))) { stops(); from.end = false; }
    const move = moving(), rests = !move && !sends, held = rests && late && from.at !== null && at.current.has(from.at) ? from.at : null, given = rests ? givenTo({ ...from, late }) : null;
    // At the end, with nothing that came, a line is only at another place: they go on to where the end is by now.
    holds(from.top, !hers && rests && from.end && !late && !came.length ? 0 : movedBy([given, ...from.lines]));
    setFresh((f) => (f && f.to !== null && !at.current.has(f.to) ? null : f)); // it is there no more (an older log of the hub's)
    if (sends || (then && came.some((i) => i.id > last) && stage !== 'loading' && then.history === stage)) opening.current = false;
    if (items.length === 0 && mine === 0) { /* what an empty one says is read from its beginning */ }
    else if (!then || (late && (!then.lines.size || (opening.current && (isNew() || (owed.current === null && !move)))))) { if (opening.current) opens(stage); else go(answer, true); }
    else if (late && !move && from.end && held === null && !given) go(answer, true);
    else if (sends) go(null);
    else if (move || (from.end && !late)) {
      // An answer of hers that it is on its way to is unread until it is there: it goes on to that one, and what comes after it is told. Known
      // limits: one just reached is passed by the next that comes within GLIDE_MS, and a note at the end by a long answer right after it.
      const kept = move && !move.there && move.to !== null && at.current.has(move.to) ? move.to : null;
      go(kept ?? now ?? move?.to ?? null);
      const { top } = stood.current!, untold = told.filter((i) => isAbove(i, top) || (kept !== null && i.id > kept));
      if (untold.length) unseen(untold.find(isHers) ?? untold.find((i) => isAbove(i, top)), top, done);
    } else {
      if (held !== null) stays(held, stage);
      tells(told, done, more);
      if (!hers) stand.current = { top: b.scrollTop, end: false }; // also who stood at its end a moment ago
    }
    drew(b.scrollHeight, b.clientHeight);
  }, [key]);
  // After the above, which has taken what came with the same drawing.
  useLayoutEffect(() => {
    const folded = gone(), left = away.current;
    if (!left) return;
    if (seen.current) theirs(seen.current);
    // Drawn again while the link is cut: they look at what there is, and are gone from there.
    if (!folded || (drawn && left.covered)) back();
    if (folded && !away.current) { before(); gone(); }
    if (away.current) away.current.covered = !drawn;
  }, [drawn, there]);
  // What is unread may be known after her conversation was drawn.
  useLayoutEffect(() => { strayed(); if (drawn && opening.current && isNew() && was.current && stood.current?.to !== unread.to) opens(was.current.history); }, [unread.to]);
  // After all of these, which go by what it had as it was last drawn.
  useLayoutEffect(() => {
    if (!drawn) return;
    if (unread.all) known.current = { to: unread.to, all: unread.all.filter((id) => at.current.has(id)) };
    shown.current = was.current?.mine ?? shown.current;
  });
  return {
    /** `key`: what `Before` goes by, also as it is drawn no more, or again: what is in view is noted before it goes. */
    box, lines, fresh, key: `${key} ${drawn} ${there}`, before, go: (to = fresh?.to ?? null) => { opening.current = false; if (away.current) away.current.hand = true; go(to); },
    /** The line of a reply; and whether what is in sight now is only passed by: the page is on its way to where it goes, or has just come into sight. */
    line: (id: number) => at.current.get(id), passes: () => (glide.current !== null && !glide.current.there) || (!was.current?.view && box.current!.clientHeight > 0),
    /** A finger that rests on it, one that drags it, the wheel (with Ctrl it zooms), and a key: any may move them (Tab goes on to what it reaches), so any ends a move of the page's own but a modifier alone. */
    hold: () => hold(false), drags: () => hold(true), wheeled: (e: { deltaX: number; deltaY: number; ctrlKey: boolean }) => hold(-e.deltaY > Math.abs(e.deltaX) && !e.ctrlKey), keyed: (e: Pressed) => { if (away.current) away.current.hand = true; if (!scrolls(e) && !/^(Shift|Control|Alt|Meta)$/.test(e.key)) glide.current = null; keyed(e); },
    /** A note or a row the reader opens grows under their finger: they read it from its beginning. A tap on anything else lets go of nothing. */
    pressed: (e: { target: EventTarget }) => { glide.current = null; opening.current = false; if ((e.target as Element).closest('summary, button')) { stood.current = null; settles(); if (away.current) Object.assign(away.current, { end: false, hand: true }); } },
    scrolled,
    row: useCallback((id: number, e: HTMLElement | null) => { if (e) at.current.set(id, e); else at.current.delete(id); }, []),
  };
}

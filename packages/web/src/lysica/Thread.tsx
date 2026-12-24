// The conversation with Lysica: the owner's words on the right, hers on the left with her portrait, what she did in
// between as a trail of small chips (orders, workers started, pictures painted), pictures from her studio inline, and
// the sticker code picks for a reply (never the model, mood.ts). Markdown is rendered from blocks (chat.ts) into
// elements: no HTML from a reply ever reaches the page. What she writes may repeat what others wrote to her, so a link
// says the host it goes to unless its own words are that address.
import { Component, Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { named, type LysicaManifest } from '../data/index.ts';
import { AnswerButton, Host, Icon, PageLink, saysHost, useLost, useQuestion, whenText } from '../kit/index.ts';
import { ArtImage, Portrait } from './Avatar.tsx';
import type { ActIcon } from './asked.ts';
import { blocks, isPrompt, type Inline, type Pending, type ThreadItem } from './chat.ts';
import { threadNote, type HistoryLoad } from './her.ts';
import { stickerFor } from './mood.ts';

/** Who sent a prompt that is not the owner's, by the hub's record (chat.ts). */
const SENT_BY = { note: 'A note from Fleet', hers: 'She sent this herself', unsigned: 'Not from your message box; who sent it is not known' } as const;

const ACT_GLYPH: Record<ActIcon, string> = { fleet: '☾', spawn: '⚔', order: '➤', wait: '⧗', read: '◉', stop: '■', swap: '⇄', paint: '✎', look: '◎', search: '⌕', tool: '✦' };

function Inl({ parts }: { parts: Inline[] }) {
  return <>{parts.map((p, i) => {
    if (p.t === 'b') return <b key={i}>{p.v}</b>;
    if (p.t === 'i') return <em key={i}>{p.v}</em>;
    if (p.t === 'code') return <code key={i}>{p.v}</code>;
    if (p.t === 'link') return <a key={i} href={p.href} target="_blank" rel="noopener noreferrer">{p.v}{!saysHost(p.v, p.href) && <Host href={p.href} />}</a>;
    return <Fragment key={i}>{p.v}</Fragment>;
  })}</>;
}

/** A sticker by id. `lively`: the one code picked for her reply plays its animated version when there is one. */
function Sticker({ manifest, id, lively = false }: { manifest: LysicaManifest | null; id: string; lively?: boolean }) {
  const moving = lively ? manifest?.animated?.find((x) => x.id === `${id}-animated`) : undefined;
  const s = moving ?? manifest?.stickers.find((x) => x.id === id) ?? manifest?.animated?.find((x) => x.id === id);
  if (!s || !manifest) return <span className="chip">[{id}]</span>;
  return <ArtImage manifest={manifest} file={s.file} className="lys-sticker" alt={s.caption} title={s.caption} data-testid="lys-sticker" data-sticker={id} draggable={false} />;
}

export function Rich({ text, manifest }: { text: string; manifest: LysicaManifest | null }) {
  return <>{blocks(text).map((b, i) => {
    if (b.t === 'p') return <p key={i}><Inl parts={b.inl} /></p>;
    if (b.t === 'head') return <p key={i} className="lys-head" role="heading" aria-level={3}><Inl parts={b.inl} /></p>;
    if (b.t === 'quote') return <blockquote key={i}><Inl parts={b.inl} /></blockquote>;
    if (b.t === 'ul' || b.t === 'ol') {
      const items = b.items.map((it, j) => <li key={j}><Inl parts={it} /></li>);
      return b.t === 'ul' ? <ul key={i}>{items}</ul> : <ol key={i} start={b.start}>{items}</ol>;
    }
    if (b.t === 'table') {
      // On a narrow panel each cell says its column's name before it (panel.css), so a row reads without its head.
      const label = (k: number) => (b.head[k] ?? []).map((p) => p.v).join('');
      return (
        <table key={i} className="lys-table">
          <thead><tr>{b.head.map((c, k) => <th key={k}><Inl parts={c} /></th>)}</tr></thead>
          <tbody>{b.rows.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k} data-label={label(k) ? `${label(k)}: ` : ''}><Inl parts={c} /></td>)}</tr>)}</tbody>
        </table>
      );
    }
    if (b.t === 'code') return <pre key={i}><code>{b.v}</code></pre>;
    if (b.t === 'img') return <a key={i} className="lys-pic" href={b.src} target="_blank" rel="noopener"><img src={b.src} alt={b.alt} loading="lazy" data-testid="lys-picture" /></a>;
    return <Sticker key={i} manifest={manifest} id={b.id} />;
  })}</>;
}

/** Consecutive acts become one trail. What she was about to do when Claude Code asked for it is no act: the line that says she asked
 *  says it, for she may never have done it. */
type Row = { kind: 'trail'; id: number; acts: Extract<ThreadItem, { kind: 'act' }>[] } | Exclude<ThreadItem, { kind: 'act' }>;
export function rows(items: ThreadItem[]): Row[] {
  const out: Row[] = [];
  for (const it of items) {
    const last = out.at(-1);
    if (it.kind === 'ask' && last?.kind === 'trail') {
      const at = last.acts.findLastIndex((a) => a.tool === it.tool && a.detail === it.detail);
      if (at >= 0) last.acts.splice(at, 1);
      if (last.acts.length === 0) out.pop();
    }
    if (it.kind === 'act') { if (last?.kind === 'trail') last.acts.push(it); else out.push({ kind: 'trail', id: it.id, acts: [it] }); }
    else out.push(it);
  }
  return out;
}

/** When it was said, as the owner would say it, with the exact moment under the pointer. */
const Said = ({ at }: { at: string }) => <time title={at && new Date(at).toLocaleString()}>{whenText(at)}</time>;

/**
 * What she asks to use, whole, and the owner's answers. It stands under the conversation, not
 * in it: what her helpers do meanwhile comes into the list and scrolls it, and would hold the answers for as long as they work.
 */
function Asks({ q }: { q: NonNullable<ReturnType<typeof useQuestion>> }) {
  return (
    <div className={`lys-ask${q.gone ? ' gone' : ''}`} data-testid={q.gone ? undefined : 'lys-permission'}>
      <div><b>{named('Lysica wants permission')}</b>{q.asked?.tool && <> for <code>{q.asked.tool}</code></>}</div>
      {q.asked?.summary && <p className={q.asked.className} data-testid="lys-asked">{q.asked.summary}</p>}
      {q.asked?.lasting && <p className="asked-lasting" data-testid="lys-lasting"><Icon name="shield" size={13} />{q.asked.lasting}</p>}
      <div className="answers">
        <AnswerButton className="btn btn-primary btn-small" {...q.press(1)} data-testid="lys-allow">Approve</AnswerButton>
        <AnswerButton className="btn btn-danger btn-small" {...q.press(3)} data-testid="lys-deny">Deny</AnswerButton>
        <AnswerButton className="btn btn-small" {...q.press(2)} data-testid="lys-allow-always">Approve and stop asking</AnswerButton>
      </div>
    </div>
  );
}

/** How near its end the conversation still follows what comes. */
const NEAR_PX = 80;
/** How long a smooth move goes on at the least: what comes until then belongs to it. */
const GLIDE_MS = 800;
/** Drawn frames in a row in which a smooth move stands still before it counts as dropped. Frames and not time: on one processor shared by four
 * browsers a move that was running stood for up to 2.1 s, and for 3 frames at the most. */
const DROPPED_FRAMES = 30;

/** Calls `tell` when another `on` is about to be drawn, while all still stands where it did: no hook can read that. */
class Before extends Component<{ on: string; tell: () => void; children: ReactNode }> {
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
 */
function useReading(items: ThreadItem[], history: HistoryLoad, answer: number | null, mine: number, rest: string) {
  const box = useRef<HTMLDivElement>(null), lines = useRef<HTMLDivElement>(null), at = useRef(new Map<number, HTMLElement>());
  const was = useRef<{ history: HistoryLoad; ids: ReadonlySet<number>; mine: number; height: number; view: number } | null>(null);
  /** Before what comes is drawn: how far it was scrolled, whether that is its end, and what was in view, each with where it stood, what is being read first. */
  const seen = useRef<{ top: number; end: boolean; lines: [HTMLElement, number][] } | null>(null);
  /** A move of the page's own: over once it is `there` and `until` has passed, however long a slow phone or a hidden page takes for it, or at the
   * reader's hand. Known limit: who is scrolled away during it by something else (a screen reader) is taken on by the next thing that comes. */
  const glide = useRef<{ to: number | null; until: number; there: boolean } | null>(null), moving = () => (glide.current && (!glide.current.there || Date.now() < glide.current.until) ? glide.current : null);
  /** What the last move went to, and how far down that was; null: nothing is held in place. */
  const stood = useRef<{ to: number | null; top: number } | null>(null);
  const frame = useRef(0), [fresh, setFresh] = useState<Fresh | null>(null);
  const key = [items.length, items[0]?.id, items.at(-1)?.id, history, mine, rest].join(' ');
  /** How far down the first line of the answer `id` is, or the end when that shows all of it. */
  const place = (id: number | null): number => {
    const b = box.current!, answer = id === null ? undefined : at.current.get(id), end = b.scrollHeight - b.clientHeight;
    return answer ? Math.max(0, Math.min(end, answer.offsetTop - b.offsetTop - 14)) : end;
  };
  const go = (id: number | null, opening = false) => {
    const b = box.current!, top = place(id), smooth = !opening && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    glide.current = smooth ? { to: id, until: Date.now() + GLIDE_MS, there: Math.abs(b.scrollTop - top) <= 2 } : null;
    stood.current = { to: id, top };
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
  const grew = useRef(() => undefined as void);
  grew.current = () => {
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
    const b = box.current!, then = was.current, from = seen.current ?? { top: b.scrollTop, end: false, lines: [] };
    seen.current = null;
    const came = then ? items.filter((i) => !then.ids.has(i.id)) : [];
    // Her first answer that is newer than all that was there: what comes in above is never gone to.
    const last = Math.max(0, ...(then?.ids ?? [])), now = came.find((i) => i.kind === 'her' && i.id > last)?.id ?? null;
    const under = moving();
    const line = from.lines.find(([e]) => e.parentElement === lines.current), moved = line ? line[0].offsetTop - b.offsetTop - line[1] : 0;
    if (moved) {
      b.scrollTo({ top: from.top + moved, behavior: 'instant' });
      if (stood.current) stood.current = { ...stood.current, top: stood.current.top + moved };
    }
    setFresh((f) => (f && f.to !== null && !at.current.has(f.to) ? null : f)); // it is there no more (an older log of the hub's)
    // Older than all that was there is her earlier conversation, and no news.
    const oldest = then?.ids.size ? Math.min(...then.ids) : 0, told = came.filter((i) => i.kind !== 'act' && i.kind !== 'you' && i.id > oldest);
    const isAbove = (i: ThreadItem, top: number) => at.current.get(i.id)!.offsetTop - b.offsetTop < top;
    const unseen = (i: ThreadItem | undefined, top: number) => {
      const next = { to: i?.id ?? null, hers: i?.kind === 'her', above: i !== undefined && isAbove(i, top) };
      setFresh((f) => (f && first(f, next) ? f : next));
    };
    // What the hub greeted with is read already while her earlier conversation is on its way: that this comes, does not, or is asked for once more moves only who is at the end.
    const stage = then && then.history !== 'loading' && history !== 'loaded' ? then.history : history;
    if (items.length === 0 && mine === 0) { /* what an empty one says is read from its beginning */ }
    else if (!then || (then.history !== stage && (!then.ids.size || from.end))) go(answer, true);
    else if (mine > then.mine) go(null);
    else if (under || from.end) {
      // An answer of hers that it is on its way to is unread until it is there: it goes on to that one, and what comes after it is told. Known
      // limits: one just reached is passed by the next that comes within GLIDE_MS, and a note at the end by a long answer right after it.
      const kept = under && !under.there && under.to !== null && at.current.has(under.to) ? under.to : null;
      go(kept ?? now ?? under?.to ?? null);
      const { top } = stood.current!, untold = told.filter((i) => isAbove(i, top) || (kept !== null && i.id > kept));
      if (untold.length) unseen(untold.find((i) => i.kind === 'her') ?? untold.find((i) => isAbove(i, top)), top);
    } else if (told.length) unseen(told.find((i) => i.kind === 'her') ?? told.find((i) => isAbove(i, b.scrollTop)), b.scrollTop);
    was.current = { history: stage, ids: new Set(items.map((i) => i.id)), mine: Math.max(mine, then?.mine ?? 0), height: b.scrollHeight, view: b.clientHeight };
  }, [key]);
  return {
    box, lines, fresh, key, before, go: () => go(fresh?.to ?? null),
    /** The reader's own hand ends a move that is under way. */
    hold: () => { glide.current = null; },
    /** A note the reader opens grows under their finger: they read it from its beginning. */
    pressed: () => { glide.current = stood.current = null; },
    scrolled: () => {
      const b = box.current!, end = b.scrollHeight - b.scrollTop - b.clientHeight <= NEAR_PX;
      if (glide.current && Math.abs(b.scrollTop - stood.current!.top) <= 2) glide.current.there = true;
      // What came in above is seen once they are back up at it, not by reading on to the end, nor while the page itself moves on past it.
      const up = fresh?.above ? at.current.get(fresh.to!) : undefined, from = moving() ? stood.current!.top : b.scrollTop;
      if (fresh && (up ? up.offsetTop - b.offsetTop >= from : end)) setFresh(null);
      if (end) stood.current ??= { to: null, top: b.scrollTop };
    },
    row: useCallback((id: number, e: HTMLElement | null) => { if (e) at.current.set(id, e); else at.current.delete(id); }, []),
  };
}

/** What she said last, unless the owner said something since: then that is where they left off. */
function newestAnswer(items: ThreadItem[], pending: readonly Pending[]): number | null {
  const last = items.findLast((i) => i.kind === 'her' || i.kind === 'you');
  return last?.kind === 'her' && pending.length === 0 ? last.id : null;
}

/**
 * One line of the conversation. The page is drawn each second and at every event of any session; a line only when it, or the day, is
 * another one (`today`: a time names its day once that is over).
 */
const Line = memo(function Line({ r, manifest, sid, sticker, row }: { r: Row; manifest: LysicaManifest | null; sid: string; sticker: string | undefined; row: (id: number, e: HTMLElement | null) => void; today: string }) {
  const own = (e: HTMLElement | null) => row(r.id, e);
  const rest = <PageLink to={`/session/${encodeURIComponent(sid)}`}>her terminal</PageLink>;
  if (r.kind === 'trail') return (
    <div ref={own} className="lys-trail" data-testid="lys-trail">
      {r.acts.map((a) => <span key={a.id} className={`lys-act act-${a.icon}`} title={a.detail || a.tool}><i>{ACT_GLYPH[a.icon]}</i>{a.label}{a.detail ? <small>{a.detail}</small> : null}</span>)}
    </div>
  );
  if (r.kind === 'you') return (
    <div ref={own} className="lys-msg you" data-testid="lys-you">
      <div className="lys-bubble rich"><Rich text={r.text} manifest={manifest} />{r.cut && <p className="muted small" data-testid="lys-you-cut">… she has all of it; the rest is in {rest}</p>}</div>
      <Said at={r.at} />
    </div>
  );
  if (r.kind === 'her') return (
    <div ref={own} className="lys-msg her" data-testid="lys-her">
      <Portrait manifest={manifest} size={34} />
      <div className="lys-col">
        <div className="lys-bubble rich"><Rich text={r.text} manifest={manifest} />{r.cut && <p className="muted small" data-testid="lys-cut">… her reply goes on in {rest}</p>}</div>
        {sticker && <Sticker manifest={manifest} id={sticker} lively />}
        <Said at={r.at} />
      </div>
    </div>
  );
  if (r.kind === 'note' || r.kind === 'hers' || r.kind === 'unsigned') return (
    <details ref={own} className="lys-note" data-testid={`lys-${r.kind}`}>
      <summary>{r.kind === 'note' && r.answer ? `From Fleet: you chose «${r.answer}»` : SENT_BY[r.kind]}{r.kind === 'note' && r.answer === '' && ': your answer to a card'}</summary>
      <p className="lys-told">{r.text}</p>
      {r.cut && <p className="muted small">… the rest is in {rest}</p>}
    </details>
  );
  if (r.kind === 'ask') return <div ref={own} className="lys-note warn">She asked permission for <code>{r.tool}</code> {r.detail}</div>;
  return <div ref={own} className="lys-note err" data-testid="lys-error">{r.text}</div>;
});

export function Thread({ items, pending, session, history, manifest, hears = false, onRetry, onResend }: {
  /**
   * `history`: whether her earlier conversation has arrived (before that an empty thread is not an empty conversation). `pending`: what
   * the owner sent and she has not taken as theirs; `onResend` sends one she read inside a note of Fleet's again, in its place. `hears`: she can be spoken to from here.
   */
  items: ThreadItem[]; pending: readonly Pending[]; session: SessionInfo; history: HistoryLoad; manifest: LysicaManifest | null; hears?: boolean; onRetry: () => void; onResend: (text: string) => void;
}) {
  const available = useMemo(() => new Set((manifest?.stickers ?? []).map((s) => s.id)), [manifest]);
  const list = useMemo(() => rows(items), [items]);
  // Stickers for her replies, decided once per thread from what each reply answers.
  const stickers = useMemo(() => {
    const out = new Map<number, string>();
    let prompt = '';
    let since = 99;
    for (const it of items) {
      if (isPrompt(it)) prompt = it.kind === 'you' ? it.text : '';
      if (it.kind !== 'her') continue;
      const s = stickerFor({ prompt, reply: it.text, sinceLast: since, hour: new Date(it.at).getHours(), available });
      if (s) { out.set(it.id, s); since = 0; } else since++;
    }
    return out;
  }, [items, available]);
  const lost = useLost() !== null; // nothing turns while the hub is out of reach
  const busy = !lost && (session.state === 'busy' || session.state === 'spawning');
  const isEmpty = list.length + pending.length === 0;
  const note = threadNote(history, isEmpty, session.state, lost);
  const q = useQuestion(session.state === 'awaiting-permission' ? session : null);
  const today = new Date().toDateString();
  const last = list.at(-1), doing = last?.kind === 'trail' ? last.acts.at(-1)! : null;
  const reading = useReading(items, history, newestAnswer(items, pending), pending.reduce((m, p) => Math.max(m, p.id), 0), `${session.state} ${q?.key ?? ''}`);

  return (
    <Before on={reading.key} tell={reading.before}>
    <div ref={reading.box} className="lys-thread" data-testid="lys-thread" data-history={history} onScroll={reading.scrolled} onWheel={reading.hold} onTouchMove={reading.hold} onPointerDown={reading.hold} onKeyDown={reading.hold} onClick={reading.pressed}>
    <div ref={reading.lines} className="lys-lines">
      {note && (
        <div className={isEmpty ? 'lys-empty' : 'lys-empty lys-history-note'} data-testid="lys-empty">
          {isEmpty && <Portrait manifest={manifest} size={64} mood="happy" />}
          <p><b>{note.lead}</b> {note.rest}</p>
          {note.retry && <button className="btn btn-small" onClick={onRetry} data-testid="lys-history-retry">Try again</button>}
          {note.tip && <p className="muted small" data-testid="lys-tip">Try: «Start a worker in my notes repo that summarizes this week's commits»{hears && ', or tap the moon and just talk'}.</p>}
        </div>
      )}
      {list.map((r) => <Line key={r.kind === 'trail' ? `t${r.id}` : r.id} r={r} manifest={manifest} sid={session.id} sticker={stickers.get(r.id)} row={reading.row} today={today} />)}
      {pending.map((p) => (p.read === 'fleets' ? (
        <div key={`p${p.id}`} className="lys-msg you pending fleets" data-testid="lys-read-as-fleets">
          <div className="lys-bubble rich"><Rich text={p.text} manifest={manifest} /></div>
          <p className="lys-unread small"><span>She read this inside a note of Fleet's, not as yours</span>
            <AnswerButton answers={`send «${p.text}» as yours`} className="btn btn-small" onClick={() => onResend(p.text)} data-testid="lys-send-as-yours">Send as yours</AnswerButton></p>
        </div>
      ) : (
        <div key={`p${p.id}`} className="lys-msg you pending" data-testid="lys-pending"><div className="lys-bubble rich"><Rich text={p.text} manifest={manifest} /></div><time>sending…</time></div>
      )))}
      {busy && (
        <div className="lys-typing" data-testid="lys-typing">
          <Portrait manifest={manifest} size={26} mood="thinking" />
          <span>{doing ? `${doing.label}…` : named('Lysica is thinking')}</span><i /><i /><i />
        </div>
      )}
    </div>
    </div>
    {reading.fresh && <button className="btn btn-small lys-new" onClick={reading.go} aria-label="Go to what is new" data-testid="lys-new"><Icon name={reading.fresh.above ? 'up' : 'down'} size={14} /> New</button>}
    {q && <Asks key={q.key} q={q} />}
    </Before>
  );
}

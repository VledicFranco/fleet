// The conversation with Lysica: the owner's words on the right, hers on the left with her portrait, what she did in
// between as a trail of small chips (orders, workers started, pictures painted), pictures from her studio inline, and
// the sticker code picks for a reply (never the model, mood.ts). Markdown is rendered from blocks (chat.ts) into
// elements: no HTML from a reply ever reaches the page. What she writes may repeat what others wrote to her, so a link
// says the host it goes to unless its own words are that address.
import { Fragment, memo, useMemo } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { named, type LysicaManifest } from '../data/index.ts';
import { AnswerButton, CHOOSE_THERE, DISMISS, Host, Icon, navigate, PageLink, saysHost, useLost, useQuestion, whenText } from '../kit/index.ts';
import { ArtImage, Portrait } from './Avatar.tsx';
import type { ActIcon } from './asked.ts';
import { blocks, isPrompt, type Inline, type Pending, type ThreadItem } from './chat.ts';
import { threadNote, type HistoryLoad } from './her.ts';
import { stickerFor } from './mood.ts';
import { Before, useReading } from './reading.tsx';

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
function Asks({ q, sid }: { q: NonNullable<ReturnType<typeof useQuestion>>; sid: string }) {
  return (
    <div className={`lys-ask${q.gone ? ' gone' : ''}`} data-testid={q.gone ? undefined : 'lys-permission'}>
      <div><b>{named(q.chooses ? 'Lysica asks you to choose' : 'Lysica wants permission')}</b>{q.asked?.tool && <> for <code>{q.asked.tool}</code></>}</div>
      {q.asked?.summary && <p className={q.asked.className} data-testid="lys-asked">{q.asked.summary}</p>}
      {q.asked?.lasting && <p className="asked-lasting" data-testid="lys-lasting"><Icon name="shield" size={13} />{q.asked.lasting}</p>}
      {q.chooses && <div className="muted small">{CHOOSE_THERE}</div>}
      {q.chooses ? <div className="answers">
        <AnswerButton answers={q.key} className="btn btn-primary btn-small" disabled={q.gone} onClick={() => navigate(`/session/${encodeURIComponent(sid)}`)} data-testid="lys-terminal">Open her terminal</AnswerButton>
        <AnswerButton className="btn btn-small" {...q.press(3)} data-testid="lys-dismiss">{DISMISS}</AnswerButton>
      </div> : <div className="answers">
        <AnswerButton className="btn btn-primary btn-small" {...q.press(1)} data-testid="lys-allow">Approve</AnswerButton>
        <AnswerButton className="btn btn-danger btn-small" {...q.press(3)} data-testid="lys-deny">Deny</AnswerButton>
        <AnswerButton className="btn btn-small" {...q.press(2)} data-testid="lys-allow-always">Approve and stop asking</AnswerButton>
      </div>}
    </div>
  );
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
    {q && <Asks key={q.key} q={q} sid={session.id} />}
    </Before>
  );
}

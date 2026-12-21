// The conversation with Lysica: the owner's words on the right, hers on the left with her portrait, what she did in
// between as a trail of small chips (orders, workers started, pictures painted), pictures from her studio inline, and
// the sticker code picks for a reply (never the model, mood.ts). Markdown is rendered from blocks (chat.ts) into
// elements: no HTML from a reply ever reaches the page.
import { Fragment, useEffect, useMemo, useRef } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import type { LysicaManifest } from '../data/index.ts';
import { allowMoreText, clockTime } from '../kit/index.ts';
import { ArtImage, Portrait } from './Avatar.tsx';
import { blocks, type ActIcon, type Inline, type ThreadItem } from './chat.ts';
import { threadNote, type HistoryLoad } from './her.ts';
import { stickerFor } from './mood.ts';

const ACT_GLYPH: Record<ActIcon, string> = { fleet: '☾', spawn: '⚔', order: '➤', wait: '⧗', read: '◉', stop: '■', swap: '⇄', paint: '✎', look: '◎', search: '⌕', tool: '✦' };

function Inl({ parts }: { parts: Inline[] }) {
  return <>{parts.map((p, i) => {
    if (p.t === 'b') return <b key={i}>{p.v}</b>;
    if (p.t === 'i') return <em key={i}>{p.v}</em>;
    if (p.t === 'code') return <code key={i}>{p.v}</code>;
    if (p.t === 'link') return <a key={i} href={p.href} target="_blank" rel="noopener noreferrer">{p.v}</a>;
    return <Fragment key={i}>{p.v}</Fragment>;
  })}</>;
}

/** A sticker by id. `lively`: the one code picked for her reply plays its animated version when there is one. */
function Sticker({ manifest, id, lively = false }: { manifest: LysicaManifest | null; id: string; lively?: boolean }) {
  const moving = lively ? manifest?.animated?.find((x) => x.id === `${id}-animated`) : undefined;
  const s = moving ?? manifest?.stickers.find((x) => x.id === id) ?? manifest?.animated?.find((x) => x.id === id);
  if (!s) return <span className="chip">[{id}]</span>;
  return <ArtImage manifest={manifest} file={s.file} className="lys-sticker" alt={s.caption} title={s.caption} data-testid="lys-sticker" data-sticker={id} draggable={false} />;
}

export function Rich({ text, manifest }: { text: string; manifest: LysicaManifest | null }) {
  return <>{blocks(text).map((b, i) => {
    if (b.t === 'p') return <p key={i}><Inl parts={b.inl} /></p>;
    if (b.t === 'ul') return <ul key={i}>{b.items.map((it, j) => <li key={j}><Inl parts={it} /></li>)}</ul>;
    if (b.t === 'code') return <pre key={i}><code>{b.v}</code></pre>;
    if (b.t === 'img') return <a key={i} className="lys-pic" href={b.src} target="_blank" rel="noopener"><img src={b.src} alt={b.alt} loading="lazy" data-testid="lys-picture" /></a>;
    return <Sticker key={i} manifest={manifest} id={b.id} />;
  })}</>;
}

/** Consecutive acts become one trail. */
type Row = { kind: 'trail'; id: number; acts: Extract<ThreadItem, { kind: 'act' }>[] } | Exclude<ThreadItem, { kind: 'act' }>;
function rows(items: ThreadItem[]): Row[] {
  const out: Row[] = [];
  for (const it of items) {
    const last = out.at(-1);
    if (it.kind === 'act') { if (last?.kind === 'trail') last.acts.push(it); else out.push({ kind: 'trail', id: it.id, acts: [it] }); }
    else out.push(it);
  }
  return out;
}

export function Thread({ items, pending, session, history, manifest, onAnswer, onRetry }: {
  /** `history`: whether her earlier conversation has arrived (before that an empty thread is not an empty conversation). */
  items: ThreadItem[]; pending: string[]; session: SessionInfo; history: HistoryLoad; manifest: LysicaManifest | null; onAnswer: (choice: number) => void; onRetry: () => void;
}) {
  const end = useRef<HTMLDivElement>(null);
  const available = useMemo(() => new Set((manifest?.stickers ?? []).map((s) => s.id)), [manifest]);
  const list = useMemo(() => rows(items), [items]);
  // Stickers for her replies, decided once per thread from what each reply answers.
  const stickers = useMemo(() => {
    const out = new Map<number, string>();
    let prompt = '';
    let since = 99;
    for (const it of items) {
      if (it.kind === 'you') prompt = it.text;
      if (it.kind === 'note') prompt = '';
      if (it.kind !== 'her') continue;
      const s = stickerFor({ prompt, reply: it.text, sinceLast: since, hour: new Date(it.at).getHours(), available });
      if (s) { out.set(it.id, s); since = 0; } else since++;
    }
    return out;
  }, [items, available]);
  const busy = session.state === 'busy' || session.state === 'spawning';
  const isEmpty = list.length + pending.length === 0;
  const note = threadNote(history, isEmpty, session.state);
  const lastAct = [...items].reverse().find((i) => i.kind === 'act' || i.kind === 'her' || i.kind === 'you');
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [items.length, pending.length, busy, session.state]);

  return (
    <div className="lys-thread" data-testid="lys-thread" data-history={history}>
      {note && (
        <div className={isEmpty ? 'lys-empty' : 'lys-empty lys-history-note'} data-testid="lys-empty">
          {isEmpty && <Portrait manifest={manifest} size={64} mood="happy" />}
          <p><b>{note.lead}</b> {note.rest}</p>
          {note.retry && <button className="btn btn-small" onClick={onRetry} data-testid="lys-history-retry">Try again</button>}
          {note.tip && <p className="muted small">Try: “Start a worker in my notes repo that summarizes this week's commits”, or hold the moon button and just talk.</p>}
        </div>
      )}
      {list.map((r) => {
        if (r.kind === 'trail') return (
          <div key={`t${r.id}`} className="lys-trail" data-testid="lys-trail">
            {r.acts.map((a) => <span key={a.id} className={`lys-act act-${a.icon}`} title={a.detail || a.tool}><i>{ACT_GLYPH[a.icon]}</i>{a.label}{a.detail ? <small>{a.detail}</small> : null}</span>)}
          </div>
        );
        if (r.kind === 'you') return (
          <div key={r.id} className="lys-msg you" data-testid="lys-you">
            <div className="lys-bubble"><Rich text={r.text} manifest={manifest} /></div>
            <time>{clockTime(r.at)}</time>
          </div>
        );
        if (r.kind === 'her') return (
          <div key={r.id} className="lys-msg her" data-testid="lys-her">
            <Portrait manifest={manifest} size={34} />
            <div className="lys-col">
              <div className="lys-bubble"><Rich text={r.text} manifest={manifest} />{r.cut && <p className="muted small" data-testid="lys-cut">… her reply goes on in <a href={`#/session/${encodeURIComponent(session.id)}`}>her terminal</a>.</p>}</div>
              {stickers.has(r.id) && <Sticker manifest={manifest} id={stickers.get(r.id)!} lively />}
              <time>{clockTime(r.at)}</time>
            </div>
          </div>
        );
        if (r.kind === 'note') return <details key={r.id} className="lys-note" data-testid="lys-note"><summary>Fleet told her about a release</summary><p className="lys-told">{r.text}</p>{r.cut && <p className="muted small">… the rest is in <a href={`#/session/${encodeURIComponent(session.id)}`}>her terminal</a>.</p>}</details>;
        if (r.kind === 'ask') return <div key={r.id} className="lys-note warn">She asked permission for <code>{r.tool}</code> {r.detail}</div>;
        return <div key={r.id} className="lys-note err" data-testid="lys-error">{r.text}</div>;
      })}
      {pending.map((p, i) => (
        <div key={`p${i}`} className="lys-msg you pending" data-testid="lys-pending"><div className="lys-bubble"><Rich text={p} manifest={manifest} /></div><time>sending…</time></div>
      ))}
      {session.state === 'awaiting-permission' && (
        <div className="lys-ask" data-testid="lys-permission">
          <div><b>Lysica wants permission</b>{session.pendingPermission ? <> for <code>{session.pendingPermission.tool}</code> {session.pendingPermission.summary}</> : null}</div>
          <div className="row gap">
            <button className="btn btn-primary btn-small" onClick={() => onAnswer(1)} data-testid="lys-allow">Allow</button>
            <button className="btn btn-small" onClick={() => onAnswer(2)}>Allow and {allowMoreText(session.pendingPermission?.tool)}</button>
            <button className="btn btn-danger btn-small" onClick={() => onAnswer(3)}>Deny</button>
          </div>
        </div>
      )}
      {busy && (
        <div className="lys-typing" data-testid="lys-typing">
          <Portrait manifest={manifest} size={26} mood="thinking" />
          <span>{lastAct?.kind === 'act' ? `${lastAct.label}…` : 'Lysica is thinking'}</span><i /><i /><i />
        </div>
      )}
      <div ref={end} />
    </div>
  );
}

// A chat element, drawn: what parse.ts read from a `ui-<kind>` block of a reply, as elements of ours and never as markup of
// hers. A state has its shape and its word (kit/tone.tsx), a bar says its figures in words beside it, a link says its host, and
// a choice sends exactly the words it shows, through the button of everything that asks. Where nothing can be sent (`onSay`
// absent: a worker's last answer) the choices are a plain list.
import type { ReactNode } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { AnswerButton, Host, Inl, inline, PageLink, saysHost, ToneIcon, useFleet, type Tone } from '../../kit/index.ts';
import { meterWords, share, type El, type State, type StepState } from './parse.ts';

type Of<K extends El['kind']> = Extract<El, { kind: K }>;

/** The shape each state wears, one of the page's six; `info` has none of them and draws its own. */
const TONE: Record<State | StepState, Tone | null> = { ok: 'done', warn: 'needs-you', err: 'broken', info: null, done: 'done', now: 'working', next: 'quiet', failed: 'broken' };
const WORD: Record<State | StepState, string> = { ok: 'OK:', warn: 'Warning:', err: 'Problem:', info: 'Note:', done: 'Done:', now: 'Now:', next: 'To do:', failed: 'Failed:' };

/** A state's shape, with its word for whoever does not see it. */
function Mark({ state, size = 16 }: { state: State | StepState; size?: number }) {
  const tone = TONE[state];
  if (tone) return <ToneIcon tone={tone} size={size} label={WORD[state]} />;
  return (
    <span className="tone el-info">
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.4v.1" /></svg>
      <span className="sr">{WORD[state]}</span>
    </span>
  );
}

/** Her words in a cell, with their bold, code and links. */
const Words = ({ text }: { text: string }) => <Inl parts={inline(text)} />;

/** A headline with its state, and what stands under it. */
function Headed({ state, head, text, strong }: { state: State; head: string; text: string; strong: boolean }) {
  return (
    <div className={strong ? 'el-verdict' : 'el-callout'} data-state={state}>
      <Mark state={state} size={strong ? 20 : 16} />
      <div>
        <p className="el-head" role="heading" aria-level={3}>{head}</p>
        {text && <p className="el-sub"><Words text={text} /></p>}
      </div>
    </div>
  );
}

/** A bar that is full by `part` (0 to 1). Its figures stand in words beside it, so it says nothing itself. */
const Bar = ({ part, className }: { part: number; className: string }) => <span className={`el-track ${className}`} aria-hidden="true"><i style={{ width: `${Math.round(part * 1000) / 10}%` }} /></span>;

function Compare({ el }: { el: Of<'compare'> }) {
  return (
    <table className="el-compare">
      <thead><tr><td />{el.options.map((o, k) => <th key={k} scope="col" data-pick={o.pick || undefined}>{o.name}{o.pick && <small className="el-pick">recommended</small>}</th>)}</tr></thead>
      <tbody>{el.rows.map((r, j) => (
        <tr key={j}><th scope="row">{r.name}</th>{r.cells.map((c, k) => <td key={k} data-pick={el.options[k].pick || undefined} data-label={`${el.options[k].name}${el.options[k].pick ? ' (recommended)' : ''}: `}><Words text={c} /></td>)}</tr>
      ))}</tbody>
    </table>
  );
}

/** The page of the worker she names, while exactly one live worker has that name: a name is a label, and two of one say nothing. Never her own session. */
export function workerPage(sessions: readonly Pick<SessionInfo, 'id' | 'name' | 'role' | 'state'>[], name: string): string | null {
  const live = sessions.filter((s) => s.name === name && s.role === 'worker' && s.state !== 'exited');
  return live.length === 1 ? `/session/${encodeURIComponent(live[0].id)}` : null;
}

function Workers({ el }: { el: Of<'workers'> }) {
  const { sessions } = useFleet();
  return (
    <ul className="el-rows el-workers">{el.items.map((i, k) => {
      const to = workerPage(sessions, i.name);
      return <li key={k}><b>{to ? <PageLink to={to}>{i.name}</PageLink> : i.name}</b><span>{i.says && <Words text={i.says} />}{i.note && <small><Words text={i.note} /></small>}</span></li>;
    })}</ul>
  );
}

function Choices({ el, onSay }: { el: Of<'choices'>; onSay?: (text: string) => void }) {
  if (!onSay) return <ul className="el-said" data-testid="el-choices-plain">{el.labels.map((l, k) => <li key={k}>{l}</li>)}</ul>;
  return (
    <div className="el-choices" role="group" aria-label="Answer her with">
      {el.labels.map((l) => <AnswerButton key={l} answers={`say «${l}»`} className="btn btn-small btn-wrap" onClick={() => onSay(l)} data-testid="el-choice">{l}</AnswerButton>)}
    </div>
  );
}

function inside(el: El, onSay?: (text: string) => void): ReactNode {
  switch (el.kind) {
    case 'verdict': return <Headed state={el.state} head={el.head} text={el.text} strong />;
    case 'callout': return <Headed state={el.state} head={el.title} text={el.text} strong={false} />;
    case 'stats': return (
      <dl className="el-stats">{el.items.map((i, k) => (
        <div key={k} data-state={i.state ?? undefined}><dt>{i.label}</dt><dd><b>{i.state && <Mark state={i.state} size={14} />}{i.value}</b>{i.note && <small><Words text={i.note} /></small>}</dd></div>
      ))}</dl>
    );
    case 'meter': return (
      <ul className="el-rows el-meters">{el.items.map((i, k) => <li key={k}><b>{i.label}</b><span className="el-fig">{meterWords(i)}</span><Bar part={share(i.value, i.max)} className="el-meter" /></li>)}</ul>
    );
    case 'bars': {
      const most = Math.max(...el.items.map((i) => i.value));
      return <ul className="el-rows el-bars">{el.items.map((i, k) => <li key={k}><b>{i.label}</b><span className="el-fig">{i.value}{i.unit && ` ${i.unit}`}</span><Bar part={share(i.value, most)} className="el-bar" /></li>)}</ul>;
    }
    case 'steps': return (
      <ol className="el-marked el-steps">{el.items.map((i, k) => <li key={k} data-state={i.state}><Mark state={i.state} /><span><b>{i.title}</b>{i.detail && <small><Words text={i.detail} /></small>}</span></li>)}</ol>
    );
    case 'checklist': return (
      <ul className="el-marked el-checks">{el.items.map((i, k) => <li key={k} data-state={i.done ? 'done' : 'next'}><Mark state={i.done ? 'done' : 'next'} /><span><Words text={i.text} /></span></li>)}</ul>
    );
    case 'pros': return (
      <ul className="el-marked el-pros">{el.items.map((i, k) => <li key={k} data-pro={i.pro}><i aria-hidden="true">{i.pro ? '+' : '−'}</i><span><span className="sr">{i.pro ? 'For: ' : 'Against: '}</span><Words text={i.text} /></span></li>)}</ul>
    );
    case 'facts': return <dl className="el-facts">{el.items.map((i, k) => <div key={k}><dt>{i.key}</dt><dd><Words text={i.value} /></dd></div>)}</dl>;
    case 'compare': return <Compare el={el} />;
    case 'choices': return <Choices el={el} onSay={onSay} />;
    case 'diff': return (
      <pre className="el-diff"><code>{el.lines.map((l, k) => <span key={k} data-sign={l.sign}>{l.sign}{l.text}{'\n'}</span>)}</code></pre>
    );
    case 'timeline': return (
      <ol className="el-rows el-timeline">{el.items.map((i, k) => <li key={k}><b>{i.when}</b><span><Words text={i.what} />{i.detail && <small><Words text={i.detail} /></small>}</span></li>)}</ol>
    );
    case 'sources': return (
      <ul className="el-sources">{el.items.map((i, k) => (
        <li key={k}>
          {i.href ? <a href={i.href} target="_blank" rel="noopener noreferrer">{i.title}{!saysHost(i.title, i.href) && <Host href={i.href} />}</a> : i.title}
          {i.sure && <small>{i.sure}</small>}
        </li>
      ))}</ul>
    );
    case 'money': return (
      <table className="el-money">
        <tbody>{el.rows.map((r, k) => <tr key={k}><th scope="row">{r.what}{r.note && <small><Words text={r.note} /></small>}</th><td>{r.amount}</td></tr>)}</tbody>
        {el.total !== null && <tfoot><tr><th scope="row">Total</th><td>{el.total}</td></tr></tfoot>}
      </table>
    );
    case 'workers': return <Workers el={el} />;
  }
}

/** `onSay`: sends words to Lysica as the owner. Without it nothing here is a button. */
export function ElementView({ el, onSay }: { el: El; onSay?: (text: string) => void }) {
  return <div className="el" data-el={el.kind} data-testid="el">{inside(el, onSay)}</div>;
}

// An objective, opened (H-13): what it is for, what is next, what it waits for, who works on it, its parts, and all that
// happened, the newest first. It only reads: the owner changes one by telling Lysica. Every word in it is plain text, and
// nothing written in it becomes a link or a button; what somebody else wrote stands apart, under a line that says so.
import { useState, type ReactNode } from 'react';
import type { WorkstreamEntry } from '@fleet/protocol';
import { named, sessionName, useCommander } from '../data/index.ts';
import { domainShown, DomainTag, Icon, PageLink, sessionPath, taskPath, taskStatusText, useActiveTasks, useFleet, useTick, whenText, workstreamPath, type IconName } from '../kit/index.ts';
import { tasksOn } from './objectives.ts';
import { useWorkstream, useWorkstreams, type Told } from './useWorkstreams.ts';
import { entryWords, gistOf, todoText, waitsText, whoText } from './words.ts';

/** The latest lines of a timeline, and all there can be: the hub keeps a thousand and the ends of its tasks (hub workstreams/rules.ts). */
const LATEST = 50, ALL = 1000;

export function ObjectivePanel({ id }: { id: number }) {
  const [all, setAll] = useState(false);
  const it = useWorkstream(id, all ? ALL : LATEST);
  useTick(30_000);
  useCommander(); // Fleet's own words here say her name
  if (it === null) return <div className="card empty" data-testid="objective-loading"><b>Loading…</b></div>;
  if (it === 'missing') return <div className="card empty" data-testid="objective-missing"><b>There is no objective {id}</b><p className="muted">Fleet never deletes one: look at the number in the address.</p></div>;
  return <Opened it={it} onAll={all ? undefined : () => setAll(true)} />;
}

const Said = ({ by, at }: { by: string; at: string }) => <p className="muted small" title={new Date(at).toLocaleString()}>{by}, {whenText(at)}</p>;

function Part({ icon, title, testId, children }: { icon: IconName; title: string; testId: string; children: ReactNode }) {
  return <section data-testid={testId}><h3><Icon name={icon} size={14} /> {title}</h3>{children}</section>;
}

function Opened({ it: { workstream: w, entries, total }, onAll }: { it: Told; onAll?: () => void }) {
  const { sessions, domains } = useFleet(), open = useWorkstreams();
  const working = tasksOn(w, open, useActiveTasks());
  const nameOf = (id: number) => open.find((x) => x.id === id)?.objective ?? `Objective ${id}`;
  const parts = open.filter((x) => x.parent === w.id).sort((a, b) => a.id - b.id);
  // All were asked for and are not there yet: what is there says nothing of what the hub no longer has.
  const asking = !onAll && total > entries.length && entries.length <= LATEST;
  const newest = [...entries].reverse(), domain = domainShown(w, domains);
  return (
    <article className="objective" data-testid="objective-panel" data-workstream={w.id}>
      <header>
        <h2 className="name" data-testid="objective-name">{w.objective}</h2>
        <p><span className="muted">Finished when:</span> <span data-testid="objective-done">{w.done}</span></p>
        {(w.todo || domain || w.parent !== undefined) && (
          <p className="objective-of muted">
            {w.todo && <span data-testid="objective-todo">{todoText(w.todo)}</span>}
            <DomainTag d={domain} className="objective-domain" />
            {w.parent !== undefined && <span>Part of <PageLink to={workstreamPath(w.parent)} data-testid="objective-parent">{nameOf(w.parent)}</PageLink></span>}
          </p>
        )}
      </header>
      {w.closed ? (
        <Part icon="check" title={`Closed. ${w.closed.by === 'owner' ? 'What you learned' : 'What was learned'}`} testId="objective-lesson"><p>{w.closed.lesson}</p><Said by={whoText(w.closed.by)} at={w.closed.at} /></Part>
      ) : (w.next || !w.todo) && ( // a to-do is one step itself
        <Part icon="forward" title="Next step" testId="objective-next">
          {w.next ? <><p>{w.next.step}</p><Said by={whoText(w.next.by)} at={w.next.at} /></> : <p className="muted">{named('No next step. Ask Lysica for one.')}</p>}
        </Part>
      )}
      {w.waits && (
        <Part icon="clock" title="What it waits for" testId="objective-waits">
          <p>{waitsText(w.waits)}</p>
          {w.waits.on && <p className="muted small">{named(`Lysica is told of all that comes from ${w.waits.on.replace(/^source:/, '')} until then.`)}</p>}
          <Said by={whoText(w.waits.by)} at={w.waits.at} />
        </Part>
      )}
      {working.length > 0 && (
        <Part icon="terminal" title="At work" testId="objective-work">
          <ul className="objective-list">{working.map((t) => {
            const s = sessions.find((x) => x.id === t.sessionId && x.state !== 'exited');
            return <li key={t.id}><PageLink to={s ? sessionPath(s.id) : taskPath(t.id)}>{s ? sessionName(s) : t.objective}</PageLink><span className="muted small">{s ? `${t.objective}, ` : ''}{taskStatusText(t.status)}</span></li>;
          })}</ul>
        </Part>
      )}
      {parts.length > 0 && (
        <Part icon="target" title="Its parts" testId="objective-parts">
          <ul className="objective-list">{parts.map((p) => <li key={p.id}><PageLink to={workstreamPath(p.id)}>{p.objective}</PageLink><span className="muted small">{[p.todo && todoText(p.todo), (p.next || p.waits || !p.todo) && gistOf(p)].filter(Boolean).join('. ')}</span></li>)}</ul>
        </Part>
      )}
      <Part icon="activity" title="What happened" testId="objective-timeline">
        {newest.length > 0 ? <ol className="objective-line">{newest.map((e, i) => <Entry key={total - i} e={e} />)}</ol> : <p className="muted">Nothing yet.</p>}
        {total > entries.length && (onAll || asking) && <button className="btn btn-small" type="button" onClick={onAll} disabled={asking} data-testid="objective-all">{asking ? 'Loading…' : `Show all ${total}`}</button>}
        {!onAll && !asking && total > entries.length && <p className="muted small">The oldest {total - entries.length} are not shown.</p>}
      </Part>
    </article>
  );
}

function Entry({ e }: { e: WorkstreamEntry }) {
  const { what, who, text, outside } = entryWords(e);
  return (
    <li data-testid="objective-entry" data-kind={e.kind} data-outside={outside || undefined}>
      <p className="objective-what"><b>{what}</b><span className="muted small">{who}</span><time className="muted small" dateTime={e.at} title={new Date(e.at).toLocaleString()}>{whenText(e.at)}</time></p>
      {outside ? <figure><figcaption className="muted small">Somebody else's words</figcaption><blockquote>{text}</blockquote></figure> : text && <p>{text}</p>}
    </li>
  );
}

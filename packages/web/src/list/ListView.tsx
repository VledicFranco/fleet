// Everything on the canvas, as rows (UX.md rule 13): the live sessions with a preview of their terminals (SessionRow.tsx), the logins left
// open, the tasks, the cards of the owner's life, the finished sessions and the last events. The same states, in words.
import { useMemo } from 'react';
import type { FleetEvent } from '@fleet/protocol';
import { sessionName } from '../data/index.ts';
import { askedBy, cardKey, cardPath, cardTone, connectionPath, domainShown, EventList, Glyph, Icon, isLoginOpen, navigate, sessionPath, sessionTone, silent, ToneIcon, urgencyOf, useFleet, useTask, useTasksToSee, useTick, TONE_WORDS } from '../kit/index.ts';
import { isLysica } from '../lysica/index.ts';
import { SessionRow } from './SessionRow.tsx';
import { TasksPanel } from './Tasks.tsx';

/** Among those as urgent as each other. */
const ORDER = { 'awaiting-permission': 0, limited: 1, gate: 2, busy: 3, spawning: 4, idle: 5, exited: 9 } as const;
/** Too fine-grained to read here, or said of another session already, as what she did under a rule is of the worker (they stay in each session's timeline and the audit log). */
const QUIET_EVENTS = new Set(['session.state', 'session.started', 'session.trust.auto', 'session.submit.retry', 'audit.keys', 'audit.account.probe', 'event.kept', 'rule.used']);

const quiet = (e: FleetEvent): boolean => QUIET_EVENTS.has(e.kind) || e.kind.startsWith('hook.') || (e.kind === 'session.initial-prompt' && e.data.accepted !== false);

/** `task`: the one whose card on the canvas was opened: its row is there, seen by now or not, and in sight. */
export function ListView({ task }: { task?: number }) {
  const fleet = useFleet();
  useTick();
  const { tasks: toSee } = useTasksToSee(), opened = useTask(task);
  const tasks = opened && !toSee.some((t) => t.id === opened.id) ? [opened, ...toSee] : toSee;
  const { live, finished, online, waiting, asked } = useMemo(() => {
    const work = fleet.sessions.filter((s) => (s.role === 'worker' || s.role === 'supervisor') && !isLysica(s));
    const online = new Set(fleet.nodes.filter((n) => n.online).map((n) => n.id)), asked = askedBy(fleet.cards);
    const waiting = (id: string) => fleet.suggestions.filter((x) => x.sessionId === id).length;
    // What a row says it is decides its place too: one that asks by a card is idle on its own screen, and comes first.
    const urgency = new Map(work.map((s) => [s.id, urgencyOf(sessionTone(s, waiting(s.id), online.has(s.nodeId), asked.get(s.id) ?? null))]));
    return {
      online, waiting, asked,
      live: work.filter((s) => s.state !== 'exited').sort((a, b) => urgency.get(a.id)! - urgency.get(b.id)! || ORDER[a.state] - ORDER[b.state] || b.updatedAt.localeCompare(a.updatedAt)),
      finished: work.filter((s) => s.state === 'exited').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    };
  }, [fleet.sessions, fleet.nodes, fleet.cards, fleet.suggestions]);
  const nodeName = new Map(fleet.nodes.map((n) => [n.id, n.name])), account = new Map(fleet.accounts.map((a) => [a.id, a.name]));
  const sessName = new Map(fleet.sessions.map((s) => [s.id, sessionName(s)])), hers = new Set(fleet.sessions.filter(isLysica).map((s) => s.id));
  const node = (id: string) => (fleet.nodes.length > 1 ? nodeName.get(id) ?? id : null);
  const logins = fleet.sessions.filter(isLoginOpen);
  const life = fleet.plugins.flatMap((p) => [
    ...p.cards.map((c) => ({ key: cardKey(p.id, c), tone: cardTone(p, c), icon: c.icon ?? p.info?.icon, title: c.title, says: c.headline ?? '', to: cardPath(p.id, c.instance, c.id) })),
    ...silent(p).map(({ instance: i, trouble: t }) => ({ key: i.id, tone: t.tone, icon: p.info?.icon, title: i.title, says: t.says, to: connectionPath(i.id) })),
  ]);
  return (
    <div className="list-view" data-testid="list-view">
      <section>
        <h2><Icon name="terminal" /> Sessions <span className="count">{live.length}</span></h2>
        {live.map((s) => <SessionRow key={s.id} s={s} online={online.has(s.nodeId)} node={node(s.nodeId)} account={account.get(s.accountId) ?? s.accountId} domain={domainShown(s, fleet.domains)} suggestions={waiting(s.id)} asks={asked.get(s.id) ?? null} />)}
        {!live.length && <p className="muted">None running.</p>}
        {logins.map((s) => <button key={s.id} className="btn btn-small btn-wrap" onClick={() => navigate(sessionPath(s.id))} data-testid="continue-login"><Icon name="login" size={14} /> <span className="name">Continue login: {account.get(s.accountId) ?? s.name}</span></button>)}
      </section>
      <TasksPanel tasks={tasks} online={online} opened={task} />
      {life.length > 0 && (
        <section data-testid="list-life">
          <h2><Icon name="heart" /> Life and board <span className="count">{life.length}</span></h2>
          {life.map((l) => (
            <button key={l.key} className="list-row" onClick={() => navigate(l.to)}>
              <ToneIcon tone={l.tone} label={TONE_WORDS[l.tone]} /><Glyph icon={l.icon} size={16} /><b className="ellipsis">{l.title}</b><span className="muted ellipsis grow">{l.says}</span>
            </button>
          ))}
        </section>
      )}
      {finished.length > 0 && (
        <details className="finished">
          <summary>Finished <span className="count">{finished.length}</span></summary>
          {finished.map((s) => <SessionRow key={s.id} s={s} online={online.has(s.nodeId)} node={node(s.nodeId)} account={account.get(s.accountId) ?? s.accountId} domain={domainShown(s, fleet.domains)} suggestions={0} />)}
        </details>
      )}
      <section>
        <h2><Icon name="activity" /> Activity</h2>
        <EventList events={fleet.events.filter((e) => !quiet(e)).slice(-12).reverse()} sessionName={(id) => sessName.get(id)} isHers={(id) => hers.has(id)} />
      </section>
    </div>
  );
}

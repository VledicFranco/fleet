// The fleet at a glance, in the order of the owner's attention (docs/vision.md): what waits for them, as decision
// cards; Lysica, the one they talk to; then what the fleet is doing, as a live map (or a list of cards with terminal
// previews: the default on a phone); then the supporting cast (tasks, accounts, computers and releases, activity).
import { useMemo, useState } from 'react';
import type { AccountInfo, NodeInfo } from '@fleet/protocol';
import { errorText, post, ui, useLocal } from '../data/index.ts';
import { EventList, Icon, Kbd, navigate, useActiveTasks, useFleet, useTick, burst } from '../kit/index.ts';
import { AccountsPanel, suggestAccountName } from '../accounts/index.ts';
import { Decisions, decisions } from '../decisions/index.ts';
import { LysicaCard, LysicaFace, isLysica } from '../lysica/index.ts';
import { FleetMap } from '../map/index.ts';
import { MeasureLine } from '../measure/index.ts';
import { ComputersPanel } from './Computers.tsx';
import { SessionCard } from './SessionCard.tsx';
import { TasksPanel } from './Tasks.tsx';

type View = 'map' | 'list';
const ORDER = { 'awaiting-permission': 0, limited: 1, gate: 2, busy: 3, spawning: 4, idle: 5, exited: 9 } as const;

/** Too fine-grained for the fleet page (they stay in each session's timeline and the audit log). */
const QUIET_EVENTS = new Set(['session.state', 'session.started', 'session.trust.auto', 'session.submit.retry', 'session.initial-prompt', 'audit.keys', 'audit.account.probe']);

/** A map needs room and a pointer: a phone starts on the list (a pannable canvas there traps the page's scroll). */
const roomForMap = (): boolean => typeof matchMedia === 'function' && matchMedia('(min-width: 900px) and (pointer: fine)').matches;

export function Dashboard() {
  const fleet = useFleet();
  useTick();
  const tasks = useActiveTasks();
  const [chosen, setChosen] = useLocal<View | null>('fleetView', null);
  const [wide] = useState(roomForMap);
  const view: View = chosen ?? (wide ? 'map' : 'list');
  const nodeName = useMemo(() => new Map(fleet.nodes.map((n) => [n.id, n.name])), [fleet.nodes]);
  const accName = useMemo(() => new Map(fleet.accounts.map((a) => [a.id, a.name])), [fleet.accounts]);
  const sessName = useMemo(() => new Map(fleet.sessions.map((s) => [s.id, s.name])), [fleet.sessions]);
  const sugCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of fleet.suggestions) m.set(x.sessionId, (m.get(x.sessionId) ?? 0) + 1);
    return m;
  }, [fleet.suggestions]);

  // Lysica has her own card and the centre of the map; the rest is the work (an old supervisor someone started by
  // hand still shows as a session).
  const { her, live, finished } = useMemo(() => {
    const work = fleet.sessions.filter((s) => (s.role === 'worker' || s.role === 'supervisor') && !isLysica(s));
    return {
      her: fleet.sessions.filter((s) => isLysica(s) && s.state !== 'exited'),
      live: work.filter((s) => s.state !== 'exited').sort((a, b) => ORDER[a.state] - ORDER[b.state] || b.updatedAt.localeCompare(a.updatedAt)),
      finished: work.filter((s) => s.state === 'exited').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    };
  }, [fleet.sessions]);
  const setup = fleet.sessions.filter((s) => s.role === 'login' && s.state !== 'exited');
  // Her folder question is answered on her own card («Let her in»), so it is not asked a second time as a card.
  const waiting = useMemo(() => decisions([...her.filter((s) => !(s.state === 'gate' && s.gate === 'trust')), ...live], sugCount, tasks, fleet.nodes), [her, live, sugCount, tasks, fleet.nodes]);
  const running = tasks.filter((t) => t.status !== 'suspended');
  const readyAccounts = fleet.accounts.filter((a) => a.status === 'ready').length;
  const centre = useMemo(() => <LysicaFace />, []);

  if (!fleet.loaded) {
    return <div className="dashboard"><div className="skeleton-grid">{[0, 1, 2, 3].map((i) => <div key={i} className="card skeleton" style={{ ['--i' as string]: i }} />)}</div></div>;
  }
  const node = (id: string) => (fleet.nodes.length > 1 ? nodeName.get(id) ?? id : null);

  return (
    <div className="dashboard">
      {fleet.nodes.length === 0 && <NoComputers />}
      {fleet.nodes.length > 0 && fleet.accounts.length === 0 && <Onboarding nodes={fleet.nodes} />}
      <Decisions items={waiting} />

      <div className="layout">
        <section className="main-col">
          {fleet.nodes.length > 0 && <LysicaCard face={view === 'list' || live.length === 0} />}
          <div className="section-head">
            <h2><Icon name="terminal" /> Sessions <span className="count">{live.length}</span></h2>
            {live.length > 0 && (
              <span className="view-switch" role="group" aria-label="How to show the sessions">
                {(['map', 'list'] as const).map((v) => (
                  <button key={v} aria-pressed={view === v} onClick={() => setChosen(v)} data-testid={`view-${v}`}>{v === 'map' ? 'Map' : 'List'}</button>
                ))}
              </span>
            )}
          </div>
          <MeasureLine />
          {live.length === 0 && (
            <div className="card empty" data-testid="sessions-empty">
              <b>No sessions running</b>
              <p className="muted">{readyAccounts ? 'Ask Lysica for what you need, or start a session yourself in any of your repos.' : 'Connect a Claude account first, then ask Lysica or start a session.'}</p>
              {readyAccounts > 0 && <button className="btn btn-primary btn-glow" onClick={() => ui.open({ kind: 'new-session' })} data-testid="empty-new-session"><Icon name="plus" /> New session <Kbd>N</Kbd></button>}
            </div>
          )}
          {live.length > 0 && view === 'map' && <FleetMap nodes={fleet.nodes} sessions={live} accounts={fleet.accounts} suggestions={sugCount} centre={centre} />}
          {view === 'list' && (
            <div className="grid sessions">
              {live.map((s, i) => <SessionCard key={s.id} s={s} index={i} node={node(s.nodeId)} account={accName.get(s.accountId) ?? s.accountId} suggestions={sugCount.get(s.id) ?? 0} />)}
            </div>
          )}
          {setup.length > 0 && (
            <div className="setup-strip">
              {setup.map((s) => (
                <button key={s.id} className="btn btn-small" onClick={() => navigate(`/session/${encodeURIComponent(s.id)}`)}><Icon name="login" size={14} /> Continue login: {accName.get(s.accountId) ?? s.name}</button>
              ))}
            </div>
          )}
          {finished.length > 0 && (
            <details className="finished">
              <summary>Finished <span className="count">{finished.length}</span></summary>
              <div className="grid sessions">
                {finished.map((s, i) => <SessionCard key={s.id} s={s} index={i} node={node(s.nodeId)} account={accName.get(s.accountId) ?? s.accountId} suggestions={0} />)}
              </div>
            </details>
          )}
        </section>

        <aside className="rail">
          <TasksPanel tasks={running} />
          <AccountsPanel nodes={fleet.nodes} accounts={fleet.accounts} sessions={fleet.sessions} />
          <ComputersPanel nodes={fleet.nodes} hub={fleet.hub ?? null} />
          <section className="card panel">
            <div className="section-head"><h2><Icon name="activity" /> Activity</h2><a className="small" href="#/audit">Audit log</a></div>
            <EventList events={fleet.events.filter((e) => !QUIET_EVENTS.has(e.kind) && !e.kind.startsWith('hook.')).slice(-6).reverse()} sessionName={(id) => sessName.get(id)} />
          </section>
        </aside>
      </div>
    </div>
  );
}

function NoComputers() {
  return (
    <section className="card onboarding" data-testid="no-computers">
      <span className="onboarding-step">Step 1</span>
      <h2>Connect a computer</h2>
      <p className="muted">Run the Fleet node on each computer that should run Claude Code. It dials out to this hub; nothing is opened to the network.</p>
      <pre className="snippet">FLEET_HUB_URL=ws://{location.host} FLEET_NODE_TOKEN=… npm run node</pre>
    </section>
  );
}

function Onboarding({ nodes }: { nodes: NodeInfo[] }) {
  const [busy, setBusy] = useState(false);
  const node = nodes.find((n) => n.online && !n.claudeBlocked) ?? nodes.find((n) => n.online) ?? nodes[0];
  const adopt = async () => {
    setBusy(true);
    try {
      const a = await post<AccountInfo>('/api/accounts', { nodeId: node.id, name: suggestAccountName([], node.id), adoptConfigDir: '~/.claude' });
      if (a.status === 'ready') { burst(); ui.toast('ok', `${a.name} is ready`, a.email ?? 'You can start a session now.'); }
      else ui.toast('warn', 'That computer is not logged in to Claude Code yet', 'Use “Log in” on the account card.');
    } catch (e) { ui.toast('err', 'Could not add the account', errorText(e)); } finally { setBusy(false); }
  };
  return (
    <section className="card onboarding" data-testid="onboarding">
      <span className="onboarding-step">One step to go</span>
      <h2>Connect your first Claude account</h2>
      <p className="muted">Sessions run on your own Claude subscription. <b>{node.name}</b> is online{node.claudeVersion ? <> with Claude Code {node.claudeVersion}</> : null}.</p>
      <div className="row gap wrap">
        <button className="btn btn-primary btn-glow btn-big" disabled={busy || !node.online} onClick={() => void adopt()} data-testid="onboard-adopt">
          <Icon name="bolt" /> {busy ? 'Connecting…' : `Use the Claude login on ${node.name}`}
        </button>
        <button className="btn btn-big" onClick={() => ui.open({ kind: 'add-account', nodeId: node.id })} data-testid="onboard-login"><Icon name="login" /> Log in a different subscription</button>
      </div>
      <p className="fineprint"><Icon name="shield" size={13} /><span>Fleet never reads or stores your Claude credentials.</span></p>
    </section>
  );
}

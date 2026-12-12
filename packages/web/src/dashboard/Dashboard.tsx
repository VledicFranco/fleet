// The fleet at a glance. Order follows attention: what needs you, then live sessions, then the
// supporting cast (accounts, computers, supervisor, activity).
import { useEffect, useMemo, useState } from 'react';
import type { AccountInfo, HubInfo, NodeInfo, SessionInfo } from '@fleet/protocol';
import { del, errorText, post, ui } from '../data/index.ts';
import { attention, baseName, EventList, Icon, Kbd, Meter, navigate, relTime, shortPath, StateBadge, useFleet, useTick, burst } from '../kit/index.ts';
import { MODELS } from '../new-session/index.ts';
import { suggestAccountName } from '../accounts/index.ts';

const ACCOUNT_LABEL: Record<AccountInfo['status'], string> = { unknown: 'checking', 'needs-login': 'needs login', ready: 'ready', depleted: 'depleted' };
const ORDER: Record<SessionInfo['state'], number> = { 'awaiting-permission': 0, limited: 1, gate: 2, busy: 3, spawning: 4, idle: 5, exited: 9 };

/** Too fine-grained for the fleet page (they stay in each session's timeline and the audit log). */
const QUIET_EVENTS = new Set(['session.state', 'session.started', 'session.trust.auto', 'session.submit.retry', 'session.initial-prompt', 'audit.keys', 'audit.account.probe']);

async function act(fn: () => Promise<unknown>, okText?: string): Promise<void> {
  try { await fn(); if (okText) ui.toast('ok', okText); } catch (e) { ui.toast('err', 'That did not work', errorText(e)); }
}

export function Dashboard() {
  const fleet = useFleet();
  useTick();
  const nodeName = useMemo(() => new Map(fleet.nodes.map((n) => [n.id, n.name])), [fleet.nodes]);
  const accName = useMemo(() => new Map(fleet.accounts.map((a) => [a.id, a.name])), [fleet.accounts]);
  const sessName = useMemo(() => new Map(fleet.sessions.map((s) => [s.id, s.name])), [fleet.sessions]);
  const sugCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of fleet.suggestions) m.set(x.sessionId, (m.get(x.sessionId) ?? 0) + 1);
    return m;
  }, [fleet.suggestions]);

  const work = fleet.sessions.filter((s) => s.role === 'worker' || s.role === 'supervisor');
  const live = work.filter((s) => s.state !== 'exited').sort((a, b) => ORDER[a.state] - ORDER[b.state] || b.updatedAt.localeCompare(a.updatedAt));
  const finished = work.filter((s) => s.state === 'exited').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const setup = fleet.sessions.filter((s) => s.role === 'login' && s.state !== 'exited');
  const needs = live.map((s) => ({ s, why: attention(s, sugCount.get(s.id) ?? 0) })).filter((x) => x.why);
  const readyAccounts = fleet.accounts.filter((a) => a.status === 'ready').length;
  const online = fleet.nodes.filter((n) => n.online).length;
  const working = live.filter((s) => s.state === 'busy').length;

  if (!fleet.loaded) {
    return <div className="dashboard"><div className="skeleton-grid">{[0, 1, 2, 3].map((i) => <div key={i} className="card skeleton" style={{ ['--i' as string]: i }} />)}</div></div>;
  }

  return (
    <div className="dashboard">
      <header className="hero">
        <div>
          <h1>Your fleet</h1>
          <p className="muted">Claude Code on every computer you own, from one page.</p>
        </div>
        <div className="stats">
          <Stat icon="computer" value={`${online}/${fleet.nodes.length}`} label="computers online" tone={online ? 'ok' : 'off'} />
          <Stat icon="user" value={String(readyAccounts)} label={`account${readyAccounts === 1 ? '' : 's'} ready`} tone={readyAccounts ? 'ok' : 'warn'} />
          <Stat icon="activity" value={String(working)} label="working now" tone={working ? 'busy' : 'off'} />
          <Stat icon="alert" value={String(needs.length)} label={needs.length === 1 ? 'needs you' : 'need you'} tone={needs.length ? 'warn' : 'off'} />
        </div>
      </header>

      {fleet.nodes.length === 0 && <NoComputers />}
      {fleet.nodes.length > 0 && fleet.accounts.length === 0 && <Onboarding nodes={fleet.nodes} />}

      {needs.length > 0 && (
        <section className="needs" data-testid="needs-you">
          <h2><Icon name="alert" /> Needs you</h2>
          {needs.map(({ s, why }, i) => <NeedsRow key={s.id} s={s} why={why!} index={i} />)}
        </section>
      )}

      <div className="layout">
        <section className="main-col">
          <div className="section-head">
            <h2><Icon name="terminal" /> Sessions <span className="count">{live.length}</span></h2>
            {live.length > 0 && <button className="btn btn-small" onClick={() => ui.open({ kind: 'new-session' })}><Icon name="plus" size={14} /> New</button>}
          </div>
          {live.length === 0 && (
            <div className="card empty" data-testid="sessions-empty">
              <span className="empty-art"><Icon name="terminal" size={30} /></span>
              <b>No sessions running</b>
              <p className="muted">{readyAccounts ? 'Pick a repo and put Claude to work. You can watch it here and step in from any device.' : 'Connect a Claude account first, then start a session in any of your repos.'}</p>
              {readyAccounts > 0 && <button className="btn btn-primary btn-glow" onClick={() => ui.open({ kind: 'new-session' })} data-testid="empty-new-session"><Icon name="plus" /> New session <Kbd>N</Kbd></button>}
            </div>
          )}
          <div className="grid sessions">
            {live.map((s, i) => (
              <SessionCard key={s.id} s={s} index={i} node={nodeName.get(s.nodeId) ?? s.nodeId} account={accName.get(s.accountId) ?? s.accountId} suggestions={sugCount.get(s.id) ?? 0} showNode={fleet.nodes.length > 1} />
            ))}
          </div>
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
                {finished.map((s, i) => (
                  <SessionCard key={s.id} s={s} index={i} node={nodeName.get(s.nodeId) ?? s.nodeId} account={accName.get(s.accountId) ?? s.accountId} suggestions={0} showNode={fleet.nodes.length > 1} />
                ))}
              </div>
            </details>
          )}
        </section>

        <aside className="rail">
          <AccountsPanel nodes={fleet.nodes} accounts={fleet.accounts} sessions={fleet.sessions} />
          <section className="card panel">
            <div className="section-head"><h2><Icon name="computer" /> Computers</h2></div>
            {fleet.hub && <ReleaseBar hub={fleet.hub} />}
            {fleet.nodes.map((n) => <NodeCard key={n.id} node={n} hubRelease={fleet.hub?.release ?? null} sessions={fleet.sessions.filter((s) => s.nodeId === n.id && s.state !== 'exited' && s.role !== 'probe').length} />)}
            {fleet.nodes.length === 0 && <p className="muted small">None connected.</p>}
          </section>
          <SupervisorPanel nodes={fleet.nodes} sessions={fleet.sessions} canStart={readyAccounts > 0} />
          <section className="card panel">
            <div className="section-head"><h2><Icon name="activity" /> Activity</h2><a className="small" href="#/audit">Audit log</a></div>
            <EventList events={fleet.events.filter((e) => !QUIET_EVENTS.has(e.kind) && !e.kind.startsWith('hook.')).slice(-9).reverse()} sessionName={(id) => sessName.get(id)} />
          </section>
        </aside>
      </div>
    </div>
  );
}

function Stat({ icon, value, label, tone }: { icon: 'computer' | 'user' | 'activity' | 'alert'; value: string; label: string; tone: 'ok' | 'warn' | 'busy' | 'off' }) {
  return (
    <div className={`stat stat-${tone}`}>
      <Icon name={icon} size={18} />
      <b>{value}</b>
      <span>{label}</span>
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
  const node = nodes.find((n) => n.online) ?? nodes[0];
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

function NeedsRow({ s, why, index }: { s: SessionInfo; why: NonNullable<ReturnType<typeof attention>>; index: number }) {
  const base = `/api/sessions/${encodeURIComponent(s.id)}`;
  const open = () => navigate(`/session/${encodeURIComponent(s.id)}`);
  return (
    <div className={`card need need-${why.kind}`} style={{ ['--i' as string]: index }} data-testid={`need-${s.name}`}>
      <span className="need-icon"><Icon name={why.kind === 'limited' ? 'gauge' : why.kind === 'trust' ? 'shield' : why.kind === 'suggestion' ? 'bot' : 'alert'} size={18} /></span>
      <button className="need-body" onClick={open}>
        <b>{s.name}</b>
        <span className="muted">{why.text}</span>
      </button>
      <span className="row gap">
        {why.kind === 'permission' && <>
          <button className="btn btn-primary btn-small" onClick={() => void act(() => post(`${base}/answer`, { choice: 1 }))} data-testid="quick-approve"><Icon name="check" size={14} /> Approve</button>
          <button className="btn btn-small" onClick={() => void act(() => post(`${base}/answer`, { choice: 3 }))} data-testid="quick-deny">Deny</button>
        </>}
        {why.kind === 'trust' && <button className="btn btn-primary btn-small" onClick={() => void act(() => post(`${base}/trust`))} data-testid="quick-trust"><Icon name="shield" size={14} /> Trust folder</button>}
        {why.kind === 'limited' && <button className="btn btn-primary btn-small" onClick={() => void act(() => post(`${base}/handoff`, {}), 'Switching account…')} data-testid="quick-handoff"><Icon name="swap" size={14} /> Switch account</button>}
        <button className="btn btn-small" onClick={open}>Open</button>
      </span>
    </div>
  );
}

function SessionCard({ s, node, account, suggestions, index, showNode }: { s: SessionInfo; node: string; account: string; suggestions: number; index: number; showNode: boolean }) {
  const open = () => navigate(`/session/${encodeURIComponent(s.id)}`);
  const why = attention(s, suggestions);
  return (
    <div className={`card session-card role-${s.role} st-${s.state}${why ? ' wants' : ''}`} style={{ ['--i' as string]: index }} data-testid={`session-card-${s.name}`} onClick={open} role="link" tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter') open(); }}>
      <div className="row between">
        <b className="ellipsis session-title">{s.role === 'supervisor' && <Icon name="bot" />}{s.name}</b>
        <span className="row gap">
          {suggestions > 0 && <span className="badge badge-warn" data-testid="suggestion-count">{suggestions}</span>}
          <StateBadge state={s.state} gate={s.gate} />
        </span>
      </div>
      <div className="meta">
        <span title={s.cwd}><Icon name="folder" size={13} />{baseName(s.cwd)}</span>
        <span><Icon name="user" size={13} />{account}</span>
        {showNode && <span><Icon name="computer" size={13} />{node}</span>}
        {s.model && <span>{s.model}</span>}
        <span className="grow" />
        <span className="muted">{relTime(s.updatedAt)}</span>
      </div>
      {s.lastMessage && <div className="last-message" data-testid="last-message">{s.lastMessage}</div>}
      {s.preview && s.state !== 'exited' && <pre className="preview">{s.preview}</pre>}
      {s.state === 'exited' && (
        <div className="row gap">
          <button className="btn btn-small" onClick={(e) => { e.stopPropagation(); void act(() => post(`/api/sessions/${encodeURIComponent(s.id)}/forget`)); }}><Icon name="trash" size={13} /> Remove from list</button>
        </div>
      )}
    </div>
  );
}

const short = (r: string | null | undefined) => (r ? r.slice(0, 8) : 'source');

/**
 * What Fleet runs and a way to release another commit (ADR-006). The keeper builds it, starts it beside the running
 * hub, switches only once it is healthy, then updates each computer when its sessions are between turns.
 */
function ReleaseBar({ hub }: { hub: HubInfo }) {
  // Optimistic: the switch moves under the owner's finger; the hub's broadcast (or an error) settles it.
  const [allow, setAllow] = useState(hub.supervisor);
  useEffect(() => setAllow(hub.supervisor), [hub.supervisor]);
  const r = hub.rollout;
  const moving = r?.state === 'running' ? r.nodes.filter((n) => n.state === 'done').length : null;
  const failed = r?.state === 'failed' ? r.nodes.find((n) => n.state === 'failed') : null;
  const release = () => ui.open({
    kind: 'confirm', title: `Release ${hub.branch}?`, confirmLabel: 'Release',
    body: 'Fleet builds this commit and starts the new hub beside the running one. It switches over only once the new hub is healthy, and goes back if it is not. Then each computer restarts into it once its sessions are between turns; their conversations resume.',
    onConfirm: async () => {
      const out = await post<{ release: string; current: boolean }>('/api/release', { ref: hub.branch });
      ui.toast('ok', out.current ? `Already on ${short(out.release)}: updating the computers` : `Releasing ${short(out.release)}`);
    },
  });
  return (
    <div className="muted small" data-testid="release-bar">
      <div className="row between">
        <span>Fleet runs <b className="mono" data-testid="hub-release">{short(hub.release)}</b>{hub.releasing && <> · releasing…</>}</span>
        {moving !== null && <span data-testid="rollout-progress">updating computers {moving}/{r!.nodes.filter((n) => n.state !== 'skipped').length}</span>}
        {hub.keeper && (
          <button className="btn btn-small" disabled={hub.releasing} onClick={release} data-testid="release-go"
            title={moving === null ? `Build ${hub.branch} and switch to it with a canary` : `Release ${hub.branch} now: computers still moving go to it instead`}>Release {hub.branch}</button>
        )}
      </div>
      {failed && <div className="row gap" data-testid="rollout-failed"><span className="badge badge-warn">stayed back</span> {failed.name}: {failed.detail}</div>}
      {hub.keeper && (
        <label className="switch-row" title="Lets Lysica, and any supervisor you start, release commits that are already on the release branch">
          <input type="checkbox" checked={allow} data-testid="release-supervisor" onChange={async (e) => {
            const want = e.target.checked;
            setAllow(want);
            try { setAllow((await post<HubInfo>('/api/release/supervisor', { allow: want })).supervisor); } catch (err) { setAllow(!want); ui.toast('err', 'That did not work', errorText(err)); }
          }} />
          <span><b>Lysica may release {hub.branch}</b><small className="muted">{allow
            ? `On: she can put what is on ${hub.branch} on every computer, with the same canary.`
            : 'Off: only you release.'}</small></span>
        </label>
      )}
    </div>
  );
}

function NodeCard({ node, sessions, hubRelease }: { node: NodeInfo; sessions: number; hubRelease: string | null }) {
  return (
    <div className="node" data-testid={`node-card-${node.name}`}>
      <i className={`dot ${node.online ? 'dot-ok' : 'dot-off'}`} />
      <div className="grow">
        <div className="row between">
          <b>{node.name}</b>
          <span className={`badge ${node.online ? 'badge-ok' : 'badge-off'}`} data-testid="node-online">{node.online ? 'online' : 'offline'}</span>
        </div>
        <div className="muted small">{node.hostname} · Claude Code {node.claudeVersion ?? '?'}</div>
        {(node.keeper || node.release) && (
          <div className="muted small" data-testid="node-release">release <span className="mono">{short(node.release)}</span>{node.online && hubRelease && node.release !== hubRelease && <> · <span className="badge badge-warn">behind</span></>}</div>
        )}
        <div className="muted small">{sessions} session{sessions === 1 ? '' : 's'} · {node.roots.map(shortPath).join(', ')}{!node.online && <> · seen {relTime(node.lastSeen)}</>}</div>
      </div>
    </div>
  );
}

function AccountsPanel({ nodes, accounts, sessions }: { nodes: NodeInfo[]; accounts: AccountInfo[]; sessions: SessionInfo[] }) {
  const nodeName = new Map(nodes.map((n) => [n.id, n.name]));
  return (
    <section className="card panel" data-testid="accounts-panel">
      <div className="section-head">
        <h2><Icon name="user" /> Accounts <span className="count">{accounts.length}</span></h2>
        <button className="btn btn-primary btn-small" disabled={nodes.length === 0} onClick={() => ui.open({ kind: 'add-account' })} data-testid="add-account"><Icon name="plus" size={14} /> Add account</button>
      </div>
      {accounts.length === 0 && <p className="muted small">No accounts yet. Add the one you already use, or log in another subscription.</p>}
      {accounts.map((a) => (
        <AccountCard key={a.id} a={a} node={nodes.length > 1 ? nodeName.get(a.nodeId) : undefined}
          running={sessions.filter((s) => s.accountId === a.id && s.state !== 'exited' && (s.role === 'worker' || s.role === 'supervisor')).length} />
      ))}
    </section>
  );
}

function AccountCard({ a, node, running }: { a: AccountInfo; node?: string; running: number }) {
  const [busy, setBusy] = useState<string | null>(null);
  const base = `/api/accounts/${encodeURIComponent(a.id)}`;
  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try { await fn(); } catch (e) { ui.toast('err', `${a.name}: that did not work`, errorText(e)); } finally { setBusy(null); }
  };
  const login = () => run('login', async () => {
    const s = await post<SessionInfo>(`${base}/login`);
    navigate(`/session/${encodeURIComponent(s.id)}`);
  });
  const remove = () => ui.open({
    kind: 'confirm', danger: true, title: `Remove ${a.name}?`, confirmLabel: 'Remove account',
    body: a.adopted
      ? `Fleet will stop using this account. Its Claude Code login in ${shortPath(a.configDir)} is left exactly as it is.`
      : 'Fleet will forget this account and delete the separate login it created for it. Your subscription is not affected; you can add it again and log in.',
    onConfirm: async () => { await del(base); ui.toast('ok', `${a.name} removed`); },
  });
  const needsLogin = a.status === 'needs-login' || a.status === 'unknown';
  return (
    <div className={`account acc-${a.status}`} data-testid={`account-row-${a.name}`}>
      <div className="row gap">
        <span className="avatar">{a.name.slice(0, 1).toUpperCase()}</span>
        <div className="grow min0">
          <div className="row between gap">
            <b className="ellipsis">{a.name}</b>
            <span className={`badge acc-badge-${a.status}`} data-testid="account-status" data-status={a.status}><i className="dot" />{ACCOUNT_LABEL[a.status]}</span>
          </div>
          <div className="muted small ellipsis">{[a.email, a.plan, node].filter(Boolean).join(' · ') || (needsLogin ? 'Not logged in yet' : '—')}</div>
        </div>
      </div>
      {!needsLogin && (
        <div className="meters">
          <Meter label="Week" pct={a.usage?.weekPct} testId="account-week" />
          <Meter label="5 hours" pct={a.usage?.sessionPct} testId="account-session" />
        </div>
      )}
      <div className="muted small account-foot">
        {a.status === 'depleted' && a.depletedUntil ? <span>Back {relTime(a.depletedUntil)}</span> : a.usage?.weekResetsText ? <span>Resets {a.usage.weekResetsText}</span> : null}
        {a.usage && <span>checked {relTime(a.usage.observedAt)}</span>}
        {running > 0 && <span>{running} session{running === 1 ? '' : 's'}</span>}
      </div>
      <div className="row gap wrap account-actions">
        {needsLogin && <button className="btn btn-primary btn-small" disabled={!!busy} onClick={() => void login()} data-testid={`account-login-${a.name}`}><Icon name="login" size={14} /> Log in</button>}
        {!needsLogin && (
          <button className="btn btn-small" disabled={!!busy} onClick={() => void run('probe', () => post(`${base}/probe`))} data-testid={`account-probe-${a.name}`} title="Reads Claude Code’s /usage screen. Costs no tokens.">
            <Icon name="gauge" size={14} /> {busy === 'probe' ? 'Checking…' : 'Check usage'}
          </button>
        )}
        <button className="btn btn-small btn-quiet" disabled={!!busy} onClick={() => void run('refresh', () => post(`${base}/refresh`))} data-testid={`account-refresh-${a.name}`} title="Ask Claude Code whether this account is still logged in">
          <Icon name="refresh" size={14} /> {busy === 'refresh' ? 'Checking…' : 'Re-check login'}
        </button>
        <span className="grow" />
        <button className="btn btn-small btn-danger" disabled={!!busy} onClick={remove} data-testid={`account-remove-${a.name}`}><Icon name="trash" size={14} /> Remove</button>
      </div>
    </div>
  );
}

function SupervisorPanel({ nodes, sessions, canStart }: { nodes: NodeInfo[]; sessions: SessionInfo[]; canStart: boolean }) {
  const [nodeId, setNodeId] = useState('');
  const [model, setModel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!nodes.some((n) => n.id === nodeId) && nodes.length) setNodeId((nodes.find((n) => n.online) ?? nodes[0]).id); }, [nodes, nodeId]);
  const running = sessions.find((s) => s.role === 'supervisor' && s.state !== 'exited');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, unknown> = { nodeId };
      if (model) body.model = model;
      const s = await post<SessionInfo>('/api/supervisor', body);
      navigate(`/session/${encodeURIComponent(s.id)}`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="card panel supervisor" data-testid="supervisor-panel">
      <div className="section-head"><h2><Icon name="bot" /> Supervisor</h2>{running && <StateBadge state={running.state} gate={running.gate} />}</div>
      <p className="muted small">A Claude that watches every session for you. It can only act on sessions where you set its access to <b>drive</b>; otherwise its prompts arrive as suggestions.</p>
      {running ? (
        <button className="btn btn-primary" onClick={() => navigate(`/session/${encodeURIComponent(running.id)}`)} data-testid="sup-open"><Icon name="terminal" /> Open supervisor</button>
      ) : (
        <form className="row gap wrap" onSubmit={submit}>
          <select value={nodeId} onChange={(e) => setNodeId(e.target.value)} aria-label="Computer" data-testid="sup-node">
            {nodes.map((n) => <option key={n.id} value={n.id}>{n.name}{n.online ? '' : ' (offline)'}</option>)}
          </select>
          <select value={model} onChange={(e) => setModel(e.target.value)} aria-label="Model" data-testid="sup-model">
            {MODELS.map((m) => <option key={m.value} value={m.value}>{m.value ? m.label : 'Default model'}</option>)}
          </select>
          <button className="btn btn-primary grow" type="submit" disabled={busy || !nodeId || !canStart} data-testid="sup-submit">{busy ? 'Starting…' : 'Start supervisor'}</button>
        </form>
      )}
      {!canStart && !running && <div className="hint">Needs a ready account.</div>}
      {error && <div className="error" data-testid="form-error">{error}</div>}
    </section>
  );
}

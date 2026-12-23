// One session's page: what it asks (Asks.tsx), its live terminal, the composer (Composer.tsx) and key bar, the grant (what Lysica may do)
// and account controls, its browser and granted secrets, and the session's events.
import { useState } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { KEYS, promptRefusal, type KeyName } from '@fleet/protocol/browser';
import { del, errorText, named, post, sessionName, wsManager } from '../data/index.ts';
import { askedBy, baseName, browserLabel, canTake, closePanel, COPY_GOES, domainShown, DomainTag, EventList, forgetSession, Icon, SessionTakes, shortPath, StateBadge, stuckOnUsage, ToneIcon, useFleet, useMedia, type DomainShown } from '../kit/index.ts';
import { isLysica, useLysica } from '../lysica/index.ts';
import { Asks } from './Asks.tsx';
import { Composer } from './Composer.tsx';
import { Remove } from './Ended.tsx';
import { useLoginDone } from './login.ts';
import { TerminalPane } from './Terminal.tsx';
import { timelineOf } from '../kit/index.ts';
import { MODES } from '../new-session/index.ts';
import { useHasBox } from './box.ts';
import { LastAnswer } from './LastAnswer.tsx';

/** The most used first: on a phone the bar scrolls, and what answers a question is in sight without that. */
const KEY_BAR: { key: KeyName | '1' | '2' | '3'; label: string; testId: string }[] = [
  { key: 'esc', label: 'Esc', testId: 'key-esc' },
  { key: 'enter', label: 'Enter', testId: 'key-enter' },
  { key: 'up', label: '↑', testId: 'key-up' },
  { key: 'down', label: '↓', testId: 'key-down' },
  { key: '1', label: '1', testId: 'key-1' },
  { key: '2', label: '2', testId: 'key-2' },
  { key: '3', label: '3', testId: 'key-3' },
  { key: 'tab', label: 'Tab', testId: 'key-tab' },
  { key: 'shift-tab', label: '⇧Tab', testId: 'key-shift-tab' },
  { key: 'left', label: '←', testId: 'key-left' },
  { key: 'right', label: '→', testId: 'key-right' },
  { key: 'ctrl-c', label: 'Ctrl-C', testId: 'key-ctrl-c' },
];

export function SessionView({ id }: { id: string }) {
  const fleet = useFleet();
  const s = fleet.sessions.find((x) => x.id === id);
  useLoginDone(s, fleet.accounts);
  const box = useHasBox(s);
  const [link, setLink] = useState<string | null>(null);
  if (!s) {
    return (
      <div className="card empty">
        <b>{fleet.loaded ? 'This session is gone' : 'Loading…'}</b>
        {fleet.loaded && <p className="muted">It was removed from the list, or its computer has not reconnected yet.</p>}
      </div>
    );
  }
  const node = fleet.nodes.find((n) => n.id === s.nodeId);
  const account = fleet.accounts.find((a) => a.id === s.accountId);
  const others = fleet.accounts.filter((a) => a.nodeId === s.nodeId && a.id !== s.accountId), free = canTake(s, fleet.accounts);
  const suggestions = fleet.suggestions.filter((x) => x.sessionId === s.id);
  const events = timelineOf(fleet.events.filter((e) => e.sessionId === s.id)).slice(-60).reverse();
  const online = node?.online ?? false;
  const live = s.state !== 'exited';
  // Words sent now would answer what it asks.
  const asks = promptRefusal(s);
  return (
    <div>
      <Header s={s} online={online} suggestions={suggestions.length} cardAsks={askedBy(fleet.cards).get(s.id) ?? null} nodeName={node?.name ?? s.nodeId} accountName={account?.name ?? s.accountId} domain={domainShown(s, fleet.domains)} others={others.map((a) => ({ id: a.id, label: `${a.name} (${a.status})`, free: free.includes(a), spent: a.status === 'depleted' }))} />

      {!online && live && (
        <div className="banner" data-testid="session-offline">
          <div><ToneIcon tone="unknown" label="" /> <span className="grow min0"><b>{node?.name ?? 'Its computer'} is offline.</b> This is how it was.</span></div>
        </div>
      )}
      <Asks s={s} online={online} node={node?.name ?? 'this computer'} account={account?.name ?? s.accountId} stuck={stuckOnUsage(s, fleet.accounts)} suggestions={suggestions} asks={asks} link={link} />

      <div className="session-main">
        <div className="session-term">
          <TerminalPane sessionId={s.id} cols={s.cols} rows={s.rows} title={`${baseName(s.cwd)} — ${sessionName(s)}`} ended={!live} onLogin={s.role === 'login' ? setLink : undefined} />
          {(live || box) && (
            <div className="session-foot">
              {live && <KeyBar sessionId={s.id} />}
              {box && <Composer key={s.id} s={s} asks={asks} />}
            </div>
          )}
        </div>
        <aside className="session-side">
          <LastAnswer key={s.id} s={s} />
          <div className="card">
            <h3>Timeline</h3>
            <EventList events={events} testId="session-events" />
          </div>
        </aside>
      </div>
    </div>
  );
}

/** Her Stop: while the hub keeps her awake (ADR-008) it restarts her, conversation kept; otherwise a plain stop. */
function StopLysica({ busy, stop }: { busy: boolean; stop: () => void }) {
  const { status } = useLysica();
  // While the keeper keeps her (on, not asleep), stopping her always brings her back: at once, or after its back-off if
  // she has been failing. The off switch is Sleep, on her page.
  const kept = status !== null && status.keeper.enabled && !status.asleep;
  const later = !!status?.keeper.nextTryAt;
  return kept
    ? <button className="btn btn-small" disabled={busy} onClick={stop} title={named(`Fleet keeps Lysica awake: she starts again ${later ? 'after a short wait (she has been failing)' : 'at once'}, with her conversation. To stop her, use Sleep on her page.`)} data-testid="kill-session"><Icon name="refresh" size={13} /> Restart</button>
    : <button className="btn btn-small btn-danger" disabled={busy} onClick={stop} data-testid="kill-session"><Icon name="stop" size={13} /> Stop</button>;
}

/** A secret the session may read, by its name. */
const secret = (n: string) => <span key={n} className="chip mono name" data-testid="session-secret">{n}</span>;

function Header({ s, online, suggestions, cardAsks, nodeName, accountName, domain, others }: { s: SessionInfo; online: boolean; suggestions: number; /** What it asks by a decision card (H-9). */ cardAsks: string | null; nodeName: string; accountName: string; domain: DomainShown | null; others: { id: string; label: string; /** It can take the session on now. */ free: boolean; spent: boolean }[] }) {
  const [handoffTo, setHandoffTo] = useState(''), free = others.some((a) => a.free);
  const { accounts } = useFleet();
  /** The account it ran on before this one. */
  const from = s.previousAccounts?.at(-1);
  const movedFrom = from === undefined ? null : accounts.find((a) => a.id === from)?.name ?? 'another account';
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const base = `/api/sessions/${encodeURIComponent(s.id)}`;
  const go = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try { await fn(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const worker = s.role === 'worker', live = s.state !== 'exited';
  // On a phone what is seldom changed stays behind one button: the answer and the prompt box come first. Of a session that
  // ended nothing is changed any more: what is left to do with it stands there.
  const small = useMedia('(max-width: 700px)');
  const fold = (controls: JSX.Element) => (small && live
    ? <details className="session-set"><summary className="btn btn-small" data-testid="session-settings"><Icon name="sliders" size={15} /> Settings</summary>{controls}</details>
    : controls);
  return (
    <div className="card session-header">
      <div className="row between wrap gap">
        <div className="min0">
          {/* Its name is the panel's (app/App.tsx), in sight wherever this page is scrolled. */}
          <div className="meta">
            <StateBadge s={s} suggestions={suggestions} online={online} asks={cardAsks} />
            <span title={s.cwd}><Icon name="folder" size={13} /><code>{shortPath(s.cwd)}</code></span>
            {s.worktree && <span title={`A git worktree of its own, on ${nodeName}, from commit ${s.worktree.base.slice(0, 8)} of ${s.worktree.repo}. Removing the session removes it ${COPY_GOES}`} data-testid="session-branch"><Icon name="git" size={13} /><code>{s.worktree.branch}</code></span>}
            <span><Icon name="user" size={13} /><b className="name" data-testid="session-account">{accountName}</b></span>
            <DomainTag d={domain} className="name" bold />
            <span><Icon name="computer" size={13} />{nodeName}</span>
            {s.model && <span>{s.model}</span>}
            {s.state !== 'exited' && <SessionTakes id={s.id} />}
            {s.permissionMode && s.permissionMode !== 'default' && <span data-testid="session-mode">{MODES.find((m) => m.value === s.permissionMode)?.label ?? s.permissionMode}</span>}
            {movedFrom !== null && <span data-testid="session-moved">moved from <b className="name">{movedFrom}</b></span>}
            {browserLabel(s.browser) !== null && (
              <span title={s.browser?.profile ? `A browser with the profile ${s.browser.profile}: it keeps its logins on ${nodeName}` : 'A browser that keeps nothing when the session ends'} data-testid="session-browser" data-profile={s.browser?.profile ?? ''}>
                <Icon name="globe" size={13} /><span className="chip name">{s.browser?.profile ? `browser: ${s.browser.profile}` : 'isolated browser'}</span>
              </span>
            )}
            {s.secrets?.length ? (
              <span className="chips" title="Vault secrets this session may read" data-testid="session-secrets">
                <span className="lead"><Icon name="key" size={13} />{secret(s.secrets[0])}</span>{s.secrets.slice(1).map(secret)}
              </span>
            ) : null}
          </div>
        </div>
        {fold(<div className="controls">
          {worker && live && (
            <label className="control">
              <span><Icon name="bot" size={13} /> {named('Lysica may')}</span>
              <select value={s.grant} disabled={busy} onChange={(e) => void go(() => post(`${base}/grant`, { grant: e.target.value }))} data-testid="grant-select">
                <option value="observe">read and suggest</option>
                <option value="drive">type and answer too</option>
              </select>
            </label>
          )}
          {worker && live && (
            <label className="control" title="It moves to another of your accounts and goes on with the same conversation">
              <span><Icon name="swap" size={13} /> Keep going when the account runs out</span>
              <input type="checkbox" className="switch" checked={s.autoRotate} disabled={busy} onChange={(e) => void go(() => post(`${base}/auto-rotate`, { autoRotate: e.target.checked }))} data-testid="autorotate-toggle" />
            </label>
          )}
          {worker && live && (
            <span className="control">
              <span><Icon name="user" size={13} /> Move to</span>
              <select value={handoffTo} onChange={(e) => setHandoffTo(e.target.value)} disabled={others.length === 0} data-testid="handoff-account">
                <option value="">{free ? 'Most headroom' : !others.length ? 'No other account' : others.every((a) => a.spent) ? 'None has usage left' : 'None is ready now'}</option>
                {others.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
              </select>
              <button className="btn btn-small" disabled={busy || (handoffTo === '' && !free)}
                onClick={() => void go(() => post(`${base}/handoff`, handoffTo ? { accountId: handoffTo } : {}))} data-testid="handoff-submit">Move</button>
            </span>
          )}
          {s.state !== 'exited' && (isLysica(s)
            ? <StopLysica busy={busy} stop={() => void go(() => del(base))} />
            : <button className="btn btn-small btn-danger" disabled={busy} onClick={() => void go(() => del(base))} data-testid="kill-session"><Icon name="stop" size={13} /> Stop</button>)}
          {s.state === 'exited' && (
            <Remove s={s} busy={busy} onRemove={() => void go(async () => { await forgetSession(s.id); closePanel(); })} />
          )}
        </div>)}
      </div>
      {error && <div className="error" data-testid="ctl-error">{error}</div>}
    </div>
  );
}

function KeyBar({ sessionId }: { sessionId: string }) {
  const send = (key: string) => {
    const data = key in KEYS ? KEYS[key as KeyName] : key;
    wsManager.send({ t: 'input', sessionId, data });
  };
  return (
    <div className="keybar" aria-label="Send a key to the session">
      {KEY_BAR.map((k) => (
        <button key={k.testId} className="btn btn-key" onClick={() => send(k.key)} data-testid={k.testId}>{k.label}</button>
      ))}
    </div>
  );
}

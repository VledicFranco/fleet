// One session's page: its live terminal, the composer and key bar, one-click answers (permission, trust), the
// grant (what Lysica may do) and account controls, its browser and granted secrets, and the session's events.
import { useState } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { KEYS, NOTE_FROM_FLEET, type KeyName } from '@fleet/protocol/browser';
import { del, errorText, post, useDraft, wsManager, ui } from '../data/index.ts';
import { allowMoreText, baseName, browserLabel, EventList, Icon, Kbd, navigate, shortPath, StateBadge, TRUST_COVERS, trustAsked, useFleet } from '../kit/index.ts';
import { isLysica, useLysica } from '../lysica/index.ts';
import { TerminalPane } from './Terminal.tsx';

const KEY_BAR: { key: KeyName | '1' | '2' | '3'; label: string; testId: string }[] = [
  { key: 'esc', label: 'Esc', testId: 'key-esc' },
  { key: 'tab', label: 'Tab', testId: 'key-tab' },
  { key: 'shift-tab', label: '⇧Tab', testId: 'key-shift-tab' },
  { key: 'up', label: '↑', testId: 'key-up' },
  { key: 'down', label: '↓', testId: 'key-down' },
  { key: 'left', label: '←', testId: 'key-left' },
  { key: 'right', label: '→', testId: 'key-right' },
  { key: 'enter', label: 'Enter', testId: 'key-enter' },
  { key: 'ctrl-c', label: 'Ctrl-C', testId: 'key-ctrl-c' },
  { key: '1', label: '1', testId: 'key-1' },
  { key: '2', label: '2', testId: 'key-2' },
  { key: '3', label: '3', testId: 'key-3' },
];

export function SessionView({ id }: { id: string }) {
  const fleet = useFleet();
  const s = fleet.sessions.find((x) => x.id === id);
  if (!s) {
    return (
      <div className="card empty">
        <b>{fleet.loaded ? 'This session is gone' : 'Loading…'}</b>
        {fleet.loaded && <p className="muted">It was removed from the list, or its computer has not reconnected yet.</p>}
        <a className="btn" href="#/"><Icon name="back" /> Back to the fleet</a>
      </div>
    );
  }
  const node = fleet.nodes.find((n) => n.id === s.nodeId);
  const account = fleet.accounts.find((a) => a.id === s.accountId);
  const others = fleet.accounts.filter((a) => a.nodeId === s.nodeId && a.id !== s.accountId);
  const suggestions = fleet.suggestions.filter((x) => x.sessionId === s.id);
  const events = fleet.events.filter((e) => e.sessionId === s.id).slice(-60).reverse();
  const base = `/api/sessions/${encodeURIComponent(s.id)}`;
  return (
    <div className={`session-view st-${s.state}`}>
      <Header s={s} nodeName={node?.name ?? s.nodeId} accountName={account?.name ?? s.accountId} others={others.map((a) => ({ id: a.id, label: `${a.name} (${a.status})` }))} />

      {s.state === 'gate' && s.gate === 'trust' && (
        <div className="banner banner-gate" data-testid="gate-banner">
          <div><Icon name="shield" /> <b>Claude Code asks: do you trust this folder?</b> <code>{shortPath(trustAsked(s))}</code></div>
          <div className="muted small">Say yes only for code you know. It lets Claude Code read the folder and run its project settings. {TRUST_COVERS}</div>
          <div className="row gap wrap">
            <button className="btn btn-primary" onClick={() => void run(() => post(`${base}/trust`))} data-testid="trust-folder"><Icon name="check" /> Yes, trust this folder</button>
            <button className="btn" onClick={() => void run(() => del(base))}>No, stop the session</button>
          </div>
        </div>
      )}
      {s.state === 'gate' && s.gate !== 'trust' && (
        <div className="banner banner-gate" data-testid="gate-banner">
          <div><Icon name="login" /> <b>{s.role === 'login' ? 'Finish the login in the terminal below' : 'Claude Code is waiting at a setup screen'}</b></div>
          <div className="muted small">{s.gate === 'login' || s.role === 'login' ? 'Press Enter to pick the subscription login, open the link it shows on any device, then paste the code here.' : 'Answer it in the terminal: click into it and type, or use the keys under it.'}</div>
        </div>
      )}
      {(s.state === 'limited' || s.limitHit) && (
        <div className="banner banner-warn" data-testid="limit-banner">
          <div><Icon name="gauge" /> <b>Usage limit reached</b> on account {account?.name ?? s.accountId}{s.limitHit?.message ? <>: {s.limitHit.message}</> : null}.</div>
          <div className="row gap wrap">
            <button className="btn btn-primary" disabled={others.length === 0} onClick={() => void run(() => post(`${base}/handoff`, {}))} data-testid="limit-handoff"><Icon name="swap" /> Switch to another account and continue</button>
            {others.length === 0 && <span className="muted small">No other account on {node?.name ?? 'this computer'} yet. Add one from the fleet page.</span>}
          </div>
        </div>
      )}
      {s.state === 'awaiting-permission' && <PermissionPanel s={s} />}
      {suggestions.length > 0 && (
        <div className="card suggestions">
          <h3><Icon name="bot" /> Lysica suggests</h3>
          {suggestions.map((x) => <SuggestionRow key={x.id} id={x.id} text={x.text} sending={x.status === 'sending'} />)}
        </div>
      )}

      <div className="session-main">
        <div className="session-term">
          <TerminalPane sessionId={s.id} cols={s.cols} rows={s.rows} title={`${baseName(s.cwd)} — ${s.name}`} />
          <KeyBar sessionId={s.id} />
          <Composer key={s.id} sessionId={s.id} disabled={s.state === 'exited'} />
        </div>
        <aside className="session-side">
          <div className="card">
            <h3>Last answer</h3>
            <pre className="last-message-full" data-testid="session-last-message">{s.lastMessage ?? ''}</pre>
            {!s.lastMessage && <div className="muted small">Nothing yet.</div>}
            {s.lastPrompt && <div className="muted small last-prompt">{s.role === 'supervisor' && s.lastPrompt.startsWith(NOTE_FROM_FLEET) ? 'Fleet told her about a release' : `You asked: ${s.lastPrompt}`}</div>}
          </div>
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
    ? <button className="btn btn-small" disabled={busy} onClick={stop} title={`Fleet keeps Lysica awake: she starts again ${later ? 'after a short wait (she has been failing)' : 'at once'}, with her conversation. To stop her, use Sleep on her page.`} data-testid="kill-session"><Icon name="refresh" size={13} /> Restart</button>
    : <button className="btn btn-small btn-danger" disabled={busy} onClick={stop} data-testid="kill-session"><Icon name="stop" size={13} /> Stop</button>;
}

async function run(fn: () => Promise<unknown>): Promise<void> {
  try { await fn(); } catch (e) { ui.toast('err', 'That did not work', errorText(e)); }
}

function Header({ s, nodeName, accountName, others }: { s: SessionInfo; nodeName: string; accountName: string; others: { id: string; label: string }[] }) {
  const [handoffTo, setHandoffTo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const base = `/api/sessions/${encodeURIComponent(s.id)}`;
  const go = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try { await fn(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const worker = s.role === 'worker';
  return (
    <div className="card session-header">
      <div className="row between wrap gap">
        <div className="min0">
          <a className="back" href="#/" data-testid="back-to-fleet"><Icon name="back" size={14} /> Fleet</a>
          <h2 className="row gap wrap"><span data-testid="session-name">{s.name}</span> <StateBadge state={s.state} gate={s.gate} />{s.role !== 'worker' && <span className="chip">{s.role}</span>}</h2>
          <div className="meta">
            <span title={s.cwd}><Icon name="folder" size={13} /><code>{shortPath(s.cwd)}</code></span>
            {s.worktree && <span title={`A git worktree of its own, from commit ${s.worktree.base.slice(0, 8)} of ${s.worktree.repo}. It and its branch stay on ${nodeName} when the session ends or is removed.`} data-testid="session-branch"><Icon name="git" size={13} /><code>{s.worktree.branch}</code></span>}
            <span><Icon name="user" size={13} /><b data-testid="session-account">{accountName}</b></span>
            <span><Icon name="computer" size={13} />{nodeName}</span>
            {s.model && <span>{s.model}</span>}
            {s.permissionMode && s.permissionMode !== 'default' && <span>{s.permissionMode}</span>}
            {s.previousAccounts?.length ? <span title="Accounts this session ran on before">moved {s.previousAccounts.length}×</span> : null}
            {browserLabel(s.browser) !== null && (
              <span title={s.browser?.profile ? `A browser with the profile ${s.browser.profile}: it keeps its logins on ${nodeName}` : 'A browser that keeps nothing when the session ends'} data-testid="session-browser" data-profile={s.browser?.profile ?? ''}>
                <Icon name="globe" size={13} /><span className="chip">{s.browser?.profile ? `browser: ${s.browser.profile}` : 'isolated browser'}</span>
              </span>
            )}
            {s.secrets?.length ? (
              <span title="Vault secrets this session may read" data-testid="session-secrets">
                <Icon name="key" size={13} />{s.secrets.map((n) => <span key={n} className="chip mono" data-testid="session-secret">{n}</span>)}
              </span>
            ) : null}
          </div>
        </div>
        <div className="controls">
          {worker && (
            <label className="control" title="observe: Lysica can read this session and suggest prompts. drive: she can also type and answer for you.">
              <span><Icon name="bot" size={13} /> Lysica may</span>
              <select value={s.grant} disabled={busy} onChange={(e) => void go(() => post(`${base}/grant`, { grant: e.target.value }))} data-testid="grant-select">
                <option value="observe">observe</option>
                <option value="drive">drive</option>
              </select>
            </label>
          )}
          {worker && (
            <label className="control" title="When this account runs out, move to another one and continue">
              <span><Icon name="swap" size={13} /> Auto-rotate</span>
              <input type="checkbox" className="switch" checked={s.autoRotate} disabled={busy} onChange={(e) => void go(() => post(`${base}/auto-rotate`, { autoRotate: e.target.checked }))} data-testid="autorotate-toggle" />
            </label>
          )}
          {worker && (
            <span className="control">
              <span><Icon name="user" size={13} /> Move to</span>
              <select value={handoffTo} onChange={(e) => setHandoffTo(e.target.value)} disabled={others.length === 0} data-testid="handoff-account">
                <option value="">{others.length ? 'Most headroom' : 'No other account'}</option>
                {others.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
              </select>
              <button className="btn btn-small" disabled={busy || s.state === 'exited' || others.length === 0}
                onClick={() => void go(() => post(`${base}/handoff`, handoffTo ? { accountId: handoffTo } : {}))} data-testid="handoff-submit">Hand off</button>
            </span>
          )}
          {s.state !== 'exited' && (isLysica(s)
            ? <StopLysica busy={busy} stop={() => void go(() => del(base))} />
            : <button className="btn btn-small btn-danger" disabled={busy} onClick={() => void go(() => del(base))} data-testid="kill-session"><Icon name="stop" size={13} /> Stop</button>)}
          {s.state === 'exited' && (
            <button className="btn btn-small" disabled={busy} onClick={() => void go(async () => { await post(`${base}/forget`); navigate('/'); })} data-testid="forget-session"><Icon name="trash" size={13} /> Remove from list</button>
          )}
        </div>
      </div>
      {error && <div className="error" data-testid="ctl-error">{error}</div>}
    </div>
  );
}

function PermissionPanel({ s }: { s: SessionInfo }) {
  const [error, setError] = useState<string | null>(null);
  const answer = async (choice: number) => {
    setError(null);
    try { await post(`/api/sessions/${encodeURIComponent(s.id)}/answer`, { choice }); } catch (e) { setError(errorText(e)); }
  };
  return (
    <div className="banner banner-perm" data-testid="permission-panel">
      <div><Icon name="alert" /> <b>Claude wants permission</b>{s.pendingPermission ? <>: <code>{s.pendingPermission.tool}</code> {s.pendingPermission.summary}</> : null}</div>
      <div className="row gap wrap">
        <button className="btn btn-primary" onClick={() => void answer(1)} data-testid="perm-1"><Icon name="check" /> Approve</button>
        <button className="btn" onClick={() => void answer(2)} data-testid="perm-2">Approve and {allowMoreText(s.pendingPermission?.tool)}</button>
        <button className="btn btn-danger" onClick={() => void answer(3)} data-testid="perm-3">Deny</button>
      </div>
      {error && <div className="error">{error}</div>}
    </div>
  );
}

function SuggestionRow({ id, text, sending }: { id: number; text: string; sending: boolean }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const act = async (what: 'accept' | 'dismiss') => {
    setError(null);
    setBusy(true);
    try { await post(`/api/suggestions/${id}/${what}`); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  const off = busy || sending;
  return (
    <div className="suggestion" data-testid="suggestion">
      <pre>{text}</pre>
      <div className="row gap">
        <button className="btn btn-primary btn-small" disabled={off} onClick={() => void act('accept')} data-testid="suggestion-accept"><Icon name="send" size={13} /> {sending ? 'Sending…' : 'Send it'}</button>
        <button className="btn btn-small" disabled={off} onClick={() => void act('dismiss')} data-testid="suggestion-dismiss">Dismiss</button>
      </div>
      {error && <div className="error">{error}</div>}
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

function Composer({ sessionId, disabled }: { sessionId: string; disabled: boolean }) {
  const [text, setText, putBack] = useDraft(sessionId);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setError(null);
    setText(''); // before the answer: leaving the page meanwhile must not bring a sent prompt back as a draft
    try {
      const r = await post<{ accepted?: boolean }>(`/api/sessions/${encodeURIComponent(sessionId)}/prompt`, { text });
      if (r && r.accepted === false) setError('The prompt was typed in, but Claude did not pick it up. It may be busy or waiting on a question above.');
    } catch (e) {
      putBack(text, e);
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="composer-wrap">
      <div className="composer">
        <textarea rows={2} value={text} disabled={disabled} placeholder={disabled ? 'This session has ended.' : 'Tell Claude what to do next…'} data-testid="composer"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }} />
        <button className="btn btn-primary" disabled={disabled || busy || !text.trim()} onClick={() => void send()} data-testid="composer-send"><Icon name="send" /> {busy ? 'Sending…' : 'Send'} <Kbd>⌘↵</Kbd></button>
      </div>
      {error && <div className="error" data-testid="composer-error">{error}</div>}
    </div>
  );
}

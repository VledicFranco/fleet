// One session's page: what it asks (Asks.tsx), its live terminal, the composer and key bar, the grant (what Lysica may do)
// and account controls, its browser and granted secrets, and the session's events.
import { useEffect, useState } from 'react';
import type { RpcResults, SessionInfo } from '@fleet/protocol';
import { KEYS, promptRefusal, type KeyName } from '@fleet/protocol/browser';
import { del, errorText, named, post, sessionName, useDraft, wsManager } from '../data/index.ts';
import { askedBy, baseName, browserLabel, closePanel, domainShown, DomainTag, EventList, forgetSession, Icon, Kbd, removeTitle, SessionTakes, shortPath, StateBadge, ToneIcon, useFleet, useMedia, type DomainShown } from '../kit/index.ts';
import { isLysica, useLysica } from '../lysica/index.ts';
import { Asks } from './Asks.tsx';
import { useLoginDone } from './login.ts';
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
  useLoginDone(s, fleet.accounts);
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
  const others = fleet.accounts.filter((a) => a.nodeId === s.nodeId && a.id !== s.accountId);
  const suggestions = fleet.suggestions.filter((x) => x.sessionId === s.id);
  const events = fleet.events.filter((e) => e.sessionId === s.id).slice(-60).reverse();
  const online = node?.online ?? false;
  // Words sent now would answer what it asks.
  const asks = promptRefusal(s);
  return (
    <div className={`session-view st-${s.state}`}>
      <Header s={s} online={online} suggestions={suggestions.length} cardAsks={askedBy(fleet.cards).get(s.id) ?? null} nodeName={node?.name ?? s.nodeId} accountName={account?.name ?? s.accountId} domain={domainShown(s, fleet.domains)} others={others.map((a) => ({ id: a.id, label: `${a.name} (${a.status})` }))} />

      {!online && s.state !== 'exited' && (
        <div className="banner" data-testid="session-offline">
          <div><ToneIcon tone="unknown" label="" /> <b>{node?.name ?? 'Its computer'} is offline.</b> This is how the session was; it can be answered again when its computer is back.</div>
        </div>
      )}
      <Asks s={s} online={online} node={node?.name ?? 'this computer'} account={account?.name ?? s.accountId} others={others.length} suggestions={suggestions} asks={asks} />

      <div className="session-main">
        <div className="session-term">
          <TerminalPane sessionId={s.id} cols={s.cols} rows={s.rows} title={`${baseName(s.cwd)} — ${sessionName(s)}`} />
          <KeyBar sessionId={s.id} />
          <Composer key={s.id} s={s} asks={asks} />
        </div>
        <aside className="session-side">
          <div className={`card session-answer${s.lastMessage || s.lastPrompt ? '' : ' none'}`}>
            <h3>Last answer</h3>
            <pre className="last-message-full" data-testid="session-last-message">{s.lastMessage ?? ''}</pre>
            {!s.lastMessage && <div className="muted small">Nothing yet.</div>}
            {/* Word for word and nobody's: its computer reports the words, never who sent them, and words can claim any sender (a note of Fleet's too). */}
            {s.lastPrompt && <div className="muted small last-prompt" data-testid="session-last-prompt">Last prompt: {s.lastPrompt}</div>}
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
    ? <button className="btn btn-small" disabled={busy} onClick={stop} title={named(`Fleet keeps Lysica awake: she starts again ${later ? 'after a short wait (she has been failing)' : 'at once'}, with her conversation. To stop her, use Sleep on her page.`)} data-testid="kill-session"><Icon name="refresh" size={13} /> Restart</button>
    : <button className="btn btn-small btn-danger" disabled={busy} onClick={stop} data-testid="kill-session"><Icon name="stop" size={13} /> Stop</button>;
}

/** A secret the session may read, by its name. */
const secret = (n: string) => <span key={n} className="chip mono name" data-testid="session-secret">{n}</span>;

function Header({ s, online, suggestions, cardAsks, nodeName, accountName, domain, others }: { s: SessionInfo; online: boolean; suggestions: number; /** What it asks by a decision card (H-9). */ cardAsks: string | null; nodeName: string; accountName: string; domain: DomainShown | null; others: { id: string; label: string }[] }) {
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
  // On a phone what is seldom changed stays behind one button: the answer and the prompt box come first.
  const small = useMedia('(max-width: 700px)');
  const fold = (controls: JSX.Element) => (small
    ? <details className="session-set"><summary className="btn btn-small" data-testid="session-settings"><Icon name="sliders" size={15} /> Settings</summary>{controls}</details>
    : controls);
  return (
    <div className="card session-header">
      <div className="row between wrap gap">
        <div className="min0">
          <h2 className="row gap wrap"><span className="name" data-testid="session-name">{sessionName(s)}</span> <StateBadge s={s} suggestions={suggestions} online={online} asks={cardAsks} />{s.role !== 'worker' && <span className="chip">{s.role}</span>}</h2>
          <div className="meta">
            <span title={s.cwd}><Icon name="folder" size={13} /><code>{shortPath(s.cwd)}</code></span>
            {s.worktree && <span title={`A git worktree of its own, on ${nodeName}, from commit ${s.worktree.base.slice(0, 8)} of ${s.worktree.repo}. Removing the session removes it only when nothing in it would be lost; otherwise it stays, and Fleet says where and why.`} data-testid="session-branch"><Icon name="git" size={13} /><code>{s.worktree.branch}</code></span>}
            <span><Icon name="user" size={13} /><b className="name" data-testid="session-account">{accountName}</b></span>
            <DomainTag d={domain} className="name" bold />
            <span><Icon name="computer" size={13} />{nodeName}</span>
            {s.model && <span>{s.model}</span>}
            <SessionTakes id={s.id} />
            {s.permissionMode && s.permissionMode !== 'default' && <span>{s.permissionMode}</span>}
            {s.previousAccounts?.length ? <span title="Accounts this session ran on before">moved {s.previousAccounts.length}×</span> : null}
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
          {worker && (
            <label className="control" title={named('observe: Lysica can read this session and suggest prompts. drive: she can also type and answer for you.')}>
              <span><Icon name="bot" size={13} /> {named('Lysica may')}</span>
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
            <button className="btn btn-small" disabled={busy} onClick={() => void go(async () => { await forgetSession(s.id); closePanel(); })} title={removeTitle(s)} data-testid="forget-session"><Icon name="trash" size={13} /> Remove from list</button>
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

/** What became of the words that were sent, until it is settled. */
type Sent = { text: string; how: 'queued' | 'unsure' };

function Composer({ s, asks }: { s: SessionInfo; /** Why nothing can be sent now; what is written stays. */ asks: string | null }) {
  const [text, setText, putBack] = useDraft(s.id);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  const [busy, setBusy] = useState(false);
  const disabled = s.state === 'exited';
  // Claude reads it in the end, or the session is over: nothing is left to say.
  const read = sent !== null && (disabled || s.lastPrompt?.trim() === sent.text.trim());
  useEffect(() => { if (read) setSent(null); }, [read]);
  const send = async () => {
    if (!text.trim() || busy || asks) return;
    setBusy(true);
    setError(null);
    setSent(null);
    setText(''); // before the answer: leaving the page meanwhile must not bring a sent prompt back as a draft
    try {
      const r = await post<RpcResults['session.submit']>(`/api/sessions/${encodeURIComponent(s.id)}/prompt`, { text });
      // A login's code is no prompt: nothing ever says it was read.
      if (!r.accepted && s.role !== 'login' && s.gate !== 'login') setSent({ text, how: r.queued ? 'queued' : 'unsure' });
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
        <textarea rows={2} value={text} disabled={disabled} aria-label="Tell Claude what to do next" placeholder={disabled ? 'This session has ended.' : 'Tell Claude what to do next…'} data-testid="composer"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(); } }} />
        <button className="btn btn-primary" disabled={disabled || busy || asks !== null || !text.trim()} title={asks ?? undefined} onClick={() => void send()} data-testid="composer-send"><Icon name="send" /> {busy ? 'Sending…' : 'Send'} <Kbd>⌘↵</Kbd></button>
      </div>
      {asks && <div className="muted small" role="status" data-testid="composer-waits">{asks}.{text.trim() ? ' What you wrote stays here.' : ''}</div>}
      {sent && !asks && <div className="muted small" role="status" data-testid="composer-sent">{sent.how === 'queued' ? 'Claude is working and reads it when it is done.' : 'It was typed in, but nothing says Claude took it: look at the terminal before you send it again.'}</div>}
      {error && <div className="error" data-testid="composer-error">{error}</div>}
    </div>
  );
}

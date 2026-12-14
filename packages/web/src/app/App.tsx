// The app shell: login, the top bar, routing between the fleet, session and audit views, keyboard shortcuts and
// the global dialogs. It owns the hub socket's life (start on login, stop on logout).
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, authAfterFailedCheck, BUILT_FOR, errorText, get, onUnauthorized, post, reloadIntoHub, reloadOnItsOwn, reloadTried, staleBuild, wsManager, ui, useUi } from '../data/index.ts';
import { ConfirmDialog, Icon, Kbd, Logo, Modal, navigate, Toasts, useFleet, useRoute, ParticleField, burst } from '../kit/index.ts';
import { Dashboard } from '../dashboard/index.ts';
import { SessionView } from '../session/index.ts';
import { AuditView } from '../audit/index.ts';
import { NewSessionDialog } from '../new-session/index.ts';
import { AddAccountDialog } from '../accounts/index.ts';
import { DriveWarning, LysicaOrb, LysicaView } from '../lysica/index.ts';

type Auth = 'checking' | 'in' | 'out' | 'unreachable';

/** How often the "can't reach the hub" screen asks again on its own. */
const RECHECK_MS = 3000;
/** A sleeping computer behind Tailscale drops packets rather than refusing them: give up on a check after this long. */
const CHECK_TIMEOUT_MS = 5000;

export function App() {
  const [auth, setAuth] = useState<Auth>('checking');

  // One check at a time: on a dead tailnet a check can hang for many seconds, and an old one failing after a newer one
  // succeeded would throw the owner out of the fleet view.
  const checking = useRef(false);
  const check = useCallback(() => {
    if (checking.current) return;
    checking.current = true;
    get('/api/me', AbortSignal.timeout(CHECK_TIMEOUT_MS)).then(() => setAuth('in'), (e) => setAuth(authAfterFailedCheck(e))).finally(() => { checking.current = false; });
  }, []);
  useEffect(check, [check]);

  useEffect(() => {
    if (auth !== 'unreachable') return;
    const t = setInterval(check, RECHECK_MS);
    window.addEventListener('online', check);
    return () => { clearInterval(t); window.removeEventListener('online', check); };
  }, [auth, check]);

  useEffect(() => {
    const out = () => setAuth('out');
    onUnauthorized(out);
    wsManager.onLostAuth(out);
    return () => { onUnauthorized(null); wsManager.onLostAuth(null); };
  }, []);

  useEffect(() => {
    if (auth !== 'in') return;
    wsManager.start();
    return () => wsManager.stop();
  }, [auth]);

  const logout = useCallback(async () => {
    try { await post('/api/logout'); } catch { /* ignore */ }
    ui.close();
    setAuth('out');
  }, []);

  return (
    <>
      <ParticleField />
      {auth === 'checking' && <div className="center muted">Loading…</div>}
      {auth === 'out' && <Login onLoggedIn={() => setAuth('in')} />}
      {auth === 'unreachable' && <Unreachable onRetry={check} />}
      {auth === 'in' && <Shell onLogout={logout} />}
      <Toasts />
    </>
  );
}

/** Turn the moments that matter into a toast (and a few sparks). History before page load is skipped. */
function useFleetMoments(): void {
  const fleet = useFleet();
  const lastEvent = useRef<number | null>(null);
  const status = useRef(new Map<string, string>());
  useEffect(() => {
    if (!fleet.loaded) return;
    const maxId = fleet.events.reduce((m, e) => Math.max(m, e.id), 0);
    if (lastEvent.current === null) {
      lastEvent.current = maxId;
      for (const a of fleet.accounts) status.current.set(a.id, a.status);
      return;
    }
    const sessionName = (id?: string | null) => fleet.sessions.find((s) => s.id === id)?.name ?? 'A session';
    const accountName = (id?: string | null) => fleet.accounts.find((a) => a.id === id)?.name ?? 'An account';
    for (const e of fleet.events) {
      if (e.id <= lastEvent.current) continue;
      if (e.kind === 'rotation.complete') { burst(); ui.toast('ok', `${sessionName(e.sessionId)} switched accounts and kept going`, typeof e.data.to === 'string' ? `Now on ${accountName(e.data.to)}` : undefined); }
      else if (e.kind === 'rotation.unavailable' || e.kind === 'rotation.failed') ui.toast('warn', `${sessionName(e.sessionId)} is out of usage`, 'No other account on that computer has headroom.');
      else if (e.kind === 'account.depleted') ui.toast('warn', `${accountName(e.accountId)} ran out of usage`);
      else if (e.kind === 'node.disconnected' && e.data.update !== true) ui.toast('warn', `${String(e.data.name ?? 'A computer')} went offline`);
    }
    lastEvent.current = Math.max(lastEvent.current, maxId);
    for (const a of fleet.accounts) {
      const before = status.current.get(a.id);
      if (before && before !== 'ready' && a.status === 'ready') { burst(); ui.toast('ok', `${a.name} is ready`, a.email ?? undefined); }
      status.current.set(a.id, a.status);
    }
  }, [fleet.loaded, fleet.events, fleet.accounts, fleet.sessions]);
}

function Shell({ onLogout }: { onLogout: () => void }) {
  const route = useRoute();
  const fleet = useFleet();
  const { dialog } = useUi();
  useFleetMoments();

  useEffect(() => { document.body.dataset.route = route.name; }, [route.name]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); ui.open({ kind: 'new-session' }); return; }
      if (typing || e.metaKey || e.ctrlKey || e.altKey || ui.get().dialog) return;
      if (e.key === 'n') { e.preventDefault(); ui.open({ kind: 'new-session' }); }
      else if (e.key === 'a') { e.preventDefault(); ui.open({ kind: 'add-account' }); }
      else if (e.key === 'f') navigate('/');
      else if (e.key === 'l') navigate('/audit');
      else if (e.key === 'y') navigate('/lysica');
      else if (e.key === '?') ui.open({ kind: 'shortcuts' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="app">
      <header className="topnav">
        <a className="brand" href="#/"><Logo /> <span>Fleet</span></a>
        <nav>
          <a href="#/" className={route.name === 'fleet' ? 'active' : ''} data-testid="nav-fleet">Fleet</a>
          <a href="#/lysica" className={`nav-lysica${route.name === 'lysica' ? ' active' : ''}`} data-testid="nav-lysica"><i className="nav-moon" />Lysica</a>
          <a href="#/audit" className={route.name === 'audit' ? 'active' : ''} data-testid="nav-audit">Audit</a>
        </nav>
        <DriveWarning />
        <NewRelease />
        <span className={`conn ${fleet.connected ? 'conn-on' : 'conn-off'}`} data-testid="ws-status"><i className="dot" />{fleet.connected ? 'live' : 'reconnecting…'}</span>
        <button className="btn btn-primary btn-glow" onClick={() => ui.open({ kind: 'new-session' })} data-testid="new-session"><Icon name="plus" /> New session <Kbd>N</Kbd></button>
        <button className="icon-btn" onClick={() => ui.open({ kind: 'shortcuts' })} aria-label="Keyboard shortcuts" title="Keyboard shortcuts"><Icon name="keyboard" /></button>
        <button className="icon-btn" onClick={onLogout} aria-label="Log out" title="Log out" data-testid="logout"><Icon name="logout" /></button>
      </header>
      <main className="content" key={route.name === 'session' ? `s-${route.id}` : route.name}>
        {route.name === 'fleet' && <Dashboard />}
        {route.name === 'session' && <SessionView key={route.id} id={route.id} />}
        {route.name === 'audit' && <AuditView />}
        {route.name === 'lysica' && <LysicaView />}
      </main>
      {route.name !== 'lysica' && <LysicaOrb />}
      {dialog?.kind === 'new-session' && <NewSessionDialog nodes={fleet.nodes} accounts={fleet.accounts} sessions={fleet.sessions} initialNodeId={dialog.nodeId} />}
      {dialog?.kind === 'add-account' && <AddAccountDialog nodes={fleet.nodes} accounts={fleet.accounts} initialNodeId={dialog.nodeId} />}
      {dialog?.kind === 'shortcuts' && <Shortcuts />}
      <ConfirmDialog />
    </div>
  );
}

/**
 * The hub runs a release this page's code is not (a page left open through a release, ADR-006): a pill says so, with
 * Reload. Hidden but still running (another tab; an app the phone has not frozen yet) the page reloads on its own,
 * once per release; on screen it never does, so a half-typed prompt is not lost. A phone usually freezes an app in
 * the background, so there the pill is what the owner sees on coming back.
 */
function NewRelease() {
  const fleet = useFleet();
  const hubRelease = fleet.hub?.release;
  const stale = staleBuild(BUILT_FOR, hubRelease);
  useEffect(() => {
    if (!stale) return;
    const unseen = () => {
      if (document.visibilityState === 'hidden' && reloadOnItsOwn(BUILT_FOR, hubRelease, reloadTried())) reloadIntoHub(hubRelease ?? null);
    };
    unseen();
    document.addEventListener('visibilitychange', unseen);
    return () => document.removeEventListener('visibilitychange', unseen);
  }, [stale, hubRelease]);
  if (!stale) return null;
  const now = hubRelease ? hubRelease.slice(0, 8) : 'the source checkout';
  return (
    <span className="new-release" role="status" data-testid="new-release"
      title={`Fleet now runs ${now}; this page is ${BUILT_FOR ? BUILT_FOR.slice(0, 8) : 'the source checkout'}'s. Reload to use the new one.`}>
      <Icon name="sparkles" /> Fleet was updated
      <button onClick={() => reloadIntoHub(hubRelease ?? null)} data-testid="new-release-reload">Reload</button>
    </span>
  );
}

function Shortcuts() {
  const rows: Array<[string, string]> = [['N', 'New session'], ['⌘K', 'New session, from anywhere'], ['A', 'Add an account'], ['F', 'Fleet'], ['L', 'Audit log'], ['Y', 'Lysica'], ['Space', 'Hold to talk to Lysica (on her page)'], ['⌘↵', 'Send a prompt / start a session'], ['Esc', 'Close a dialog'], ['?', 'This list']];
  return (
    <Modal title="Keyboard shortcuts" icon="keyboard" onClose={() => ui.close()}>
      <ul className="shortcuts">{rows.map(([k, v]) => <li key={k}><Kbd>{k}</Kbd><span>{v}</span></li>)}</ul>
      <p className="fineprint">Single-letter shortcuts are off while you type or while the terminal has focus.</p>
    </Modal>
  );
}

function Unreachable({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="center">
      <div className="card login" data-testid="hub-unreachable">
        <Logo size={44} />
        <h1>Can't reach the hub</h1>
        <p className="muted">The computer running Fleet's hub isn't answering from here. It may be restarting; if not,
          check that it's on and on your network (Tailscale). This page reconnects by itself as soon as it answers.</p>
        <button className="btn btn-primary btn-big" type="button" onClick={onRetry} data-testid="hub-retry">Try again</button>
      </div>
    </div>
  );
}

function Login({ onLoggedIn }: { onLoggedIn: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post('/api/login', { password });
      if (!location.hash) navigate('/');
      onLoggedIn();
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? 'Wrong password' : errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="center">
      <form className="card login" onSubmit={submit}>
        <Logo size={44} />
        <h1>Fleet</h1>
        <p className="muted">Your Claude Code sessions, on every computer you own.</p>
        <label>
          Owner password
          <input type="password" autoFocus autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} data-testid="login-password" />
        </label>
        <button className="btn btn-primary btn-glow btn-big" type="submit" disabled={busy || !password} data-testid="login-submit">{busy ? 'Opening…' : 'Open the fleet'}</button>
        {error && <div className="error" data-testid="login-error">{error}</div>}
      </form>
    </div>
  );
}

// The app shell: opening the fleet (no password: the page asks the hub for its cookie on its own, ADR-013), the top
// bar, routing between the fleet, session, audit and vault views, keyboard shortcuts and the global dialogs. It owns
// the hub socket's life (started once the page holds its cookie).
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, authAfterFailedCheck, errorText, get, loadSaved, onUnauthorized, PAGE_BUILD, reloadIntoHub, staleBuild, wsManager, ui, useUi } from '../data/index.ts';
import { ConfirmDialog, Icon, Kbd, Logo, Modal, navigate, Toasts, useFleet, useRoute, ParticleField, burst, rotationToastDetail } from '../kit/index.ts';
import { Dashboard } from '../dashboard/index.ts';
import { SessionView } from '../session/index.ts';
import { AuditView } from '../audit/index.ts';
import { VaultView } from '../vault/index.ts';
import { NewSessionDialog } from '../new-session/index.ts';
import { AddAccountDialog } from '../accounts/index.ts';
import { startLooking } from '../measure/index.ts';
import { DriveWarning, LysicaOrb, LysicaView } from '../lysica/index.ts';

/** `refused`: the hub answered, but this page cannot hold the owner's cookie (`why` says what to do). */
type Auth = { state: 'checking' | 'in' | 'unreachable' } | { state: 'refused'; why: string };

/** How often the "can't reach the hub" screen asks again on its own. */
const RECHECK_MS = 3000;
/** A sleeping computer behind Tailscale drops packets rather than refusing them: give up on a check after this long. */
const CHECK_TIMEOUT_MS = 5000;

export function App() {
  const [auth, setAuth] = useState<Auth>({ state: 'checking' });

  // One check at a time: on a dead tailnet a check can hang for many seconds, and an old one failing after a newer one
  // succeeded would throw the owner out of the fleet view. A page without its cookie (the first visit, or one expired)
  // asks the hub for one and checks again; the fleet view stays up meanwhile. If the hub refuses this page (a name it
  // does not answer to) or the browser will not keep the cookie, the page says so and waits for Try again: no loop.
  const checking = useRef(false);
  const check = useCallback(() => {
    if (checking.current) return;
    checking.current = true;
    const me = () => get('/api/me', AbortSignal.timeout(CHECK_TIMEOUT_MS));
    const open = async (): Promise<Auth> => {
      const after = (e: unknown, loggedIn: boolean): Auth => {
        const what = authAfterFailedCheck(e);
        if (what === 'refused') return { state: 'refused', why: errorText(e) };
        if (what === 'out' && loggedIn) return { state: 'refused', why: 'This browser did not keep the hub\'s cookie. Allow cookies for this address, then try again.' };
        return { state: 'unreachable' };
      };
      try { await me(); return { state: 'in' }; } catch (e) { if (authAfterFailedCheck(e) !== 'out') return after(e, false); }
      try {
        await api('POST', '/api/login', {}, AbortSignal.timeout(CHECK_TIMEOUT_MS));
        await me();
        return { state: 'in' };
      } catch (e) { return after(e, true); }
    };
    // What the page keeps on the hub is read before the fleet is drawn (data/saved.ts), for at most 2 s.
    void open().then(async (a) => { if (a.state === 'in') await loadSaved(); setAuth(a); }).finally(() => { checking.current = false; });
  }, []);
  useEffect(check, [check]);

  // A string, so a check that ends where it began (in, and still in) restarts nothing.
  const state = auth.state;
  useEffect(() => {
    if (state !== 'unreachable') return;
    const t = setInterval(check, RECHECK_MS);
    window.addEventListener('online', check);
    return () => { clearInterval(t); window.removeEventListener('online', check); };
  }, [state, check]);

  useEffect(() => {
    onUnauthorized(check);
    wsManager.onLostAuth(check);
    return () => { onUnauthorized(null); wsManager.onLostAuth(null); };
  }, [check]);

  useEffect(() => {
    if (state !== 'in') return;
    wsManager.start();
    return () => wsManager.stop();
  }, [state]);

  // How long Fleet's pages are looked at (the measure, B-3): every page counts, once it holds the owner's cookie.
  useEffect(() => (state === 'in' ? startLooking() : undefined), [state]);

  return (
    <>
      <ParticleField />
      {state === 'checking' && <div className="center muted">Loading…</div>}
      {state === 'unreachable' && <Unreachable onRetry={check} />}
      {auth.state === 'refused' && <Refused why={auth.why} onRetry={check} />}
      {state === 'in' && <Shell />}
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
      else if (e.kind === 'rotation.unavailable' || e.kind === 'rotation.failed') ui.toast('warn', `${sessionName(e.sessionId)} is out of usage`, rotationToastDetail(e));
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

function Shell() {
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
      else if (e.key === 'v') navigate('/vault');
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
          <a href="#/vault" className={route.name === 'vault' ? 'active' : ''} data-testid="nav-vault">Vault</a>
          <a href="#/audit" className={route.name === 'audit' ? 'active' : ''} data-testid="nav-audit">Audit</a>
        </nav>
        <DriveWarning />
        <NewRelease />
        <span className={`conn ${fleet.connected ? 'conn-on' : 'conn-off'}`} data-testid="ws-status"><i className="dot" />{fleet.connected ? 'live' : 'reconnecting…'}</span>
        <button className="btn btn-primary btn-glow" onClick={() => ui.open({ kind: 'new-session' })} data-testid="new-session" aria-label="New session"><Icon name="plus" /> <span className="wide-only">New session</span> <Kbd>N</Kbd></button>
        <button className="icon-btn wide-only" onClick={() => ui.open({ kind: 'shortcuts' })} aria-label="Keyboard shortcuts" title="Keyboard shortcuts"><Icon name="keyboard" /></button>
      </header>
      <main className="content" key={route.name === 'session' ? `s-${route.id}` : route.name}>
        {route.name === 'fleet' && <Dashboard />}
        {route.name === 'session' && <SessionView key={route.id} id={route.id} />}
        {route.name === 'audit' && <AuditView />}
        {route.name === 'lysica' && <LysicaView />}
        {route.name === 'vault' && <VaultView />}
      </main>
      {route.name !== 'lysica' && route.name !== 'fleet' && <LysicaOrb />}
      {dialog?.kind === 'new-session' && <NewSessionDialog nodes={fleet.nodes} accounts={fleet.accounts} sessions={fleet.sessions} initialNodeId={dialog.nodeId} />}
      {dialog?.kind === 'add-account' && <AddAccountDialog nodes={fleet.nodes} accounts={fleet.accounts} initialNodeId={dialog.nodeId} />}
      {dialog?.kind === 'shortcuts' && <Shortcuts />}
      <ConfirmDialog />
    </div>
  );
}

/**
 * The hub serves another build of the UI than this page's code (a page left open through a release, or a rebuild and
 * restart of the hub): a pill says so, with Reload. It never reloads on its own, which would lose an open dialog (the
 * prompt boxes keep their text: useDraft).
 */
function NewRelease() {
  const fleet = useFleet();
  if (!staleBuild(PAGE_BUILD, fleet.hub?.web)) return null;
  return (
    <span className="new-release" role="status" data-testid="new-release" title="Fleet was updated since this page loaded. Reload to use the new version.">
      <Icon name="sparkles" /> Fleet was updated
      <button onClick={() => reloadIntoHub()} data-testid="new-release-reload">Reload</button>
    </span>
  );
}

function Shortcuts() {
  const rows: Array<[string, string]> = [['N', 'New session'], ['⌘K', 'New session, from anywhere'], ['A', 'Add an account'], ['F', 'Fleet'], ['L', 'Audit log'], ['Y', 'Lysica'], ['V', 'Vault: secrets and browser profiles'], ['Space', 'Hold to talk to Lysica (on her page)'], ['⌘↵', 'Send a prompt / start a session'], ['Esc', 'Close a dialog'], ['?', 'This list']];
  return (
    <Modal title="Keyboard shortcuts" icon="keyboard" onClose={() => ui.close()}>
      <ul className="shortcuts">{rows.map(([k, v]) => <li key={k}><Kbd>{k}</Kbd><span>{v}</span></li>)}</ul>
      <p className="fineprint">Single-letter shortcuts are off while you type or while the terminal has focus.</p>
    </Modal>
  );
}

/** The hub answered but will not let this page in (a name it does not answer to, a cookie the browser refused). */
function Refused({ why, onRetry }: { why: string; onRetry: () => void }) {
  return (
    <div className="center">
      <div className="card notice-card" data-testid="hub-refused">
        <Logo size={44} />
        <h1>Fleet can't open here</h1>
        <p className="muted">{why}</p>
        <button className="btn btn-primary btn-big" type="button" onClick={onRetry} data-testid="hub-refused-retry">Try again</button>
      </div>
    </div>
  );
}

function Unreachable({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="center">
      <div className="card notice-card" data-testid="hub-unreachable">
        <Logo size={44} />
        <h1>Can't reach the hub</h1>
        <p className="muted">The computer running Fleet's hub isn't answering from here. It may be restarting; if not,
          check that it's on and on your network (Tailscale). This page reconnects by itself as soon as it answers.</p>
        <button className="btn btn-primary btn-big" type="button" onClick={onRetry} data-testid="hub-retry">Try again</button>
      </div>
    </div>
  );
}

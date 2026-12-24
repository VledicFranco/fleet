// The app shell: opening the fleet (no password: the page asks the hub for its cookie on its own, ADR-013), the canvas
// that is always there (mission/) with the top bar over it, the page the address names in a panel over both, keyboard
// shortcuts and the global dialogs. It owns the hub socket's life (started once the page holds its cookie).
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, authAfterFailedCheck, errorText, get, loadSaved, named, onUnauthorized, pluginsApi, sessionName, takeUp, wsManager, ui, useCommander, useUi } from '../data/index.ts';
import { closePanel, ConfirmDialog, followWriting, herLine, Kbd, leftIn, Logo, Modal, navigate, parseRoute, Safe, takesLetters, Toasts, typing, writeOn, writes, useBackCloses, useFleet, useMedia, useRoute, ParticleField, burst, momentToast, type IconName, type Route } from '../kit/index.ts';
import { AccountsPanel, AddAccountDialog } from '../accounts/index.ts';
import { AuditView } from '../audit/index.ts';
import { ComputersPanel } from '../computers/index.ts';
import { ListView } from '../list/index.ts';
import { LysicaView, PersonasDialog, usePersonas } from '../lysica/index.ts';
import { measure } from '../measure/index.ts';
import { Mission, type Cover, type MissionHandle } from '../mission/index.ts';
import { NewSessionDialog } from '../new-session/index.ts';
import { CardPanel, Connections, finishLogin } from '../plugins/index.ts';
import { SessionView } from '../session/index.ts';
import { VaultView } from '../vault/index.ts';
import { Panel } from './Panel.tsx';
import { LostNote, Notes, pageKeys, pageOfKey, TopBar } from './TopBar.tsx';

/** `refused`: the hub answered, but this page cannot hold the owner's cookie (`why` says what to do). */
type Auth = { state: 'checking' | 'in' | 'unreachable' } | { state: 'refused'; why: string };

/** How often the "can't reach the hub" screen asks again on its own. */
const RECHECK_MS = 3000;
/** A sleeping computer behind Tailscale drops packets rather than refusing them: give up on a check after this long. */
const CHECK_TIMEOUT_MS = 5000;

export function App() {
  const [auth, setAuth] = useState<Auth>({ state: 'checking' });
  // Also while the hub is away: what is looked at then is told once it answers (H-12).
  useEffect(measure, []);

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
    takeUp(); // what the page before this one sent goes on, whichever view this one opens on
    return () => wsManager.stop();
  }, [state]);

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
    for (const e of fleet.events) {
      if (e.id <= lastEvent.current) continue;
      const told = momentToast(e, fleet.sessions, fleet.accounts, fleet);
      if (!told) continue;
      if (e.kind === 'rotation.complete') burst();
      ui.toast(told.tone, told.title, told.body, told.key);
    }
    lastEvent.current = Math.max(lastEvent.current, maxId);
    for (const a of fleet.accounts) {
      const before = status.current.get(a.id);
      if (before && before !== 'ready' && a.status === 'ready') { burst(); ui.toast('ok', `${a.name} is ready`, a.email ?? undefined); }
      status.current.set(a.id, a.status);
    }
  }, [fleet.loaded, fleet.events, fleet.accounts, fleet.sessions]);
}

/** `form`: it is filled in from its beginning, so it opens at its top every time. */
interface Page { title: string; titleId?: string; icon: IconName; size: 'side' | 'wide'; key: string; body: ReactNode; form?: boolean }

/** The page the address names: what it is called, how much room it needs, and what is in it. */
function pageOf(route: Route, fleet: ReturnType<typeof useFleet>): Page | null {
  switch (route.name) {
    case 'fleet': return null;
    case 'session': {
      const s = fleet.sessions.find((x) => x.id === route.id);
      return { title: s ? sessionName(s) : 'Session', titleId: 'session-name', icon: 'terminal', size: 'wide', key: route.id, body: <SessionView id={route.id} /> };
    }
    case 'lysica': return { title: named('Lysica'), icon: 'moon', size: 'wide', key: 'lysica', body: <LysicaView /> };
    case 'list': return { title: 'Everything', icon: 'list', size: 'wide', key: 'list', body: <ListView /> };
    case 'vault': return { title: 'Vault', icon: 'key', size: 'wide', key: 'vault', body: <VaultView /> };
    case 'audit': return { title: 'Audit log', icon: 'shield', size: 'wide', key: 'audit', body: <AuditView /> };
    case 'accounts': return { title: 'Claude accounts', icon: 'user', size: 'side', key: 'accounts', body: <AccountsPanel nodes={fleet.nodes} accounts={fleet.accounts} sessions={fleet.sessions} /> };
    case 'computers': return { title: 'Computers', icon: 'computer', size: 'side', key: 'computers', body: <ComputersPanel nodes={fleet.nodes} hub={fleet.hub ?? null} /> };
    case 'plugins': {
      const of = route.connect ?? route.edit; // its form is a page of its own: Back finds the list where it was left
      return { title: 'Plugins', icon: 'plug', size: 'side', key: of ? `plugins/${of}` : 'plugins', form: !!of, body: <Connections connect={route.connect} edit={route.edit} /> };
    }
    case 'card': return {
      title: fleet.plugins.find((p) => p.id === route.plugin)?.info?.title ?? 'Card', icon: 'board', size: 'side', key: `${route.plugin}/${route.instance}/${route.card}`,
      body: <CardPanel plugin={route.plugin} instance={route.instance} card={route.card} />,
    };
  }
}

/** What a panel or a dialog covers is out of reach for a key and a screen reader too: a focus nobody sees is a trap. */
const under = (covered: boolean): object => (covered ? { inert: '' } : {});

function Shell() {
  const route = useRoute();
  const fleet = useFleet();
  const { dialog } = useUi();
  const mission = useRef<MissionHandle>(null);
  const small = useMedia('(max-width: 1000px)');
  useFleetMoments();
  usePersonas();
  // Her name is in the bar, the panel's title and many a label: the whole shell is drawn again when she changes.
  useCommander();
  useBackCloses(dialog !== null, ui.close);

  useEffect(() => { document.body.dataset.route = route.name; }, [route.name]);
  useEffect(() => {
    void finishLogin();
    // The hub reads days and free time as the owner does: where this page is open.
    void pluginsApi.zone(Intl.DateTimeFormat().resolvedOptions().timeZone).catch(() => { /* a hub without plugins */ });
  }, []);
  useEffect(followWriting, []);
  useEffect(() => {
    const act: Record<string, () => void> = {
      n: () => ui.open({ kind: 'new-session' }), a: () => ui.open({ kind: 'add-account' }), f: closePanel, '?': () => ui.open({ kind: 'shortcuts' }),
      0: () => mission.current?.fit(), '+': () => mission.current?.zoom('in'), '=': () => mission.current?.zoom('in'), '-': () => mission.current?.zoom('out'), '.': () => mission.current?.next(),
      '/': () => { const line = herLine(); if (line) writeOn(line, true); },
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); ui.open({ kind: 'new-session' }); return; }
      if (takesLetters(e.target) || e.defaultPrevented || ui.get().dialog) return;
      // What is written goes on in the field the focus fell off, and on her page into the line to her, wherever the focus was. Neither is ever a shortcut, also
      // where nothing takes it just now. Only as the focus is there does the letter go in, so a key still held down from before writes nothing.
      // «/» leads to her line, and in any other field it is written.
      const left = leftIn(), word = writes(e) || (e.key === '/' && !!left && left !== herLine());
      if (word && (left !== undefined || parseRoute(location.hash).name === 'lysica')) { const line = left ?? herLine(); if (line && !e.repeat) writeOn(line); return; }
      if (typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      const page = pageOfKey(e.key);
      if (page) { navigate(`/${page}`); return; }
      if (Object.hasOwn(act, e.key)) { e.preventDefault(); act[e.key](); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const page = pageOf(route, fleet);
  const cover: Cover = !page ? 'none' : page.size === 'wide' ? 'all' : 'side';
  const modal = page !== null && (cover === 'all' || small);
  return (
    <div className="app">
      <div {...under(modal || dialog !== null)}>
        <Safe name="the canvas" instead={(again) => <div className="center"><Undrawn what="The canvas" again={again} /></div>}>
          <Mission ref={mission} cover={cover} dialog={dialog !== null} dock={cover === 'none' || (cover === 'side' && !small)} />
        </Safe>
        <TopBar route={route} notes={modal ? null : <Notes />} />
      </div>
      {page && <div {...under(dialog !== null)}><Panel key={page.key} id={page.key} title={page.title} titleId={page.titleId} icon={page.icon} size={page.size} form={page.form} modal={modal} notes={modal ? <><LostNote /><Notes /></> : null}>
        <Safe name={`the page «${page.title}»`} instead={(again) => <Undrawn what={`«${page.title}»`} again={again} />}>{page.body}</Safe>
      </Panel></div>}
      {dialog?.kind === 'new-session' && <NewSessionDialog nodes={fleet.nodes} accounts={fleet.accounts} sessions={fleet.sessions} initialNodeId={dialog.nodeId} initialProfile={dialog.profile} />}
      {dialog?.kind === 'add-account' && <AddAccountDialog nodes={fleet.nodes} accounts={fleet.accounts} initialNodeId={dialog.nodeId} />}
      {dialog?.kind === 'shortcuts' && <Shortcuts />}
      {dialog?.kind === 'personas' && <PersonasDialog edit={dialog.edit} />}
      <ConfirmDialog />
    </div>
  );
}

function Shortcuts() {
  const rows: Array<[string, string]> = [
    ['N', 'New session'], ['⌘K', 'New session, from anywhere'], ['/', named('Ask Lysica')], ['Space', named('Hold to talk to Lysica')], ['.', 'The next thing that needs you'], ['0', 'Show everything'], ['+ −', 'Nearer, farther'],
    ['F', 'Back to the canvas'], ...pageKeys(), ['A', 'Add a Claude account'], ['⌘↵', 'Send a prompt / start a session'], ['F6', 'Leave the terminal'], ['Esc', 'Close'], ['?', 'This list'],
  ];
  return (
    <Modal title="Keyboard shortcuts" icon="keyboard" onClose={() => ui.close()}>
      <ul className="shortcuts">{rows.map(([k, v]) => <li key={k}><Kbd>{k}</Kbd><span>{v}</span></li>)}</ul>
      <p className="fineprint">{named('Single-letter shortcuts are off while you type or while the terminal has focus, and on Lysica\'s page, where they are words to her.')}</p>
    </Modal>
  );
}

/** In place of what could not be drawn. The rest of the page goes on. */
function Undrawn({ what, again }: { what: string; again: () => void }) {
  return (
    <div className="card notice-card" role="alert" data-testid="undrawn">
      <h2>{what} could not be drawn</h2>
      <p className="muted">That is a fault in Fleet's page; your sessions go on. The browser's console names it.</p>
      <div className="row gap wrap">
        <button className="btn btn-primary" type="button" onClick={again}>Try again</button>
        <button className="btn" type="button" onClick={() => window.location.reload()}>Load the page again</button>
      </div>
    </div>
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

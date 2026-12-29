// One session's page: what it asks (Asks.tsx), its conversation (Chat.tsx) or its live terminal with the key bar (KeyBar.tsx), the composer (Composer.tsx), the grant
// (what Lysica may do) and account controls, its browser (the chip that is live while it is open, and the picture beside what the page shows: browser/) and granted secrets, and the session's events.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { SessionInfo } from '@fleet/protocol';
import { promptRefusal } from '@fleet/protocol/browser';
import { del, errorText, give, named, post, sessionName, wsManager } from '../data/index.ts';
import { BrowserChip, BrowserView, usePane, type Pane } from '../browser/index.ts';
import { askedBy, baseName, canTake, closePanel, COPY_GOES, domainShown, DomainTag, EventList, forgetSession, Icon, moveFirst, SessionTakes, shortPath, StateBadge, stuckOnUsage, ToneIcon, useFleet, useMedia, useMoved, type DomainShown } from '../kit/index.ts';
import { isLysica, useLysica } from '../lysica/index.ts';
import { Asks } from './Asks.tsx';
import { asksInTerminal, Chat, useTalk } from './Chat.tsx';
import { Composer } from './Composer.tsx';
import { Remove, StartAgain } from './Ended.tsx';
import { FirstPrompt } from './FirstPrompt.tsx';
import { KeyBar } from './KeyBar.tsx';
import { useLoginDone } from './login.ts';
import { TerminalPane } from './Terminal.tsx';
import { timelineOf } from '../kit/index.ts';
import { MODES } from '../new-session/index.ts';
import { useHasBox } from './box.ts';
import { LastAnswer } from './LastAnswer.tsx';
import { useView, ViewSwitch } from './ViewSwitch.tsx';

export function SessionView({ id }: { id: string }) {
  const fleet = useFleet();
  const s = fleet.sessions.find((x) => x.id === id);
  useLoginDone(s, fleet.accounts);
  if (s) return <Page key={s.id} s={s} />;
  return (
    <div className="card empty">
      <b>{fleet.loaded ? 'This session is gone' : 'Loading…'}</b>
      {fleet.loaded && <p className="muted">It was removed from the list, or its computer has not reconnected yet.</p>}
    </div>
  );
}

function Page({ s }: { s: SessionInfo }) {
  const fleet = useFleet();
  const box = useHasBox(s);
  const [link, setLink] = useState<string | null>(null);
  const enterTerminal = useRef(() => undefined as void), toView = useRef<HTMLButtonElement>(null), top = useRef<HTMLDivElement>(null);
  const { view, choose, show } = useView(s), chat = view === 'chat';
  const talk = useTalk(s, chat);
  // Whoever had the keys in a browser that goes, or on its button, goes on from the switch; where that goes too (Lysica's, a login's), from the terminal.
  const goOn = () => (s.role === 'worker' ? toView.current : top.current?.querySelector<HTMLElement>('.term-wrap'))?.focus({ preventScroll: true });
  const pane = usePane(s, fleet.sessions, goOn, asksInTerminal(s));
  const node = fleet.nodes.find((n) => n.id === s.nodeId);
  const account = fleet.accounts.find((a) => a.id === s.accountId);
  const others = fleet.accounts.filter((a) => a.nodeId === s.nodeId && a.id !== s.accountId), free = canTake(s, fleet.accounts);
  const suggestions = fleet.suggestions.filter((x) => x.sessionId === s.id);
  const events = timelineOf(fleet.events.filter((e) => e.sessionId === s.id)).slice(-60).reverse();
  const online = node?.online ?? false;
  const live = s.state !== 'exited';
  // Where the browser stands in their place, whoever goes to the chat or the terminal has it there, at once.
  const uncover = () => { if (pane.over) flushSync(() => pane.show(false)); };
  // Words sent now would answer what it asks.
  const asks = promptRefusal(s);
  // The keys and the prompt box wait under the browser that stands in the place of the rest (browser/browser.css), but where the session asks and the owner only looks. They move as
  // it comes and goes and as a hold begins and ends, also where they wait under it before and after, or at the foot: a tap that was on its way to the picture then sends nothing and
  // presses no key, least of all the one that answers.
  const [drives, setDrives] = useState(false), footUnder = pane.over && (!asks || drives), footCame = useMoved(pane.over ? `${footUnder} ${drives}` : '');
  // The button that opened it is gone with the chat: whoever works by keyboard goes on from the switch.
  const openTerminal = () => { uncover(); flushSync(() => show('terminal')); toView.current?.focus(); }, goToTerminal = () => { if (chat) openTerminal(); else { uncover(); enterTerminal.current(); } };
  // Who leaves the page leaves the keys they typed into its terminal, and who only goes to its conversation does not.
  useEffect(() => () => wsManager.goOn(s.id), [s.id]);
  // The chat has the last prompt and the last answer: the card says them only where one is not among what the page has of the conversation.
  const lacks = (words: string | null | undefined, kind: 'told' | 'answer') => !!words && !talk.turns.some((t) => t.kind === kind || (kind === 'told' && t.kind === 'report'));
  const answered = !chat || (talk.load !== 'loading' && (lacks(s.lastMessage, 'answer') || lacks(s.lastPrompt, 'told')));
  return (
    <div ref={top} data-session={s.id}>
      <Header s={s} pane={pane} views={s.role === 'worker' || pane.offered ? <ViewSwitch view={view} choose={(v) => { uncover(); choose(v); }} chat={s.role === 'worker'} browses={!!s.browser} pane={pane} under={toView} goOn={goOn} /> : null} online={online} suggestions={suggestions.length} cardAsks={askedBy(fleet.cards).get(s.id) ?? null} nodeName={node?.name ?? s.nodeId} accountName={account?.name ?? s.accountId} domain={domainShown(s, fleet.domains)} others={others.map((a) => ({ id: a.id, label: `${a.name} (${a.status})`, free: free.includes(a) }))} first={moveFirst(s, fleet.accounts)} />

      {!online && live && (
        <div className="banner" data-testid="session-offline">
          <div><ToneIcon tone="unknown" label="" /> <span className="grow min0"><b>{node?.name ?? 'Its computer'} is offline.</b> This is how it was.</span></div>
        </div>
      )}
      <Asks s={s} online={online} node={node?.name ?? 'this computer'} account={account?.name ?? s.accountId} stuck={stuckOnUsage(s, fleet.accounts, fleet.sessions)} suggestions={suggestions} asks={asks} link={link} terminal={!chat && !pane.over} onTerminal={goToTerminal} />
      <FirstPrompt s={s} />

      <div className={`session-main${footUnder ? ' foot-under' : ''}${pane.open ? ` with-browser${pane.wide ? ' browser-wide' : ''}` : ''}`}>
        <div className="session-term">
          {chat ? <Chat s={s} online={online} talk={talk} drawn={!pane.over} onAsked={() => top.current?.scrollIntoView({ block: 'start' })} />
            : <TerminalPane sessionId={s.id} cols={s.cols} rows={s.rows} title={`${baseName(s.cwd)} — ${sessionName(s)}`} ended={!live} onLogin={s.role === 'login' ? setLink : undefined} enterRef={enterTerminal} />}
          {(live || box) && (
            <div className={`session-foot${footCame ? ' arriving' : ''}`}>
              {live && !chat && <KeyBar sessionId={s.id} />}
              {box && <Composer key={s.id} s={s} asks={asks} onGoOn={goToTerminal} />}
            </div>
          )}
        </div>
        {pane.open && <BrowserView key={s.id} session={s} onClose={() => pane.show(false)} wide={pane.wide} onWide={pane.setWide} onDrives={setDrives} />}
        <aside className="session-side">
          {answered && <LastAnswer s={s} />}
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
  // she has been failing. The off switch is Sleep, on her own tab.
  const kept = status !== null && status.keeper.enabled && !status.asleep;
  const later = !!status?.keeper.nextTryAt;
  return kept
    ? <button className="btn btn-small" disabled={busy} onClick={stop} title={named(`Fleet keeps Lysica awake: she starts again ${later ? 'after a short wait (she has been failing)' : 'at once'}, with her conversation. To stop her, use Sleep on her own tab.`)} data-testid="kill-session"><Icon name="refresh" size={13} /> Restart</button>
    : <button className="btn btn-small btn-danger" disabled={busy} onClick={stop} data-testid="kill-session"><Icon name="stop" size={13} /> Stop</button>;
}

/** A secret the session may read, by its name. */
const secret = (n: string) => <span key={n} className="chip mono name" data-testid="session-secret">{n}</span>;

function Header({ s, pane, views, online, suggestions, cardAsks, nodeName, accountName, domain, others, first }: { s: SessionInfo; /** Whether its browser shows, and the button that says so. */ pane: Pane; /** The switch between its chat, its terminal and its browser. */ views: ReactNode; online: boolean; suggestions: number; /** What it asks by a decision card (H-9). */ cardAsks: string | null; nodeName: string; accountName: string; domain: DomainShown | null; others: { id: string; label: string; /** It can take the session on now. */ free: boolean }[]; /** What «Move to» says first. */ first: string }) {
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
  const stop = () => { pane.leave(); void go(() => del(base)); };
  const worker = s.role === 'worker', live = s.state !== 'exited';
  // On a phone, upright or on its side, what is seldom changed stays behind one button: the answer and the prompt box come first. Of a session that
  // ended nothing is changed any more: what is left to do with it stands there. (chat.css has the same window.)
  const small = useMedia('(max-width: 700px), (max-height: 480px)');
  // There its browser's chip, which comes and grows as the browser opens, stands under the switch, on a phone on its side before it (chat.css), and moves nothing under a finger that is on its way to it.
  const chip = <BrowserChip session={s} node={nodeName} pane={pane} />, under = small && live;
  // As it is seen, the keyboard reaches it: before the switch where it stands before it (chat.css has the same window).
  const low = useMedia('(min-width: 600px) and (max-height: 480px)');
  // It is another element there: as the page crosses those sizes, whoever has the keys on it keeps them.
  const card = useRef<HTMLDivElement>(null), had = !!document.activeElement?.closest('.bv-chip');
  useLayoutEffect(() => { if (had && !document.activeElement?.closest('.bv-chip')) card.current?.querySelector<HTMLElement>('.bv-chip')?.focus({ preventScroll: true }); }, [under, low]);
  const fold = (controls: JSX.Element) => {
    const all = small && live
      ? <details className="session-set"><summary className="btn btn-small" data-testid="session-settings"><Icon name="sliders" size={15} /> <span className="said">Settings</span></summary>{controls}</details>
      : controls;
    return views || (under && s.browser) ? <div className="session-tools">{all}{under && low && chip}{views}{under && !low && chip}</div> : all;
  };
  return (
    <div ref={card} className="card session-header">
      <div className="row between wrap gap">
        <div className="min0">
          {/* Its name is the panel's (app/App.tsx), in sight wherever this page is scrolled. */}
          <div className="meta">
            <span className="state-line">
              <StateBadge s={s} suggestions={suggestions} online={online} asks={cardAsks} />
              {/* Its room is there before it is known, and as wide as it gets: it comes and grows by itself, and moves nothing. */}
              {s.state !== 'exited' && <span className="takes-room"><SessionTakes id={s.id} /></span>}
            </span>
            <span title={s.cwd}><Icon name="folder" size={13} /><code>{shortPath(s.cwd)}</code></span>
            {s.worktree && <span title={`A git worktree of its own, on ${nodeName}, from commit ${s.worktree.base.slice(0, 8)} of ${s.worktree.repo}. Removing the session removes it ${COPY_GOES}`} data-testid="session-branch"><Icon name="git" size={13} /><code>{s.worktree.branch}</code></span>}
            <span><Icon name="user" size={13} /><b className="name" data-testid="session-account">{accountName}</b></span>
            <DomainTag d={domain} className="name" bold />
            <span><Icon name="computer" size={13} />{nodeName}</span>
            {s.model && <span>{s.model}</span>}
            {s.permissionMode && s.permissionMode !== 'default' && <span data-testid="session-mode">{MODES.find((m) => m.value === s.permissionMode)?.label ?? s.permissionMode}</span>}
            {movedFrom !== null && <span data-testid="session-moved">moved from <b className="name">{movedFrom}</b></span>}
            {!under && chip}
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
              {/* Done with as it is chosen: a browser takes the focus off a list that is switched off only as it draws, and a letter that came before would choose again. */}
              <select value={s.grant} disabled={busy} onChange={(e) => { const grant = e.target.value; e.currentTarget.blur(); void go(() => post(`${base}/grant`, { grant })); }} data-testid="grant-select">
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
                <option value="">{first}</option>
                {others.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
              </select>
              <button className="btn btn-small" disabled={busy || (handoffTo === '' && !free)}
                onClick={() => void go(() => give(`${base}/handoff`, handoffTo ? { accountId: handoffTo } : {}))} data-testid="handoff-submit">Move</button>
            </span>
          )}
          {s.state !== 'exited' && (isLysica(s)
            ? <StopLysica busy={busy} stop={stop} />
            : <button className="btn btn-small btn-danger" disabled={busy} onClick={stop} data-testid="kill-session"><Icon name="stop" size={13} /> Stop</button>)}
          {s.state === 'exited' && worker && <StartAgain s={s} busy={busy} away={online ? null : nodeName} go={(start) => void go(start)} />}
          {s.state === 'exited' && (
            <Remove s={s} busy={busy} onRemove={() => void go(async () => { await forgetSession(s.id); closePanel(); })} />
          )}
        </div>)}
      </div>
      {error && <div className="error" data-testid="ctl-error">{error}</div>}
    </div>
  );
}

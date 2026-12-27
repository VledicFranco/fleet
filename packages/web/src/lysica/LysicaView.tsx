// Lysica's page (ADR-005): she stands on the left under her moon, alive (mood, blinks, voice), with what she is doing,
// her legion of workers and the owner's switches; the conversation, her studio and her sticker book are on the right, under what
// she asks on a decision card (her page covers the tray).
// She is a Claude Code session (role supervisor, name Lysica) on one of the owner's accounts; this page talks to her
// through that session's prompt route and reads her through its hook events. The hub keeps her awake (ADR-008): while
// she is not running, the page says what the keeper is doing and offers "Try now" only when it is stuck and a try can help.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { DecisionCard, FleetEvent, FleetState, SessionInfo } from '@fleet/protocol';
import { ApiError, errorText, lysicaApi, named, notCounted, stillAsked, ui, useCommander, useLocal, useOnItsWay, type KeeperStatus, type LysicaManifest } from '../data/index.ts';
import { HerBrowser } from '../browser/index.ts';
import { AskedHere } from '../decisions/index.ts';
import { askedBy, asksItsFolder, Icon, PageLink, StateBadge, accountLabel, burst, navigate, stateWords, TrustButton, useFleet, useLost, useTick, YES_MS } from '../kit/index.ts';
import { UNDER_RULE } from './asked.ts';
import { Avatar, artUrl, usePreload } from './Avatar.tsx';
import { isPrompt, lastReplyId, LINE, newestId, refusedEvent, renumbered, stillPending, threadFrom, withoutToasted, withSent, withUnsent, type Pending } from './chat.ts';
import { Composer } from './Composer.tsx';
import { askHistory, canWake, DRIVE_ALL_TITLE, herStatus, HISTORY, historyView, keepCame, lineOff, markSeen, overOlderLog, settleHistory, speechBaseline, takesOrders, type History } from './her.ts';
import { StickerBook, Studio } from './Gallery.tsx';
import { LineOff, Notice } from './LineOff.tsx';
import { isNight, moodFor } from './mood.ts';
import { StandingRules } from './Rules.tsx';
import { Thread } from './Thread.tsx';
import { WorkerWishes } from './Workers.tsx';
import { useLysica, useManifest, useSame } from './useLysica.ts';
import { notReached, recorder, speaker, tell, useSaid, useVoice } from './talk.ts';
import { Recorder } from './voice.ts';

export function LysicaView() {
  const fleet = useFleet();
  const manifest = useManifest();
  usePreload(manifest);
  useTick(1000);
  const [hist, setHist] = useState<History | null>(null);
  const [known, setKnown] = useState(fleet.back);
  // The hub is back with an older log: what of hers is not in it goes before anything is drawn again, for its numbers are other events' now.
  if (known !== fleet.back) { setKnown(fleet.back); setHist((h) => (h && fleet.back ? overOlderLog(h, fleet.back, fleet.events) : h)); }
  const [retry, setRetry] = useState(0); // a trigger for "Try again" (the load's number is `loads`)
  const loads = useRef(0); // each load of her history has its number (History.gen)
  const load = useRef<string | null>(null); // the one on show: whose, and after which "Try again"
  const [pending, setPending] = useState<readonly Pending[]>([]);
  const sends = useRef(0); // each send's own id (Pending.id)
  const { looking } = useOnItsWay(LINE);
  const [toasted, setToasted] = useState<readonly number[]>([]); // the hub's records of refusals said in a toast, which the thread says no more
  const [tab, setTab] = useState<'chat' | 'studio' | 'stickers'>('chat');
  const [voiceOn, setVoiceOn] = useLocal('lysica.voice', true);
  const [lastTouch, setLastTouch] = useState(Date.now());
  const speaking = useSyncExternalStore(speaker.subscribe, speaker.getSpeaking);
  const voiceError = useSyncExternalStore(speaker.subscribe, speaker.getError);
  const recording = useSyncExternalStore(recorder.subscribe, recorder.getRecording);
  const { s, status, setStatus } = useLysica();
  const { name } = useCommander();
  const lost = useLost() !== null;
  const sid = s?.id ?? null;
  // The same list until one of hers comes or goes: what is made of it is not made anew at each event of another session.
  const live = useSame(fleet.events.filter((e) => e.sessionId === sid));
  // What a rule of the owner's let her do (H-10) is logged on the worker it was done to.
  const ruled = useSame(fleet.events.filter((e) => UNDER_RULE.has(e.kind))), names = useSame(ruled.map((e) => fleet.sessions.find((x) => x.id === e.sessionId)?.name));
  // Asked for once she is shown, at "Try again", and each time the hub is back: it greets with the newest events of the whole fleet
  // (hub fleet/hub.ts), and what she said meanwhile may be in none of them.
  useEffect(() => {
    const now = sid && `${sid} ${retry}`, again = now === load.current;
    load.current = now;
    if (!sid || (again && !fleet.connected)) return;
    const gen = again ? loads.current : ++loads.current;
    setHist((h) => askHistory(h, sid, gen));
    // Applied only for the session still shown (settleHistory); a request she moved off from is also aborted. One that
    // never answers fails after 15 s.
    const ctl = new AbortController();
    let moved = false;
    const timer = setTimeout(() => ctl.abort(), 15_000);
    void lysicaApi.events(sid, HISTORY, ctl.signal)
      .then((events) => { if (!moved) setHist((h) => settleHistory(h, sid, gen, { events })); })
      .catch(() => { if (!moved) setHist((h) => settleHistory(h, sid, gen, { failed: true })); })
      .finally(() => clearTimeout(timer));
    return () => { moved = true; clearTimeout(timer); ctl.abort(); };
  }, [sid, retry, fleet.connected]);
  // After the request, which notes how far the page had her words until then.
  useEffect(() => { if (sid) setHist((h) => keepCame(h, sid, live)); }, [live, sid]);
  const shown = historyView(hist, sid ?? '');
  useVoice();

  const items = useMemo(() => threadFrom([...shown.events, ...shown.came, ...live, ...ruled], (id) => names[ruled.findIndex((e) => e.sessionId === id)]), [shown.events, shown.came, live, ruled, names]);
  const lines = useMemo(() => withoutToasted(items, toasted), [items, toasted]);
  const back = shown.back ?? fleet.back; // the last time the hub's log went back, as her history or, before there is any, the greeting showed it
  // A message shows as "sending…" until her session says it received it, or that she read it inside a note of Fleet's.
  useEffect(() => { if (pending.length) setPending((p) => stillPending(renumbered(p, back), items)); }, [items]);
  // The record of what a toast said is not in that log: its number is another's by now.
  useEffect(() => { if (back) setToasted((x) => x.filter((id) => id <= back.to)); }, [back?.at]);
  // What a page before this one sent, or her dock, while it is not known whether she has it; her conversation may show it before the hub has said so.
  const others = useMemo(() => stillPending(renumbered(looking.filter((x) => !pending.some((p) => p.text === x.text))
    .map((x, k) => ({ id: -1 - k, text: x.text, after: x.after ?? Infinity, at: x.at })), back), items), [looking, pending, items, back?.at]);

  // She speaks each new reply that comes to the page by itself (never the ones that were there when her history loaded, nor one that only her
  // history brings, asked for again), from a baseline taken once per load of her history (speechBaseline).
  const lastId = lastReplyId(items);
  const lastLive = useMemo(() => lastReplyId(threadFrom(live)), [live]);
  const historyLast = useMemo(() => lastReplyId(threadFrom(shown.events)), [shown.events]);
  useEffect(() => { markSeen(lastId); }, [lastId]);
  // Once her history settled (loaded, or failed: she still speaks what comes next).
  useSaid(items, lastLive, {
    key: shown.key, from: speechBaseline(shown.load, historyLast, lastId), aloud: voiceOn && !!status?.gemini,
    onNew: (text) => { if (/\b(done|finished|shipped|listo|terminad)/i.test(text)) burst(); },
  });

  const lastHer = [...items].reverse().find((i) => i.kind === 'her');
  const turnStart = [...items].reverse().find(isPrompt)?.id ?? 0;
  const commanding = items.some((i) => i.kind === 'act' && i.id > turnStart && /^fleet_(spawn|send_prompt|wait|kill|handoff|answer_permission|interrupt)$/.test(i.tool));
  const now = Date.now();
  const mood = moodFor({
    state: s?.state ?? null, recording, speaking, commanding,
    lastReply: lastHer?.kind === 'her' ? lastHer.text : null, lastReplyAt: lastHer ? Date.parse(lastHer.at) : null,
    lastInteractionAt: lastTouch, now, hour: new Date(now).getHours(),
  });

  // Each send waits as its own entry (withSent: words read inside a note of Fleet's, sent again, take that one's place); one that fails
  // takes back only itself (withUnsent), and is said once, in its toast: the hub's record of it that its answer names is not shown here (withoutToasted).
  const say = async (text: string) => {
    const mine: Pending = { id: ++sends.current, text, after: Math.max(newestId(items), newestId(fleet.events)), at: Date.now() };
    setLastTouch(Date.now());
    setPending((p) => withSent(p, mine));
    try {
      // Read inside a note of Fleet's, it still waits to be sent as the owner's.
      if (await tell(sid, text) === 'resent') setPending((p) => p.filter((x) => x.id !== mine.id || x.read));
    } catch (e) {
      setPending((p) => withUnsent(p, mine.id));
      const record = e instanceof ApiError ? refusedEvent(e.body) : null; // every caller toasts what it throws
      if (record !== null) setToasted((x) => [...x, record]);
      throw e;
    }
  };
  const fail = (what: string, why?: string) => ui.toast('err', what, why);
  /** From the thread or the stickers: what does not go in is there again, not in her line. */
  const send = (text: string) => void say(text).catch((e) => fail(...notReached(e, false)));
  const workers = fleet.sessions.filter((x) => x.role === 'worker' && x.state !== 'exited');
  const asked = askedBy(fleet.cards);
  const asking = fleet.cards.filter((c) => c.state === 'open' && c.asker.sessionId === sid).length;
  const talk = useRef<HTMLElement>(null), had = useRef(0);
  // On a phone what she asks on a decision card moves the rest down as it comes: a line that is being written to her stays in sight, with its buttons.
  useLayoutEffect(() => {
    const at = document.activeElement;
    if (asking > had.current && talk.current?.contains(at)) (at!.closest('.lys-composer') ?? at!).scrollIntoView({ block: 'nearest' });
    had.current = asking;
  }, [asking]);
  const account = fleet.accounts.find((a) => a.id === s?.accountId);
  const node = fleet.nodes.find((n) => n.id === s?.nodeId);
  const busy = s?.state === 'busy' || s?.state === 'spawning', off = lineOff(s, lost, fleet);

  return (
    <div className={`lys${isNight(new Date().getHours()) ? ' night' : ''}`} data-testid="lysica-view" onPointerDown={() => { setLastTouch(Date.now()); speaker.unlock(); }} onKeyDown={() => speaker.unlock()}>
      {s && <AskedHere session={s.id} />}
      <section className="lys-stage" aria-label={name}>
        <div className="lys-sky" aria-hidden="true"><i className="lys-moon" /><i className="lys-stars" /><i className="lys-stars lys-stars-2" /></div>
        <Avatar manifest={manifest} mood={mood} speaker={speaker} recorder={recorder} size={320} testId="lys-avatar" />
        <div className="lys-name"><h1 data-testid="lys-name">{name}</h1><span>Commander of your fleet</span>
          <button className="pill lys-persona" onClick={() => ui.open({ kind: 'personas' })} title="Choose another commander, or make your own" aria-label="Change who commands" data-testid="lys-persona"><Icon name="user" /><span className="lys-persona-text">Change</span></button></div>
        <StatusLine s={s} keeper={status?.keeper ?? null} lost={lost} commanding={commanding} speaking={speaking} recording={recording} cards={fleet.cards} fleet={fleet} />
        {s && (
          <div className="lys-controls">
            <button className={`pill${voiceOn ? ' on' : ''}`} onClick={() => { speaker.unlock(); if (voiceOn) speaker.stop(); setVoiceOn(!voiceOn); }} disabled={!status?.gemini}
              title={status?.gemini ? 'Read her replies aloud' : 'Her voice needs GEMINI_API_KEY on the hub'} data-testid="lys-voice">
              <Icon name={voiceOn ? 'activity' : 'stop'} /> Voice {voiceOn ? 'on' : 'off'}
            </button>
            {speaking && <button className="pill" onClick={() => speaker.stop()} data-testid="lys-hush">Hush</button>}
            <button className="pill" onClick={() => navigate(`/session/${s.id}`)} title="Her own terminal"><Icon name="terminal" /> Terminal</button>
            <HerBrowser session={s} />
            <button className="pill" onClick={() => ui.open({
              kind: 'confirm', title: `Put ${name} to sleep?`, confirmLabel: 'Put her to sleep',
              body: 'Fleet keeps her awake. Put to sleep, she stops now and stays down until you wake her; her workers keep running.',
              onConfirm: () => lysicaApi.sleep(),
            })} disabled={lost} title="Stop her until you wake her" data-testid="lys-sleep"><Icon name="stop" /> Sleep</button>
          </div>
        )}
        {status && (
          <label className="switch-row lys-drive" title={named(DRIVE_ALL_TITLE)}>
            <input type="checkbox" className="switch" checked={!!status?.driveAll} disabled={lost} onChange={async (e) => {
              // Optimistic: the switch moves under the owner's finger; the hub's answer (or an error) settles it.
              const want = e.target.checked;
              const drive = (v: boolean) => setStatus((st) => (st ? { ...st, driveAll: v } : st));
              drive(want);
              try { drive((await lysicaApi.setDrive(want)).driveAll); } catch (err) { drive(!want); fail('The switch stays as it was', errorText(err)); }
            }} data-testid="lys-drive" />
            <span><b>{name} drives every worker</b><small className="muted">{status?.driveAll
              ? 'On: she can prompt, answer, type in, stop, kill and move any worker.'
              : 'Off: her prompts to workers wait for your approval.'}</small></span>
          </label>
        )}
        <StandingRules rules={fleet.rules} />
        <WorkerWishes lost={lost} />
        {voiceOn && voiceError && <p className="lys-host small lys-voice-hint" data-testid="lys-voice-hint">{voiceError}</p>}
        {s && <p className="lys-host muted small">on {node?.name ?? 'a computer'} · {accountLabel(account, 'an account')}{s.model ? ` · ${s.model}` : ''}</p>}
        {workers.length > 0 && (
          <div className="lys-legion" data-testid="lys-legion">
            <h3><Icon name="bot" /> Her legion <span className="count">{workers.length}</span></h3>
            {workers.slice(0, 8).map((w) => (
              <PageLink key={w.id} to={`/session/${encodeURIComponent(w.id)}`} className="lys-worker" title={w.name}><span className="ellipsis">{w.name}</span><StateBadge s={w} suggestions={fleet.suggestions.filter((x) => x.sessionId === w.id).length} online={fleet.nodes.some((n) => n.id === w.nodeId && n.online)} asks={asked.get(w.id) ?? null} /></PageLink>
            ))}
          </div>
        )}
      </section>

      <section ref={talk} className="lys-panel">
        {!s ? <Waking manifest={manifest} keeper={status?.keeper ?? null} allReported={status?.allReported ?? false} lost={lost} able={canWake(fleet.nodes, fleet.accounts)} /> : (
          <>
            <nav className="lys-tabs" role="tablist">
              {(['chat', 'studio', 'stickers'] as const).map((t) => (
                <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)} data-testid={`lys-tab-${t}`}>
                  {t === 'chat' ? 'Conversation' : t === 'studio' ? 'Studio' : 'Stickers'}
                </button>
              ))}
            </nav>
            {s.state === 'gate' && (
              <Notice>
                <Icon name="shield" />
                {asksItsFolder(s)
                  ? <><span>She is waiting at Claude Code's folder check for her base camp, <code>{s.cwd}</code>.</span>
                    <TrustButton key={s.id} answers={`let her into ${s.cwd}`} className="btn btn-primary btn-small" disabled={lost} yes={() => lysicaApi.trust(s.id)} failed={(e) => notCounted(e, stillAsked.trust(s), YES_MS)} data-testid="lys-trust">Let her in</TrustButton></>
                  : <><span>She needs you in her terminal{s.gate === 'other' ? '' : ` (${s.gate === 'trust' ? 'asks about another folder' : stateWords(s)})`}.</span>
                    <button className="btn btn-small" onClick={() => navigate(`/session/${s.id}`)}>Open her terminal</button></>}
              </Notice>
            )}
            {tab === 'chat' && <Thread key={s.id} items={lines} pending={[...others, ...pending]} session={s} history={shown.load} onRetry={() => setRetry((n) => n + 1)} manifest={manifest}
              hears={!!status?.gemini && Recorder.supported()} onResend={send} />}
            {tab === 'studio' && <Studio gemini={!!status?.gemini} onError={fail} />}
            {tab === 'stickers' && <StickerBook manifest={manifest} onSend={(t) => { setTab('chat'); send(t); }} />}
          </>
        )}
        {/* Not in either of the two: whoever is speaking or writing to her goes on when she is started again meanwhile. */}
        {tab === 'chat' && (
          <Composer onSend={say} onStop={() => { if (s) void lysicaApi.interrupt(s.id).catch((e) => fail('She was not stopped', errorText(e))); }} busy={busy} disabled={!s || lost || !takesOrders(s)} away={!s}
            why={off && <LineOff why={off.why} terminal={off.terminal ? s!.id : null} />}
            voice={!!status?.gemini} manifest={manifest} onError={fail} />
        )}
      </section>
    </div>
  );
}

function StatusLine({ s, keeper, lost, commanding, speaking, recording, cards, fleet }: { s: SessionInfo | null; keeper: KeeperStatus | null; lost: boolean; commanding: boolean; speaking: boolean; recording: boolean; cards: readonly DecisionCard[]; fleet: Pick<FleetState, 'accounts' | 'sessions'> }) {
  const { text, tone } = herStatus(s, { keeper, lost, reasoned: true, commanding, speaking, recording, hour: new Date().getHours(), cards, fleet });
  return <p className={`lys-status tone-${tone}`} role="status" data-testid="lys-status" data-state={s?.state ?? 'asleep'}><i className="dot" />{text}</p>;
}

/** While she is not running: what the keeper is doing, "Try now" when it is waiting or failed and a try can help (`able`), and
 *  "Start her afresh" when she keeps failing (her conversation is the owner's to give up). */
function Waking({ manifest, keeper, allReported, lost, able }: { manifest: LysicaManifest | null; keeper: KeeperStatus | null; allReported: boolean; lost: boolean; able: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stuck = keeper?.state === 'waiting';
  const asleep = keeper?.state === 'asleep';
  const tryNow = async (fresh = false) => {
    setBusy(true);
    setError(null);
    try { await (fresh ? lysicaApi.startFresh() : lysicaApi.wake()); burst(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  // She keeps failing, or waits for headroom on her computer: the owner may give up this conversation (the keeper never
  // does it on its own).
  // (Not while a computer is still reporting: a session of hers there could not be retired yet.)
  const failing = (stuck || !!keeper?.lastError) && !asleep && allReported;
  const afresh = () => ui.open({
    kind: 'confirm', title: named('Start Lysica afresh?'), confirmLabel: 'Start afresh',
    body: 'She starts a new conversation. The current one is not deleted: it stays on its computer, retired.',
    onConfirm: () => tryNow(true),
  });
  return (
    <div className="lys-wake" data-testid="lys-waking" data-keeper={keeper?.state ?? 'unknown'} style={manifest?.hero ? { backgroundImage: `linear-gradient(90deg, rgba(10,8,28,.96) 30%, rgba(10,8,28,.35)), url(${artUrl(manifest, manifest.hero)})` } : undefined}>
      <h2>{named(asleep ? 'Lysica is asleep' : stuck ? 'Lysica can’t wake yet' : 'Lysica is waking up')}</h2>
      {asleep ? <p data-testid="lys-keeper-reason">You put her to sleep. Fleet will not start her again until you wake her.</p> : stuck
        ? (keeper?.reason || keeper?.lastError) && <p className="callout" data-testid="lys-keeper-reason"><span>{keeper?.reason}{keeper?.lastError ? <><br /><span className="muted small">{keeper.lastError}</span></> : null}</span></p>
        : <p className="lys-waking-line"><i className="lys-spinner" aria-hidden="true" /> Fleet keeps her awake: she starts on the account with the most headroom and follows your accounts as they run out.</p>}
      <p className="muted small">She commands your Claude Code agents for you: starts workers on any of your computers, keeps an eye on them, answers what
        they ask and moves them when an account runs out. She can paint and look at pictures, search the web, and talk with you out loud.</p>
      {(asleep || ((stuck || error) && able)) && (
        <button className="btn btn-primary btn-glow btn-big" onClick={() => void tryNow()} disabled={busy || lost} data-testid="lys-wake-btn">
          <Icon name="sparkles" /> {busy ? 'Waking her…' : asleep ? 'Wake her' : 'Try now'}
        </button>
      )}
      {failing && <button className="btn" onClick={afresh} disabled={busy || lost} data-testid="lys-fresh-btn"><Icon name="refresh" /> Start her afresh</button>}
      {error && <div className="error" data-testid="lys-wake-error">{error}</div>}
    </div>
  );
}

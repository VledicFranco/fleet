// The conversation with Lysica, always beside the canvas (ADR-005, UX.md rule 10; app/Chat.tsx gives it its place): her name and
// what she is doing, the conversation itself, and behind its tabs her studio, her sticker book and she herself: her living
// avatar (mood, blinks, voice), who commands, her switches, the owner's standing rules and her legion of workers.
// She is a Claude Code session (role supervisor, name Lysica) on one of the owner's accounts; this page talks to her
// through that session's prompt route and reads her through its hook events. The hub keeps her awake (ADR-008): while
// she is not running, the page says what the keeper is doing and offers "Try now" only when it is stuck and a try can help.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { DecisionCard, FleetState, SessionInfo } from '@fleet/protocol';
import { ApiError, errorText, lysicaApi, named, notCounted, stillAsked, ui, useCommander, useLocal, useOnItsWay, type KeeperStatus, type LysicaManifest } from '../data/index.ts';
import { HerBrowserButton, HerBrowserView } from '../browser/index.ts';
import { AskedHere, type Stands } from '../decisions/index.ts';
import { askedBy, asksItsFolder, Icon, PageLink, StateBadge, accountLabel, burst, cameAnew, navigate, SECOND_TAP_MS, stateWords, TrustButton, useStill, useFleet, useLost, useQuestion, useRoute, useTick, YES_MS } from '../kit/index.ts';
import { UNDER_RULE } from './asked.ts';
import { Avatar, artUrl, usePreload } from './Avatar.tsx';
import { isPrompt, lastReplyId, LINE, newestId, plainText, refusedEvent, renumbered, stillPending, threadFrom, wanted, withoutToasted, withSent, withUnsent, type Pending, type ThreadItem } from './chat.ts';
import { Composer } from './Composer.tsx';
import { askHistory, canWake, DRIVE_ALL_TITLE, herStatus, HISTORY, historyView, keepCame, lineOff, markSeen, newestReply, overOlderLog, seenAtMost, seenReply, settleHistory, speechBaseline, takesOrders, type History } from './her.ts';
import { StickerBook, Studio } from './Gallery.tsx';
import { LineOff, Notice } from './LineOff.tsx';
import { isNight, moodFor } from './mood.ts';
import { StandingRules } from './Rules.tsx';
import { useInSight } from './sight.ts';
import { Asks, Thread } from './Thread.tsx';
import { useWorkerWishes, WorkerWishes } from './Workers.tsx';
import { useLysica, useManifest, useSame } from './useLysica.ts';
import { notReached, recorder, speaker, tell, useSaid, useVoice } from './talk.ts';
import { Recorder } from './voice.ts';

/**
 * Whether the owner can be taken to be at this page since her answer `id` came: it is on show, and (`acts`: where her conversation is beside the canvas, in sight
 * whether anybody looks or not) they pressed a key or the page since, with nothing over the conversation (`covered`): a tap on a page that lies over it
 * says nothing of what is under that page. A page left open on a desk marks nothing seen for the phone.
 */
function useOwnerAt(id: number | undefined, acts: boolean, covered: boolean): boolean {
  const [on, setOn] = useState(() => document.visibilityState !== 'hidden');
  const [acted, setActed] = useState<number | undefined>(undefined);
  useEffect(() => {
    const show = () => setOn(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', show);
    return () => document.removeEventListener('visibilitychange', show);
  }, []);
  useEffect(() => {
    if (id === undefined || !acts || covered) return undefined;
    const act = () => setActed(id);
    for (const what of ['keydown', 'pointerdown']) window.addEventListener(what, act, true);
    return () => { for (const what of ['keydown', 'pointerdown']) window.removeEventListener(what, act, true); };
  }, [id, acts, covered]);
  return on && (!acts || acted === id);
}

type Tab = 'chat' | 'studio' | 'stickers' | 'her';
/** The last one is called by her name: who she is, what she may do and who works for her. */
const TABS: readonly [Tab, string][] = [['chat', 'Conversation'], ['studio', 'Studio'], ['stickers', 'Stickers'], ['her', '']];

/** `asks`: what she asks (a decision card of hers, a permission) is answered here. Not where the conversation may be her line alone: there the tray answers it (app/App.tsx, mission/Mission.tsx).
 *  `beside`: the tray is in sight beside the conversation, which is not the page: the rule an answer offers stands there alone.
 *  `alone`: only her line is drawn (under the canvas, app/split.ts): it is the conversation's, whichever tab was open, it asks in two words, and what she
 *  answers while it is so stands over it, alone, until it is closed or answered (whoever asked from the map reads the answer and no more). A tap on it
 *  leads to her address, where the conversation is the page and the answer whole. */
export function LysicaView({ asks = true, beside = false, alone = false, covered = false }: {
  asks?: boolean; beside?: boolean; alone?: boolean; /** A page lies over all of it: she says nothing aloud from under it. */ covered?: boolean;
}) {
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
  const [chosen, setTab] = useState<Tab>('chat'), tab: Tab = alone ? 'chat' : chosen;
  /** What she is looking at is watched over the page it was opened on: it goes as the address does (browser/Pane.tsx closes it as it goes), and not
   *  with the tab its button is behind, which is not drawn where a question or a turned phone leaves her line alone. */
  const route = useRoute(), address = JSON.stringify(route), [came, setCame] = useState(address);
  // Her address leads to her line, however it is gone to (Y, her face, a link, what stands over her line): as the address becomes hers the conversation is the
  // tab again, in the same drawing, whichever she was last left on. At her address the tabs are the owner's, and Back to it finds the one they had open.
  if (came !== address) { setCame(address); if (route.name === 'lysica' && cameAnew()) setTab('chat'); }
  /** Her answer that came while only her line was drawn. */
  const [fresh, setFresh] = useState<{ id: number; at: number; text: string } | null>(null);
  /** The answer of hers that the words on their way answer: it gives way to them, and comes back when she did not take them. */
  const [answered, setAnswered] = useState<typeof fresh>(null);
  const [voiceOn, setVoiceOn] = useLocal('lysica.voice', true);
  const [lastTouch, setLastTouch] = useState(Date.now());
  const speaking = useSyncExternalStore(speaker.subscribe, speaker.getSpeaking);
  const voiceError = useSyncExternalStore(speaker.subscribe, speaker.getError);
  const recording = useSyncExternalStore(recorder.subscribe, recorder.getRecording);
  const { s, status, setStatus } = useLysica();
  const { name } = useCommander();
  const lost = useLost() !== null;
  const sid = s?.id ?? null;
  const question = useQuestion(s?.state === 'awaiting-permission' ? s : null);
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
  // What a page before this one sent, while it is not known whether she has it; her conversation may show it before the hub has said so.
  const others = useMemo(() => stillPending(renumbered(looking.filter((x) => !pending.some((p) => p.text === x.text))
    .map((x, k) => ({ id: -1 - k, text: x.text, after: x.after ?? Infinity, at: x.at })), back), items), [looking, pending, items, back?.at]);

  // She speaks each new reply that comes to the page by itself (never the ones that were there when her history loaded, nor one that only her
  // history brings, asked for again), from a baseline taken once per load of her history (speechBaseline).
  const lastId = lastReplyId(items);
  const lastLive = useMemo(() => lastReplyId(threadFrom(live)), [live]);
  const historyLast = useMemo(() => lastReplyId(threadFrom(shown.events)), [shown.events]);
  // Once her history settled (loaded, or failed: she still speaks what comes next).
  useSaid(items, lastLive, {
    key: shown.key, from: speechBaseline(shown.load, historyLast, lastId), aloud: voiceOn && !!status?.gemini && !covered,
    onNew: (text) => { if (alone) { setFresh({ id: lastLive, at: Date.now(), text }); setAnswered(null); } if (/\b(done|finished|shipped|listo|terminad)/i.test(text)) burst(); },
  });
  // In the open conversation it stands in its place among the rest; another commander's is not hers.
  useEffect(() => { if (!alone) { setFresh(null); setAnswered(null); } }, [alone]);
  useEffect(() => { setFresh(null); setAnswered(null); }, [sid]);
  // Under a page, or under the tray a phone opened over her line, nothing of hers is heard and she hears nothing: her voice stops and an open microphone is
  // shut, with what it took (no button of either is in sight there).
  useEffect(() => { if (covered) { speaker.stop(); recorder.cancel(); } }, [covered]);
  // An answer that came while no page was open, or while one lay over her line, stands over her line as the page shows it: the newest the owner has had in sight
  // on no device (her.ts, seenReply). In the open conversation it is in sight among the rest. Only what somebody asked for is laid over her line, as only that is
  // said: until this page holds what an answer answers, it is not known. And only a page the owner is at takes it for seen (useOwnerAt).
  const newest = newestReply(items.findLast((i): i is Extract<ThreadItem, { kind: 'her' }> => i.kind === 'her') ?? null, status, sid), tabNow = tab;
  const placed = newest && shown.load !== 'loading' ? items.some((i) => i.id < newest.id && isPrompt(i)) : false, wants = newest ? wanted(items, newest.id) : false;
  const looks = useOwnerAt(newest?.id, !alone, covered), among = !!newest && shown.load !== 'loading' && items.some((i) => i.kind === 'her' && i.id === newest.id);
  useEffect(() => { if (newest) seenAtMost(newest.id); }, [newest?.id]);
  useEffect(() => {
    // In the open conversation it is seen where it stands among the rest, whatever it answers; over her line only what this page can place.
    if (!newest || covered || !looks || (alone ? !placed : tabNow !== 'chat' || !among)) return;
    if (alone && newest.id > seenReply() && fresh?.id !== newest.id) {
      // What nobody asked for is not laid over her line: it is marked there (`unread`), and seen once the owner went to it by the mark, or closed that.
      if (!wants) return;
      setFresh({ id: newest.id, at: Date.now(), text: newest.text });
      setAnswered(null);
    }
    markSeen(newest.id);
  }, [newest?.id, alone, covered, tabNow, placed, wants, looks, among]);
  /** The mark the owner closed, or went by: no more on this page. Closed, it is seen on every device; gone by, where the conversation holds it. */
  const [closed, setClosed] = useState(0);
  /** Her newest answer, where only her line is drawn and it is not laid over it: one nobody asked for (to Fleet's note about outside events or idle workers), or
   *  one this page cannot place. Said in one line over hers, as the dot on her face said it. */
  const unread = alone && !covered && newest && shown.load !== 'loading' && !(placed && wants) && newest.id > Math.max(seenReply(), closed) ? newest : null;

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
  const say = async (text: string, begun = Date.now()) => {
    const mine: Pending = { id: ++sends.current, text, after: Math.max(newestId(items), newestId(fleet.events)), at: Date.now() };
    setLastTouch(Date.now());
    // What is answered was read. One that came while the owner was already speaking or writing was not: it stays.
    const about = fresh && fresh.at <= begun ? fresh : null;
    setAnswered(about);
    setPending((p) => withSent(p, mine));
    try {
      // Read inside a note of Fleet's, it still waits to be sent as the owner's.
      const told = await tell(sid, text);
      setFresh((now) => (now === about ? null : now));
      if (told === 'resent') setPending((p) => p.filter((x) => x.id !== mine.id || x.read));
    } catch (e) {
      setAnswered(null);
      setPending((p) => withUnsent(p, mine.id));
      const record = e instanceof ApiError ? refusedEvent(e.body) : null; // every caller toasts what it throws
      if (record !== null) setToasted((x) => [...x, record]);
      throw e;
    }
  };
  const over = fresh !== answered ? fresh : null;
  /** Over her line alone, where the conversation is not drawn: the owner's newest words for as long as she has not taken them, those of a page before this one too,
   *  under an answer of hers that stands there. Words she read inside a note of Fleet's are not on their way: that they wait to be sent as the owner's is said. */
  const going = alone ? [...others, ...pending].at(-1) : undefined;
  const fail = (what: string, why?: string) => ui.toast('err', what, why);
  /** From the thread or the stickers: what does not go in is there again, not in her line. */
  // One and the same at every drawing, so a line of the conversation is not drawn anew for it each second (Thread.tsx, `Line`).
  const sayNow = useRef(say);
  sayNow.current = say;
  const send = useCallback((text: string) => void sayNow.current(text).catch((e) => ui.toast('err', ...notReached(e, false))), [ui]);
  const workers = fleet.sessions.filter((x) => x.role === 'worker' && x.state !== 'exited');
  const asked = askedBy(fleet.cards);
  const [stands, setStands] = useState<Stands>({ keys: '', asks: null }), talk = useRef<HTMLElement>(null);
  const given = useInSight(talk, asks ? stands.keys : '');
  const wishes = useWorkerWishes(), waits = wishes.page?.offers.length ?? 0;
  const account = fleet.accounts.find((a) => a.id === s?.accountId);
  const node = fleet.nodes.find((n) => n.id === s?.nodeId);
  const busy = s?.state === 'busy' || s?.state === 'spawning', off = lineOff(s, lost, fleet);
  // Who commands and whether she drives every worker are the owner's to change whether she runs or not: behind her own tab, and while she is not there in its place.
  const persona = <button className="pill lys-persona" onClick={() => ui.open({ kind: 'personas' })} title="Choose another commander, or make your own" aria-label="Change who commands" data-testid="lys-persona"><Icon name="user" /> Change</button>;
  const drive = status && <Drive name={name} on={!!status.driveAll} lost={lost} set={async (want) => {
    // Optimistic: the switch moves under the owner's finger; the hub's answer (or an error) settles it.
    const set = (v: boolean) => setStatus((st) => (st ? { ...st, driveAll: v } : st));
    set(want);
    try { set((await lysicaApi.setDrive(want)).driveAll); } catch (err) { set(!want); fail('The switch stays as it was', errorText(err)); }
  }} />;

  return (
    <div className={`lys${isNight(new Date().getHours()) ? ' night' : ''}`} data-testid="lysica-view" data-tab={tab} onPointerDown={() => { setLastTouch(Date.now()); speaker.unlock(); }} onKeyDown={() => speaker.unlock()}>
      {asks && <AskedHere session={sid} one beside={beside} onStands={setStands} onAnswer={given} />}
      {/* All that is under what she asks: as one only where the conversation scrolls as one under it, and is then as high as the pane (pane.css). */}
      <div className="lys-rest">
        <header className="lys-top">
          <div className="lys-who">
            <h2 data-testid="lys-name">{name}</h2>
            <StatusLine s={s} keeper={status?.keeper ?? null} lost={lost} commanding={commanding} speaking={speaking} recording={recording} cards={fleet.cards} asks={asks ? stands.asks : null} fleet={fleet} />
          </div>
          {speaking && !alone && <button className="pill" onClick={() => speaker.stop()} data-testid="lys-hush">Hush</button>}
          {s && (
            <button className={`icon-btn lys-voice${voiceOn ? ' on' : ''}`} aria-pressed={voiceOn} onClick={() => { speaker.unlock(); if (voiceOn) speaker.stop(); setVoiceOn(!voiceOn); }} disabled={!status?.gemini}
              aria-label={`Voice ${voiceOn ? 'on' : 'off'}`} title={status?.gemini ? `She reads her replies aloud: ${voiceOn ? 'on' : 'off'}` : 'Her voice needs GEMINI_API_KEY on the hub'} data-testid="lys-voice">
              <Icon name={voiceOn ? 'activity' : 'stop'} />
            </button>
          )}
        </header>
        {s && (
          <nav className="lys-tabs" role="tablist">
            {TABS.map(([t, label]) => (
              <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)} data-testid={`lys-tab-${t}`}>{t === 'her' ? name : label}{t === 'her' && waits > 0 && <> <span className="count" title={`${waits} to confirm behind it, for workers that stand still`} data-testid="lys-tab-waits">{waits}<span className="sr"> to confirm</span></span></>}</button>
            ))}
          </nav>
        )}
        {s?.state === 'gate' && (
          <Notice covered={covered}>
            <Icon name="shield" />
            {asksItsFolder(s)
              ? <><span>She is waiting at Claude Code's folder check for her base camp, <code>{s.cwd}</code>.</span>
                <TrustButton key={s.id} answers={`let her into ${s.cwd}`} className="btn btn-primary btn-small" disabled={lost} yes={() => lysicaApi.trust(s.id)} failed={(e) => notCounted(e, stillAsked.trust(s), YES_MS)} data-testid="lys-trust">Let her in</TrustButton></>
              : <><span>She needs you in her terminal{s.gate === 'other' ? '' : ` (${s.gate === 'trust' ? 'asks about another folder' : stateWords(s)})`}.</span>
                <button className="btn btn-small" onClick={() => navigate(`/session/${s.id}`)}>Open her terminal</button></>}
          </Notice>
        )}
        <section ref={talk} className="lys-panel">
          {/* What she may do by herself stands while she sleeps too: a rule is taken back whether she is there or not. */}
          {!s ? <><Waking manifest={manifest} keeper={status?.keeper ?? null} allReported={status?.allReported ?? false} lost={lost} able={canWake(fleet.nodes, fleet.accounts)} brief={alone} /><div className="lys-away" data-testid="lys-away"><div className="lys-controls">{persona}</div>{drive}</div><StandingRules rules={fleet.rules} /><WorkerWishes lost={lost} wishes={wishes} /></> : (
            <>
              {tab === 'chat' && <Thread key={s.id} items={lines} pending={[...others, ...pending]} session={s} history={shown.load} whole={shown.whole} onRetry={() => setRetry((n) => n + 1)} manifest={manifest}
                hears={!!status?.gemini && Recorder.supported()} onResend={send} onSay={send} asks={asks} question={question} folded={alone} />}
              {tab === 'studio' && <Studio gemini={!!status?.gemini} onError={fail} />}
              {tab === 'stickers' && <StickerBook manifest={manifest} onSend={(t) => { setTab('chat'); send(t); }} />}
              {/* What she waits for, where another tab than her conversation is in sight: its answer is never a tab away, and one given is given on every tab. */}
              {tab !== 'chat' && asks && question && <Asks key={question.key} q={question} />}
              {tab === 'her' && (
                <div className="lys-shelf lys-stage" data-testid="lys-her">
                  <div className="lys-sky" aria-hidden="true"><i className="lys-stars" /><i className="lys-stars lys-stars-2" /></div>
                  <Avatar manifest={manifest} mood={mood} speaker={speaker} recorder={recorder} size={200} testId="lys-avatar" />
                  <div className="lys-controls">
                    {persona}
                    <button className="pill" onClick={() => navigate(`/session/${s.id}`)} title="Her own terminal"><Icon name="terminal" /> Terminal</button>
                    <HerBrowserButton session={s} />
                    <button className="pill" onClick={() => ui.open({
                      kind: 'confirm', title: `Put ${name} to sleep?`, confirmLabel: 'Put her to sleep',
                      body: 'Fleet keeps her awake. Put to sleep, she stops now and stays down until you wake her; her workers keep running.',
                      onConfirm: () => lysicaApi.sleep(),
                    })} disabled={lost} title="Stop her until you wake her" data-testid="lys-sleep"><Icon name="stop" /> Sleep</button>
                  </div>
                  {drive}
                  <StandingRules rules={fleet.rules} /><WorkerWishes lost={lost} wishes={wishes} />
                  <p className="lys-host muted small">on {node?.name ?? 'a computer'} · {accountLabel(account, 'an account')}{s.model ? ` · ${s.model}` : ''}</p>
                  {workers.length > 0 && (
                    <div className="lys-legion" data-testid="lys-legion">
                      <h3><Icon name="bot" /> Her legion <span className="count">{workers.length}</span></h3>
                      {workers.slice(0, 8).map((w) => (
                        <PageLink key={w.id} to={`/session/${encodeURIComponent(w.id)}`} className="lys-worker" title={w.name}><span className="ellipsis">{w.name}</span><StateBadge s={w} suggestions={fleet.suggestions.filter((x) => x.sessionId === w.id).length} online={fleet.nodes.some((n) => n.id === w.nodeId && n.online)} asks={asked.get(w.id) ?? null} /></PageLink>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
          {voiceOn && voiceError && <p className="lys-host small lys-voice-hint" data-testid="lys-voice-hint">{voiceError}</p>}
          {/* Not in either of the two: whoever is speaking or writing to her goes on when she is started again meanwhile. */}
          {alone && over && s && (
            <div className="lys-said" data-testid="lys-said" aria-live="polite">
              <button className="lys-said-text" onClick={() => navigate('/lysica')} title="Open the conversation">{plainText(over.text, (id) => [...(manifest?.stickers ?? []), ...(manifest?.animated ?? [])].find((x) => x.id === id)?.caption ?? id)}</button>
              {speaking && <button className="icon-btn" onClick={() => speaker.stop()} aria-label="Stop her voice" title="Hush" data-testid="lys-hush"><Icon name="stop" size={15} /></button>}
              <button className="icon-btn" onClick={() => { setFresh(null); speaker.stop(); }} aria-label="Close her answer" title="Close" data-testid="lys-said-close"><Icon name="x" size={15} /></button>
            </div>
          )}
          {unread && s && (
            <div className="lys-said lys-news" data-testid="lys-unread">
              <button className="lys-said-text" onClick={() => { if (among) markSeen(unread.id); setClosed(unread.id); navigate('/lysica'); }} title="Open the conversation"><i className="dot" aria-hidden="true" />New from {name}</button>
              <button className="icon-btn" onClick={() => { markSeen(unread.id); setClosed(unread.id); }} aria-label="Close: you have seen it" title="Close" data-testid="lys-unread-close"><Icon name="x" size={15} /></button>
            </div>
          )}
          {going && s && (going.read
            ? <div className="lys-said lys-going lys-fleets"><button className="lys-said-text" onClick={() => navigate('/lysica')} title="Open the conversation, where it is sent as yours" data-testid="lys-read-as-fleets-line"><Icon name="alert" size={14} /><span className="ellipsis">She read it as Fleet's, not as yours: {going.text}</span></button></div>
            : <div className="lys-said lys-going" role="status" data-testid="lys-going"><i className="lys-spinner" aria-hidden="true" /><span className="sr">On its way to her: </span><span className="ellipsis">{going.text}</span></div>)}
          {tab === 'chat' && (
            <Composer onSend={say} onStop={() => { if (s) void lysicaApi.interrupt(s.id).catch((e) => fail('She was not stopped', errorText(e))); }} busy={busy} disabled={!s || lost || !takesOrders(s)} away={!s} compact={alone}
              why={off && <LineOff why={off.why} terminal={off.terminal ? s!.id : null} />}
              voice={!!status?.gemini} manifest={manifest} onError={fail} />
          )}
        </section>
      </div>
      <HerBrowserView key={address} session={s} />
    </div>
  );
}

/** Whether she drives every worker. It gives her much, and stands where the page moves by itself (the conversation opens, a question folds it): like what
 *  asks, it takes no tap that was on its way as it came or moved (kit/moved.ts), and shows that. For longer than what asks: the tap that opened the
 *  conversation over it seems not to have counted, and is tapped again after half a second or more (measured: 450 and 600 ms after the first switched it
 *  on). Only a tap that would switch it on waits: off is the owner taking her power back, and is taken at once. */
function Drive({ name, on, lost, set }: { name: string; on: boolean; lost: boolean; set: (want: boolean) => Promise<void> }) {
  const { ref, held, takes } = useStill<HTMLLabelElement>('drive', SECOND_TAP_MS);
  return (
    <label ref={ref} className="switch-row lys-drive" title={named(DRIVE_ALL_TITLE)}>
      <input type="checkbox" className="switch" checked={on} disabled={lost} aria-disabled={(held && !on) || undefined} onChange={(e) => { if (!e.target.checked || takes()) void set(e.target.checked); }} data-testid="lys-drive" />
      <span><b>{name} drives every worker</b><small className="muted">{on
        ? 'On: she can prompt, answer, type in, stop, kill and move any worker.'
        : 'Off: her prompts to workers wait for your approval.'}</small></span>
    </label>
  );
}

function StatusLine({ s, keeper, lost, commanding, speaking, recording, cards, asks, fleet }: { s: SessionInfo | null; keeper: KeeperStatus | null; lost: boolean; commanding: boolean; speaking: boolean; recording: boolean; cards: readonly DecisionCard[]; asks: string | null; fleet: Pick<FleetState, 'accounts' | 'sessions'> }) {
  const { text, tone } = herStatus(s, { keeper, lost, reasoned: true, commanding, speaking, recording, hour: new Date().getHours(), cards, asks, fleet });
  return <p className={`lys-status tone-${tone}`} role="status" data-testid="lys-status" data-state={s?.state ?? 'asleep'}><i className="dot" />{text}</p>;
}

/** While she is not running: what the keeper is doing, "Try now" when it is waiting or failed and a try can help (`able`), and
 *  "Start her afresh" when she keeps failing (her conversation is the owner's to give up). */
function Waking({ manifest, keeper, allReported, lost, able, brief }: { manifest: LysicaManifest | null; keeper: KeeperStatus | null; allReported: boolean; lost: boolean; able: boolean; /** Her line alone under the canvas: why she cannot wake is said in one piece, with no title over it. */ brief: boolean }) {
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
  const why = stuck && !asleep && !!(keeper?.reason || keeper?.lastError);
  return (
    <div className="lys-wake" data-testid="lys-waking" data-keeper={keeper?.state ?? 'unknown'} style={manifest?.hero ? { backgroundImage: `linear-gradient(90deg, rgba(10,8,28,.96) 30%, rgba(10,8,28,.35)), url(${artUrl(manifest, manifest.hero)})` } : undefined}>
      {!(brief && why) && <h2 data-testid="lys-wake-title">{named(asleep ? 'Lysica is asleep' : stuck ? 'Lysica can’t wake yet' : 'Lysica is waking up')}</h2>}
      {asleep ? <p data-testid="lys-keeper-reason">You put her to sleep. Fleet will not start her again until you wake her.</p> : stuck
        ? why && <p className="callout" data-testid="lys-keeper-reason"><span>{brief && "Can't wake yet: "}{keeper?.reason}{keeper?.lastError ? <><br /><span className="muted small">{keeper.lastError}</span></> : null}</span></p>
        : <p className="lys-waking-line"><i className="lys-spinner" aria-hidden="true" /> Fleet keeps her awake: she starts on the account with the most headroom and follows your accounts as they run out.</p>}
      <p className="muted small lys-wake-about">She commands your Claude Code agents for you: starts workers on any of your computers, keeps an eye on them, answers what
        they ask and moves them when an account runs out. She can paint and look at pictures, search the web, and talk with you out loud.</p>
      {(asleep || ((stuck || error) && able)) && (
        <button className="btn btn-primary btn-glow btn-big" onClick={() => void tryNow()} disabled={busy || lost} data-testid="lys-wake-btn">
          <Icon name="sparkles" /> {busy ? 'Waking her…' : asleep ? 'Wake her' : 'Try now'}
        </button>
      )}
      {failing && <button className="btn lys-fresh" onClick={afresh} disabled={busy || lost} data-testid="lys-fresh-btn"><Icon name="refresh" /> Start her afresh</button>}
      {error && <div className="error" data-testid="lys-wake-error">{error}</div>}
    </div>
  );
}

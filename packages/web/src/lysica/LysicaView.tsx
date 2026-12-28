// The conversation with Lysica, always beside the canvas (ADR-005, UX.md rule 10; app/Chat.tsx gives it its place): her name and
// what she is doing, the conversation itself, and behind its tabs her studio, her sticker book and she herself: her living
// avatar (mood, blinks, voice), who commands, her switches, the owner's standing rules and her legion of workers.
// She is a Claude Code session (role supervisor, name Lysica) on one of the owner's accounts; this page talks to her
// through that session's prompt route and reads her through its hook events. The hub keeps her awake (ADR-008): while
// she is not running, the page says what the keeper is doing and offers "Try now" only when it is stuck and a try can help.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type MutableRefObject } from 'react';
import type { DecisionCard, FleetState, SessionInfo } from '@fleet/protocol';
import { ApiError, errorText, lysicaApi, named, notCounted, stillAsked, ui, useCommander, useLocal, useOnItsWay, type KeeperStatus, type LysicaManifest } from '../data/index.ts';
import { HerBrowserButton, HerBrowserView } from '../browser/index.ts';
import { AskedHere, type Stands } from '../decisions/index.ts';
import { AnswerButton, askedBy, asksItsFolder, Icon, PageLink, StateBadge, accountLabel, burst, cameAnew, navigate, SECOND_TAP_MS, stateWords, TrustButton, useStill, useFleet, useLost, useQuestion, useRoute, useTick, YES_MS } from '../kit/index.ts';
import { UNDER_RULE } from './asked.ts';
import { Avatar, artUrl, usePreload } from './Avatar.tsx';
import { isPrompt, lastReplyId, LINE, newestId, plainText, refusedEvent, renumbered, stillPending, threadFrom, withoutToasted, withSent, withUnsent, type Pending, type ThreadItem } from './chat.ts';
import { Composer } from './Composer.tsx';
import { canWake, DRIVE_ALL_TITLE, herStatus, lineOff, newestReply, seenAtMost, speechBaseline, takesOrders } from './her.ts';
import { StickerBook, Studio } from './Gallery.tsx';
import { LineOff, Notice } from './LineOff.tsx';
import { isNight, moodFor } from './mood.ts';
import { useOver } from './over.ts';
import { StandingRules } from './Rules.tsx';
import { useInSight } from './sight.ts';
import { Asks, Thread } from './Thread.tsx';
import { useHistory } from './useHistory.ts';
import { useWorkerWishes, WorkerWishes } from './Workers.tsx';
import { useLysica, useManifest, useSame } from './useLysica.ts';
import { notReached, recorder, speaker, tell, useSaid, useVoice } from './talk.ts';
import { Recorder } from './voice.ts';

/** A hub that restarts hears of her again once her computer is back: it gives that this long (hub fleet/keeper.ts, its grace after a start). */
const BACK_MS = 20_000;

type Tab = 'chat' | 'studio' | 'stickers' | 'her';
/** The last one is called by her name: who she is, what she may do and who works for her. */
const TABS: readonly [Tab, string][] = [['chat', 'Conversation'], ['studio', 'Studio'], ['stickers', 'Stickers'], ['her', '']];

/** `asks`: what she asks (a decision card of hers, a permission) is answered here. Not where the conversation may be her line alone: there the tray answers it (app/App.tsx, mission/Mission.tsx).
 *  `beside`: the tray is in sight beside the conversation, which is not the page: the rule an answer offers stands there alone.
 *  `alone`: only her line is drawn (under the canvas, app/split.ts): it is the conversation's, whichever tab was open, it asks in two words, and what she
 *  answers while it is so stands over it, alone, until it is closed or answered (whoever asked from the map reads the answer and no more): over.ts. A tap
 *  on it leads to her address, where the conversation is the page and the answer whole. `leads`: the same for who presses the line between the two, where her words have no line (app/Chat.tsx). */
export function LysicaView({ leads, asks = true, beside = false, alone = false, covered = false, behind = false }: {
  leads?: MutableRefObject<(() => void) | null>; asks?: boolean; beside?: boolean; alone?: boolean; /** A page lies over all of it: she says nothing aloud from under it. */ covered?: boolean; /** A dialog does: she goes on, and nothing of hers counts as seen. */ behind?: boolean;
}) {
  const fleet = useFleet();
  const manifest = useManifest();
  usePreload(manifest);
  useTick(1000);
  const [pending, setPending] = useState<readonly Pending[]>([]);
  const sends = useRef(0), sentShown = useRef(0); // each send's own id (Pending.id), and the newest the conversation has shown (reading.tsx, `shown`)
  const { looking } = useOnItsWay(LINE);
  const [toasted, setToasted] = useState<readonly number[]>([]); // the hub's records of refusals said in a toast, which the thread says no more
  const [chosen, setTab] = useState<Tab>('chat'), tab: Tab = alone ? 'chat' : chosen;
  /** What she is looking at is watched over the page it was opened on: it goes as the address does (browser/Pane.tsx closes it as it goes), and not
   *  with the tab its button is behind, which is not drawn where a question or a turned phone leaves her line alone. */
  const route = useRoute(), address = JSON.stringify(route), [came, setCame] = useState(address);
  // Her address leads to her line, however it is gone to (Y, her face, a link, what stands over her line): as the address becomes hers the conversation is the
  // tab again, in the same drawing, whichever she was last left on. At her address the tabs are the owner's, and Back to it finds the one they had open.
  if (came !== address) { setCame(address); if (route.name === 'lysica' && cameAnew()) setTab('chat'); }
  const [voiceOn, setVoiceOn] = useLocal('lysica.voice', true);
  const [lastTouch, setLastTouch] = useState(Date.now());
  const speaking = useSyncExternalStore(speaker.subscribe, speaker.getSpeaking);
  const voiceError = useSyncExternalStore(speaker.subscribe, speaker.getError);
  const recording = useSyncExternalStore(recorder.subscribe, recorder.getRecording);
  const { s, status, upTo, refresh, setStatus } = useLysica();
  const { name } = useCommander();
  const lost = useLost() !== null;
  const sid = s?.id ?? null;
  const question = useQuestion(s?.state === 'awaiting-permission' ? s : null);
  const { shown, live, again } = useHistory(sid);
  // What a rule of the owner's let her do (H-10) is logged on the worker it was done to.
  const ruled = useSame(fleet.events.filter((e) => UNDER_RULE.has(e.kind))), names = useSame(ruled.map((e) => fleet.sessions.find((x) => x.id === e.sessionId)?.name));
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
  // An answer that came while no page was open, or while one lay over her line, and what she said of ended work stand over her line as the page shows it: what the owner
  // has had in sight on no device (over.ts). Only what somebody asked for is laid there, as only that is said: until this page holds what an answer answers, it is not known. Any other is marked there in one line.
  const newest = newestReply(items.findLast((i): i is Extract<ThreadItem, { kind: 'her' }> => i.kind === 'her') ?? null, status, sid);
  const placed = !!newest && shown.load !== 'loading' && items.some((i) => i.id < newest.id && isPrompt(i));
  useEffect(() => { if (newest) seenAtMost(newest.id); }, [newest?.id]);
  // Gone for a moment and not put to sleep, as while the hub restarts, her conversation still counts as open: nothing comes over the line to go again. A page that opens in that moment never knew her, and may lay it.
  const now = Date.now(), there = useRef(-Infinity), isThere = !!s || (status?.keeper.state !== 'asleep' && now - there.current < BACK_MS);
  if (s) there.current = now;
  const over = useOver({ items, drawn: lines, newest, loaded: shown.load !== 'loading', placed, upTo, status, refresh, sid, log: back?.times ?? 0, alone, thread: tab === 'chat' && isThere, covered: covered || behind, greeted: fleet.greeted });
  const news = over.over.length > 0 ? 'said' : over.marked ? 'marked' : null;
  if (leads) leads.current = alone && news ? () => over.leads(news) : null;
  // Once her history settled (loaded, or failed: she still speaks what comes next).
  useSaid(items, lastLive, {
    key: shown.key, from: speechBaseline(shown.load, historyLast, lastId), aloud: voiceOn && !!status?.gemini && !covered,
    onNew: (text) => { over.came(lastLive, text); if (/\b(done|finished|shipped|listo|terminad)/i.test(text)) burst(); },
  });
  // Under a page, or under the tray a phone opened over her line, nothing of hers is heard and she hears nothing: her voice stops and an open microphone is
  // shut, with what it took (no button of either is in sight there).
  useEffect(() => { if (covered) { speaker.stop(); recorder.cancel(); } }, [covered]);

  const lastHer = [...items].reverse().find((i) => i.kind === 'her');
  const turnStart = [...items].reverse().find(isPrompt)?.id ?? 0;
  const commanding = items.some((i) => i.kind === 'act' && i.id > turnStart && /^fleet_(spawn|send_prompt|wait|kill|handoff|answer_permission|interrupt)$/.test(i.tool));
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
    // What is answered was read. What came while the owner was already speaking or writing was not: it stays.
    const about = over.answers(begun);
    setPending((p) => withSent(p, mine));
    try {
      // Read inside a note of Fleet's, it still waits to be sent as the owner's.
      const told = await tell(sid, text);
      about.taken();
      if (told === 'resent') setPending((p) => p.filter((x) => x.id !== mine.id || x.read));
    } catch (e) {
      about.failed();
      setPending((p) => withUnsent(p, mine.id));
      const record = e instanceof ApiError ? refusedEvent(e.body) : null; // every caller toasts what it throws
      if (record !== null) setToasted((x) => [...x, record]);
      throw e;
    }
  };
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
  const [stands, setStands] = useState<Stands>({ keys: '', asks: null }), talk = useRef<HTMLElement>(null), page = useRef<HTMLDivElement>(null);
  const given = useInSight(talk, asks ? stands.keys : '');
  // Under the canvas a question of hers stands over the conversation, and where that is low both scroll as one page (pane.css): what leads to her words, or to the owner's own, leads past it.
  useLayoutEffect(() => { if (!alone && over.led && page.current) page.current.scrollTop = page.current.scrollHeight; }, [alone]);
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
  const caption = (id: string) => [...(manifest?.stickers ?? []), ...(manifest?.animated ?? [])].find((x) => x.id === id)?.caption ?? id;
  /** What the buttons over her line answer: with one more there they are others (kit/moved.ts), for what was over it stands elsewhere now, and a tap on its way was meant for what stood here. */
  const laid = over.over.map((x) => x.id).join(' '), all = over.over.length + over.more;
  const words = <span ref={over.strip} className="lys-said-all" data-rest={all > 1 ? all - 1 : undefined}>{over.over.map((x) => <span key={x.id} className="lys-said-one" data-testid="lys-said-one">{plainText(x.text, caption)}</span>)}{over.more > 0 && <span className="lys-said-more" data-testid="lys-said-more">and {over.more} more</span>}
    {/* In the place of that one where the stylesheet leaves them three lines, and two of them stand there; where it leaves them one it counts by `data-rest` (pane.css). */}
    {all > 3 && <span className="lys-said-more few" data-testid="lys-said-few">and {all - 2} more</span>}</span>;

  /** Over her line; and in the open pane while she is not there, where there is no line, first of all (`first`): what brings her back stands under them, and never behind them. */
  const first = !s && !alone, said = over.over.length > 0 && (
    <div className={`lys-said${all > 1 ? ' several' : ''}`} style={{ '--lines': over.lines } as CSSProperties} data-testid="lys-said" aria-live="polite">
      {alone ? <AnswerButton answers={laid} className="lys-said-text" onClick={() => { over.leads('said'); navigate('/lysica'); }} title="Open the conversation">{words}</AnswerButton> : <div className="lys-said-text">{words}</div>}
      {speaking && alone && <button className="icon-btn" onClick={() => speaker.stop()} aria-label="Stop her voice" title="Hush" data-testid="lys-hush"><Icon name="stop" size={15} /></button>}
      <AnswerButton answers={laid} className="icon-btn" onClick={() => { over.close(); speaker.stop(); }} aria-label="Close her answer" title="Close" data-testid="lys-said-close"><Icon name="x" size={15} /></AnswerButton>
    </div>
  );

  return (
    <div className={`lys${isNight(new Date().getHours()) ? ' night' : ''}`} ref={page} data-testid="lysica-view" data-tab={tab} onPointerDown={() => { setLastTouch(Date.now()); speaker.unlock(); }} onKeyDown={() => speaker.unlock()}>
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
          {first && said}
          {/* What she may do by herself stands while she sleeps too: a rule is taken back whether she is there or not. */}
          {!s ? <><Waking manifest={manifest} keeper={status?.keeper ?? null} allReported={status?.allReported ?? false} lost={lost} able={canWake(fleet.nodes, fleet.accounts)} brief={alone} /><div className="lys-away" data-testid="lys-away"><div className="lys-controls">{persona}</div>{drive}</div><StandingRules rules={fleet.rules} /><WorkerWishes lost={lost} wishes={wishes} /></> : (
            <>
              {tab === 'chat' && <Thread key={s.id} items={over.whole} pending={[...others, ...pending]} session={s} history={shown.load} whole={shown.whole} onRetry={again} manifest={manifest}
                hears={!!status?.gemini && Recorder.supported()} onResend={send} onSay={send} asks={asks} question={question} folded={alone} shown={sentShown} unread={over.unread} opensAt={over.opensAt} led={over.led} watched={over.watched} onSight={over.onSight} />}
              {tab === 'studio' && <Studio gemini={!!status?.gemini} onError={fail} />}
              {tab === 'stickers' && <StickerBook manifest={manifest} onSend={(t) => { setTab('chat'); send(t); }} />}
              {/* What she waits for, where another tab than her conversation is in sight: its answer is never a tab away, and one given is given on every tab. */}
              {tab !== 'chat' && asks && question && <Asks key={question.key} q={question} sid={s.id} />}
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
          {!first && said}
          {over.marked && s && (
            <div className="lys-said lys-news" data-testid="lys-unread">
              <AnswerButton answers={String(over.marked.id)} className="lys-said-text" onClick={() => { over.leads('marked'); navigate('/lysica'); }} title="Open the conversation"><i className="dot" aria-hidden="true" />New from {name}</AnswerButton>
              <AnswerButton answers={String(over.marked.id)} className="icon-btn" onClick={over.unmark} aria-label="Close: you have seen it" title="Close" data-testid="lys-unread-close"><Icon name="x" size={15} /></AnswerButton>
            </div>
          )}
          {going && s && (going.read
            ? <div className="lys-said lys-going lys-fleets"><button className="lys-said-text" onClick={() => { over.leads('sent'); navigate('/lysica'); }} title="Open the conversation, where it is sent as yours" data-testid="lys-read-as-fleets-line"><Icon name="alert" size={14} /><span className="ellipsis">She read it as Fleet's, not as yours: {going.text}</span></button></div>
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

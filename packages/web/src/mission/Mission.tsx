// Mission control, the page itself (ADR-017, UX.md rules 1 and 13): the canvas over the whole screen, and on it only what
// must stay in reach wherever the canvas is: the state of everything in one line, what needs the owner (while no panel is
// open) and the camera. The conversation with Lysica stands beside it, or under it on a phone (app/Chat.tsx), and every other
// page is a panel over it (app/Panel.tsx); the canvas keeps clear of the conversation and of a narrow panel.
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type MutableRefObject } from 'react';
import type { TaskInfo } from '@fleet/protocol';
import { useCommander, useLocal } from '../data/index.ts';
import { answerWaits, askedBy, closePanel, navigate, sessionPath, taskPath, useFleet, useFull, useLost, useMedia, useNotRead, usePageShown, useRead, useSteady, useTick, type Tone } from '../kit/index.ts';
import { calm, Decisions, decisions, people, waitingCount, wrongWith } from '../decisions/index.ts';
import { ChooseCommander, LysicaFace, useLysica } from '../lysica/index.ts';
import { Week } from '../measure/index.ts';
import { mend, openLink, press } from '../plugins/index.ts';
import { useWorkstreams } from '../workstreams/index.ts';
import { Canvas, type CanvasHandle } from './Canvas.tsx';
import { arrange, type Memory, type Room, type Shape } from './layout.ts';
import { useTasksDrawn } from './ended.ts';
import { useMoves } from './moves.ts';
import { countTones, isCounted, liveOf, onAccount, sceneOf, tiesOf } from './scene.ts';
import { usePlaces } from './places.ts';
import { NoComputers, Onboarding } from './Setup.tsx';
import { bring, OpenTask } from './ask.ts';
import { rightRoom, useDrawn, useLacks, useSheet, type WordsRoom } from './sheet.ts';
import { Controls, Status } from './Status.tsx';

/** What the page's own controls cover, in pixels: the stylesheet draws them to it (mission.css, app.css). */
const BAR = 64, EDGE = 20, TRAY = 352, SIDE_PANEL = 456;
/** In a low window the count of what waits and the camera's button stand on one last line over the conversation (mission.css): the canvas ends above it. */
const LAST = 68;
/** Over the conversation under the canvas, with no sheet between: the owner's week, one line of 13 px (measure/measure.css), and a little over it. With her line alone, while she cannot wake, that leaves the canvas what the dock left it (88 px): ten less and a small phone's map no longer fits (layout.ts, viewOf). */
const OVER = 17;
/** Where a finger finds the line her conversation is dragged by, over it (app/shell.css): a first step, with buttons down to its foot, ends over that. The map ends OVER
 *  it and gives a finger the last 9 px of what it shows right at its end. */
const FOUND = 27;

export type Cover = 'none' | 'side' | 'all';
export interface MissionHandle { fit(): void; next(): void; zoom(by: 'in' | 'out'): void }

/** `chat`: what the conversation with Lysica takes of the page, at its right or at its foot (app/split.ts, `room`). `narrow`: the canvas it leaves is no wider than a phone's. `herAsks`: what she asks is answered there, not in the tray. `herShows`: the keys of what stands there of it (decisions/AskedHere.tsx, `Stands`).
 *  `herGone`: her conversation could not be drawn: all she asks, her folder question too, is the tray's. `onLacks`: what the folded sheet lacks for its answers, and `chatOwn`: what the conversation would take of the foot with nothing held back for a question, and `chatWould`: for the sheet to fill, what its question would lack over a conversation opened under it (mission/sheet.ts). `chatWords`: what her words over her line may have under it. `onTray`: told whether the tray stands open: where the conversation is under the canvas, the tray then lies over it. `onCard`: whether a decision card is drawn on the folded sheet (decisions/Decisions.tsx). */
export const Mission = forwardRef<MissionHandle, { cover: Cover; dialog: boolean; chat: { right: number; bottom: number }; narrow: boolean; herAsks: boolean; herShows: string; herGone?: boolean; chatOwn?: number | null; chatWould?: MutableRefObject<((foot: number) => number) | null>; chatWords?: MutableRefObject<WordsRoom>; onLacks?: (px: number | null, anew?: boolean) => void; onTray?: (open: boolean) => void; onCard?: (drawn: boolean) => void }>(function Mission({ cover, dialog, chat, narrow, herAsks, herShows, herGone = false, chatOwn = null, chatWould, chatWords, onLacks, onTray, onCard }, ref) {
  const fleet = useFleet();
  const lost = useLost();
  useTick(30_000);
  const low = useMedia('(max-height: 480px) and (min-aspect-ratio: 1/1)');
  const shape: Shape = useMedia('(max-aspect-ratio: 1/1)') ? 'tall' : low ? 'low' : 'wide';
  const small = useMedia('(max-width: 1000px)');
  // Where the tray opens over the whole canvas (a small screen, a low one) it is closed as the page opens; beside the canvas it is as the owner left it.
  const sheets = small || low;
  const canvas = useRef<CanvasHandle>(null);
  // The button for it is not on a small screen (mission.css): nor is the mode, or nobody could leave it.
  const roomy = !narrow && shape !== 'low';
  const [moving, setArranging] = useState(false);
  const arranging = moving && roomy;
  useEffect(() => { if (!roomy) setArranging(false); }, [roomy]);
  useEffect(() => {
    if (!arranging) return;
    const done = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) setArranging(false); };
    window.addEventListener('keydown', done);
    return () => window.removeEventListener('keydown', done);
  }, [arranging]);
  const [trayOpen, setTrayOpen] = useLocal('tray', true);
  const [sheetOpen, setSheetOpen] = useState(false);
  const face = useMemo(() => <LysicaFace />, []);
  const first = useRef<HTMLDivElement>(null);
  const firstHeight = useDrawn<number>(() => first.current?.offsetHeight ?? 0, 0);

  const { sessions, suggestions: waits, accounts, nodes, hub, plugins, domains, cards, offers } = fleet;
  const suggestions = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of waits) m.set(x.sessionId, (m.get(x.sessionId) ?? 0) + 1);
    return m;
  }, [waits]);
  const { status } = useLysica();
  const live = useMemo(() => liveOf(sessions, nodes, status?.retired), [sessions, nodes, status?.retired]);
  // A session that asked the owner by a decision card waits on the map while it is open (H-9).
  const asks = useMemo(() => ({ asks: askedBy(cards), answerWaits: answerWaits(cards) }), [cards]);
  const full = useFull(), read = useRead(), notRead = useNotRead(nodes);
  // A panel on a small screen takes all of it.
  const hidden = cover === 'all' || (cover === 'side' && small);
  const [far, setFar] = useState(false);
  const shown = usePageShown(), seen = shown && !hidden && !dialog && !far;
  const moves = useMoves(sessions, seen);
  const [tidied, tidy] = useReducer((n: number) => n + 1, 0);
  const { tasks, look, known: tasksKnown } = useTasksDrawn(tidied, shown);
  const workstreams = useWorkstreams();
  const zones = useMemo(() => sceneOf({ nodes, accounts, hub: hub ?? null, plugins, tasks, workstreams, suggestions, domains, ...asks, ...live, full, moves, compact: shape !== 'wide' }), [nodes, accounts, hub, plugins, tasks, workstreams, suggestions, domains, asks, live, full, moves, shape]);
  const ties = useMemo(() => tiesOf(zones, live.her, moves), [zones, live.her, moves]);
  const herAccount = useMemo(() => live.her && onAccount(live.her, accounts, moves, nodes), [live.her, accounts, moves, nodes]);

  // What ended leaves a hole, so that nothing moves under the owner's eyes. The holes are closed when they look elsewhere
  // (a page opened over the canvas, another tab) or ask for everything again.
  useEffect(() => { if (cover !== 'none') tidy(); }, [cover]);
  useEffect(() => { if (!shown) tidy(); }, [shown]);
  const memory = useMemo<Record<Shape, Memory>>(() => ({ wide: new Map(), tall: new Map(), low: new Map() }), [tidied, look]);
  const { origins, arranged, place, reset } = usePlaces(shape, zones);
  const placed = useMemo(() => arrange(zones, shape, memory[shape], origins), [zones, shape, origins, memory]);

  const online = useMemo(() => new Set(nodes.filter((n) => n.online).map((n) => n.id)), [nodes]);
  const commander = useCommander();
  // A limit ends by the clock alone, with no word from the hub (kit/usage.ts): the page draws again every 30 s, and the cards with each new minute.
  const minute = Math.floor(Date.now() / 60_000);
  // Fleet's own words on a card say the commander's name: kept by the name she goes by.
  const items = useMemo(() => decisions({
    online, sessions: [...live.hers, ...live.work], everyone: sessions, logins: live.logins, suggestions, tasks, accounts, plugins, cards, offers,
  }), [online, live, sessions, suggestions, tasks, accounts, plugins, cards, offers, commander.name, minute]);
  // Her folder question is answered in her conversation, and where that has the room (`herAsks`) the permission she waits for is too, and of her decision cards the one
  // that stands there (`herShows`: one at a time, H-21; while she sleeps, of what any session of hers asked): counted with the rest, and not asked a second time in the
  // tray. One that waits behind it is the tray's until it has its turn there: it can be answered before, and none is in neither place.
  const there = herShows.split('\n');
  const inPane = herGone ? [] : items.filter((d) => (d.kind === 'card' && there.includes(d.key)) || ((d.kind === 'trust' || (herAsks && d.kind === 'permission')) && d.sessionId !== undefined && d.sessionId === live.her?.id));
  const inTray = inPane.length ? items.filter((d) => !inPane.includes(d)) : items;
  // What stands in her conversation is hers to be found at, whichever session of hers asked it.
  const sheAsks = inPane.length > 0 || items.some((d) => d.sessionId !== undefined && d.sessionId === live.her?.id);
  const waiting = waitingCount(items, plugins);
  // People who wrote are no decision (H-22): counted nowhere, and one line of the tray, its last.
  const wrote = useMemo(() => people(plugins), [plugins]);
  // Where no amber count stands the page says that no decision waits, or which computer is full or offline; nothing while the hub is away, or has not itself said
  // that it told all that waits (`told`: a clock that ends the wait for its greeting is no such word). That a computer is offline is that word's own; what comes by
  // a request of the page's must be the hub's answer first: the reading must name a computer for saying that it is full, and name every one that answers, with
  // the tasks known (of which one may wait for the owner's yes), for saying that no decision waits. One that a reading leaves out though it has been linked for longer than
  // a report may take is named as not read, so that this place is not empty for good with nothing to say why.
  const heard = fleet.connected && fleet.told && lost === null;
  const computers = useMemo(() => nodes.map((n) => ({ id: n.id, name: n.name, online: n.online, full: read.has(n.id) ? full.has(n.id) : null, notRead: notRead.has(n.id) })), [nodes, full, read, notRead]);
  const says = useMemo(() => calm({ heard, tasks: tasksKnown, waiting, computers }), [heard, tasksKnown, waiting, computers]);
  const counts = useMemo(() => ({ ...countTones(zones), 'needs-you': waiting }), [zones, waiting]);

  const at = useRef<Partial<Record<Tone, string>>>({});
  const next = useCallback((tone: Tone) => {
    const ids = [...(sheAsks && tone === 'needs-you' ? ['lysica'] : []), ...zones.flatMap((z) => z.cards.filter((c) => c.tone === tone && isCounted(c)).map((c) => c.id))];
    // On a phone the count opens the tray (H-22): all that waits is answered there, and the map stays where it was. Under a side panel no tray stands: there the
    // count goes over the map, as at a desk, and the panel closes for the tray only where the map has nothing of what is counted. What is asked in her
    // conversation alone has no tray, and the people who wrote are not what is counted: the map goes to her.
    if (tone === 'needs-you' && inTray.length && (cover === 'none' ? sheets || !ids.length : !ids.length)) {
      if (cover !== 'none') closePanel();
      (sheets ? setSheetOpen : setTrayOpen)(true);
      return;
    }
    if (!ids.length) return;
    const id = ids[(ids.indexOf(at.current[tone] ?? '') + 1) % ids.length];
    at.current[tone] = id;
    canvas.current?.show(id);
  }, [zones, sheAsks, setTrayOpen, sheets, inTray.length, cover]);
  // The line that names a computer (calm.ts) goes to it, and to the next of them: a name that is cut there stands whole on the map.
  const amiss = useMemo(() => { const is = wrongWith(computers); return [...is.full, ...is.offline, ...is.unread].map((c) => `n:${c.id}`); }, [computers]);
  const named = useRef('');
  const where = useCallback(() => { canvas.current?.show(named.current = amiss[(amiss.indexOf(named.current) + 1) % amiss.length]); }, [amiss]);
  const fit = useCallback(() => { tidy(); canvas.current?.fit(); }, []);
  // The keys move the camera only while its canvas can be seen.
  useImperativeHandle(ref, () => ({
    fit: () => { if (!hidden) fit(); }, zoom: (by) => { if (!hidden) canvas.current?.zoom(by); }, next: () => { if (!hidden) next('needs-you'); },
  }), [fit, next, hidden]);

  // Who commands is asked first, before a computer or an account: nobody chose yet (V-10).
  const setup = commander.loaded && commander.chosen === null ? <ChooseCommander />
    : nodes.length === 0 ? <NoComputers /> : accounts.length === 0 ? <Onboarding nodes={nodes} /> : null;
  // A first step asks the owner something itself: beside it the page does not say that no decision waits, nor before it knows whether there is one.
  const calmly = setup || !commander.loaded ? null : says;
  // A task that waits for the owner's yes is answered in the tray, which may be closed, or not there under a side panel.
  const foot = useRef<HTMLDivElement>(null);
  const [asked, setAsked] = useState<string | null>(null);
  const openTask = useCallback((t: TaskInfo) => {
    const d = inTray.find((x) => x.taskId === t.id);
    if (!d) { navigate(t.sessionId && sessions.some((s) => s.id === t.sessionId) ? sessionPath(t.sessionId) : taskPath(t.id)); return; }
    if (cover !== 'none') closePanel();
    (sheets ? setSheetOpen : setTrayOpen)(true);
    setAsked(d.key);
  }, [inTray, sessions, cover, sheets, setTrayOpen]);
  useLayoutEffect(() => {
    if (asked === null || cover !== 'none') return;
    bring(foot.current, asked);
    setAsked(null);
  }, [asked, cover]);

  // As long as the tray's last card stays, so does its room: the canvas moves once, also when the next question comes right after.
  const asking = useSteady(inTray.length || wrote ? ['tray'] : [], String, 1).length > 0, tray = asking && cover === 'none';
  const open = sheets ? sheetOpen : trayOpen;
  // The sheet folds as the tray empties: the next question never comes opened over her line, where it would shut what the owner is saying to her.
  useEffect(() => { if (!asking) setSheetOpen(false); }, [asking]);
  // Told before anything is drawn: her conversation is there again in the same drawing as the tray folds, never a frame later with nothing at the page's
  // foot. The tray itself says whether it stands there: its last card's moment is counted by the tray, and a clock of the page's own ends before or after it.
  const [stands, setStands] = useState(false), over = stands && open && cover === 'none';
  useLayoutEffect(() => { onTray?.(over); }, [over]);
  useEffect(() => () => onTray?.(false), []);
  // On a low screen a sheet would take what is left of the canvas: there the tray is its count until it is opened.
  const sheet = small && !low;
  const sheetHigh = useSheet(foot, asking && sheet, tray && sheet && !open, BAR + chat.bottom);
  useLacks(foot, asking && sheet, tray && sheet && !open, chatOwn, onLacks, chatWould, chatWords);
  // The open tray stands at the conversation's left, or at the window's edge where that is under the canvas.
  const beside = tray && !small && open ? TRAY : 0;
  const now: Pick<Room, 'top' | 'right' | 'bottom' | 'left'> = {
    top: BAR + (setup ? firstHeight + EDGE : 0), left: EDGE,
    right: rightRoom(cover === 'side' && !small ? SIDE_PANEL : beside, chat.right, EDGE),
    bottom: (shape === 'low' ? LAST : chat.bottom && !tray ? OVER : EDGE) + chat.bottom + (tray ? sheetHigh : 0),
  };
  // Under a panel that covers it all the canvas keeps its view: it is where the owner left it when they come back.
  const covered = useRef(now);
  if (!hidden) covered.current = now;

  if (!fleet.loaded) return <div className="center muted" role="status">Loading…</div>;
  const page = (
    <div className={`mission cover-${cover}`} data-shape={shape} data-lost={lost !== null} {...(cover === 'all' ? { inert: '' } : null)}>
      <Canvas ref={canvas} zones={zones} placed={placed} shape={shape} face={face} herAccount={herAccount} ties={ties} seen={seen} onFar={setFar} covered={covered.current} lost={lost} arranging={arranging}
        onPlace={place} />
      <Status counts={counts} calm={calmly} lost={lost} connected={fleet.connected} onNext={next} onWhere={amiss.length ? where : undefined} />
      {setup && cover === 'none' && <div ref={first} className="mission-setup" data-testid="mission-setup" style={{ '--foot': `${now.bottom + (shape !== 'low' && chat.bottom && !tray ? FOUND - OVER : 0)}px`, '--beside': `${now.right}px` } as CSSProperties}>{setup}</div>}
      {/* On a small screen the first step takes their place, and nothing on the canvas is worth a closer look yet. */}
      {!hidden && !(setup && small) && (
        <Controls onFit={fit} onZoom={(by) => canvas.current?.zoom(by)} arranging={arranging} arranged={arranged}
          onArrange={() => setArranging((v) => !v)} onReset={reset} />
      )}
      <div ref={foot} className="mission-foot">
        {cover === 'none' && <Decisions items={inTray} count={waiting - inPane.length} elsewhere={inPane.length > 0} calm={calmly} people={wrote} lost={lost !== null} greeted={fleet.greeted} returns={fleet.returns} glanced={fleet.glanced} sheet={sheet} open={open} onOpen={sheets ? setSheetOpen : setTrayOpen} onStands={setStands} onCard={onCard} plugins={{ press, mend, openLink }} />}
      </div>
      {cover === 'none' && !setup && <Week beside={chat.right} />}
    </div>
  );
  return <OpenTask.Provider value={openTask}>{page}</OpenTask.Provider>;
});

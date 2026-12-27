// Mission control, the page itself (ADR-017, UX.md rules 1 and 13): the canvas over the whole screen, and on it only what
// must stay in reach wherever the canvas is: the state of everything in one line, what needs the owner (while no panel is
// open), the line to talk to Lysica, and the camera. Every other page is a panel over it (app/Panel.tsx); the canvas makes
// room for a narrow one.
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties } from 'react';
import type { TaskInfo } from '@fleet/protocol';
import { useCommander, useLocal } from '../data/index.ts';
import { answerWaits, askedBy, closePanel, navigate, sessionPath, useActiveTasks, useFleet, useFull, useLost, useMedia, useSteady, useTick, type Tone } from '../kit/index.ts';
import { Decisions, decisions, waitingCount } from '../decisions/index.ts';
import { ChooseCommander, Dock, LysicaFace, useLysica } from '../lysica/index.ts';
import { Week } from '../measure/index.ts';
import { mend, openLink, press } from '../plugins/index.ts';
import { Canvas, type CanvasHandle } from './Canvas.tsx';
import { arrange, type Memory, type Room, type Shape } from './layout.ts';
import { useMoves, usePageShown } from './moves.ts';
import { countTones, liveOf, onAccount, sceneOf, tiesOf } from './scene.ts';
import { usePlaces } from './places.ts';
import { NoComputers, Onboarding } from './Setup.tsx';
import { bring, OpenTask } from './ask.ts';
import { useDockMore, useDrawn, useSheet } from './sheet.ts';
import { Controls, Status } from './Status.tsx';

/** What the page's own controls cover, in pixels: the stylesheet draws them to it (mission.css, app.css). */
const BAR = 64, DOCK = 88, EDGE = 20, TRAY = 368, SIDE_PANEL = 472;

export type Cover = 'none' | 'side' | 'all';
export interface MissionHandle { fit(): void; next(): void; zoom(by: 'in' | 'out'): void }

export const Mission = forwardRef<MissionHandle, { cover: Cover; dialog: boolean; dock: boolean }>(function Mission({ cover, dialog, dock }, ref) {
  const fleet = useFleet();
  const tasks = useActiveTasks();
  const lost = useLost();
  useTick(30_000);
  const low = useMedia('(max-height: 480px) and (min-aspect-ratio: 1/1)');
  const shape: Shape = useMedia('(max-aspect-ratio: 1/1)') ? 'tall' : low ? 'low' : 'wide';
  const small = useMedia('(max-width: 1000px)');
  const canvas = useRef<CanvasHandle>(null);
  // The button for it is not on a small screen (mission.css): nor is the mode, or nobody could leave it.
  const roomy = useMedia('(min-width: 701px)') && shape !== 'low';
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
  const full = useFull();
  // A panel on a small screen takes all of it.
  const hidden = cover === 'all' || (cover === 'side' && small);
  const [far, setFar] = useState(false);
  const shown = usePageShown(), seen = shown && !hidden && !dialog && !far;
  const moves = useMoves(sessions, seen);
  const zones = useMemo(() => sceneOf({ nodes, accounts, hub: hub ?? null, plugins, tasks, suggestions, domains, ...asks, ...live, full, moves, compact: shape !== 'wide' }), [nodes, accounts, hub, plugins, tasks, suggestions, domains, asks, live, full, moves, shape]);
  const ties = useMemo(() => tiesOf(zones, live.her, moves), [zones, live.her, moves]);
  const herAccount = useMemo(() => live.her && onAccount(live.her, accounts, moves, nodes), [live.her, accounts, moves, nodes]);

  // What ended leaves a hole, so that nothing moves under the owner's eyes. The holes are closed when they look elsewhere
  // (a page opened over the canvas, another tab) or ask for everything again.
  const [tidied, tidy] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { if (cover !== 'none') tidy(); }, [cover]);
  useEffect(() => { if (!shown) tidy(); }, [shown]);
  const memory = useMemo<Record<Shape, Memory>>(() => ({ wide: new Map(), tall: new Map(), low: new Map() }), [tidied]);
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
  // Her folder question is answered beside her name, in the dock: it is counted with the rest, and not asked a second time in the tray.
  const inDock = items.find((d) => d.kind === 'trust' && d.sessionId === live.her?.id);
  const inTray = inDock ? items.filter((d) => d !== inDock) : items;
  const sheAsks = items.some((d) => d.sessionId !== undefined && d.sessionId === live.her?.id);
  const waiting = waitingCount(items, plugins);
  const counts = useMemo(() => ({ ...countTones(zones), 'needs-you': waiting }), [zones, waiting]);

  const at = useRef<Partial<Record<Tone, string>>>({});
  const next = useCallback((tone: Tone) => {
    const ids = [...(sheAsks && tone === 'needs-you' ? ['lysica'] : []), ...zones.flatMap((z) => z.cards.filter((c) => c.tone === tone && c.kind !== 'invite').map((c) => c.id))];
    if (!ids.length) { if (tone === 'needs-you') { setTrayOpen(true); setSheetOpen(true); } return; }
    const id = ids[(ids.indexOf(at.current[tone] ?? '') + 1) % ids.length];
    at.current[tone] = id;
    canvas.current?.show(id);
  }, [zones, sheAsks, setTrayOpen]);
  const fit = useCallback(() => { tidy(); canvas.current?.fit(); }, []);
  // The keys move the camera only while its canvas can be seen.
  useImperativeHandle(ref, () => ({
    fit: () => { if (!hidden) fit(); }, zoom: (by) => { if (!hidden) canvas.current?.zoom(by); }, next: () => { if (!hidden) next('needs-you'); },
  }), [fit, next, hidden]);

  // Who commands is asked first, before a computer or an account: nobody chose yet (V-10).
  const setup = commander.loaded && commander.chosen === null ? <ChooseCommander />
    : nodes.length === 0 ? <NoComputers /> : accounts.length === 0 ? <Onboarding nodes={nodes} /> : null;
  // A task that waits for the owner's yes is answered in the tray, which may be closed, or not there under a side panel.
  const foot = useRef<HTMLDivElement>(null);
  const [asked, setAsked] = useState<string | null>(null);
  const openTask = useCallback((t: TaskInfo) => {
    const d = inTray.find((x) => x.taskId === t.id);
    if (!d) { navigate(t.sessionId && sessions.some((s) => s.id === t.sessionId) ? sessionPath(t.sessionId) : '/list'); return; }
    if (cover !== 'none') closePanel();
    (small ? setSheetOpen : setTrayOpen)(true);
    setAsked(d.key);
  }, [inTray, sessions, cover, small, setTrayOpen]);
  useLayoutEffect(() => {
    if (asked === null || cover !== 'none') return;
    bring(foot.current, asked);
    setAsked(null);
  }, [asked, cover]);

  // As long as the tray's last card stays, so does its room: the canvas moves once, also when the next question comes right after.
  const asking = useSteady(inTray.length ? ['tray'] : [], String, 1).length > 0, tray = asking && cover === 'none';
  const open = small ? sheetOpen : trayOpen;
  // On a low screen a sheet would take what is left of the canvas: there the tray is its count until it is opened.
  const sheet = small && !low;
  const dockHigh = DOCK + useDockMore(foot, dock && !live.her && status?.keeper.state === 'waiting');
  const sheetHigh = useSheet(foot, asking && sheet, tray && sheet && !open, BAR + dockHigh);
  const now: Pick<Room, 'top' | 'right' | 'bottom' | 'left'> = {
    top: BAR + (setup ? firstHeight + EDGE : 0), left: EDGE,
    right: cover === 'side' && !small ? SIDE_PANEL : tray && !small && open ? TRAY : EDGE,
    bottom: (dock ? dockHigh : EDGE) + (tray ? sheetHigh : 0),
  };
  // Under a panel that covers it all the canvas keeps its view: it is where the owner left it when they come back.
  const covered = useRef(now);
  if (!hidden) covered.current = now;

  if (!fleet.loaded) return <div className="center muted" role="status">Loading…</div>;
  const page = (
    <div className={`mission cover-${cover}`} data-shape={shape} data-lost={lost !== null}>
      <Canvas ref={canvas} zones={zones} placed={placed} shape={shape} face={face} herAccount={herAccount} ties={ties} seen={seen} onFar={setFar} covered={covered.current} lost={lost} arranging={arranging}
        onPlace={place} />
      <Status counts={counts} full={zones.some((z) => z.full)} lost={lost} connected={fleet.connected} onNext={next} />
      {setup && cover === 'none' && <div ref={first} className="mission-setup" style={{ '--foot': `${now.bottom}px` } as CSSProperties}>{setup}</div>}
      {/* On a small screen the first step takes their place, and nothing on the canvas is worth a closer look yet. */}
      {!hidden && !(setup && small) && (
        <Controls onFit={fit} onZoom={(by) => canvas.current?.zoom(by)} arranging={arranging} arranged={arranged}
          onArrange={() => setArranging((v) => !v)} onReset={reset} />
      )}
      <div ref={foot} className="mission-foot">
        {cover === 'none' && <Decisions items={inTray} count={waiting - (inDock ? 1 : 0)} elsewhere={!!inDock} lost={lost !== null} greeted={fleet.greeted} returns={fleet.returns} glanced={fleet.glanced} sheet={sheet} open={open} onOpen={small ? setSheetOpen : setTrayOpen} plugins={{ press, mend, openLink }} />}
        {dock && <Dock lost={lost !== null} />}
      </div>
      {cover === 'none' && !setup && <Week />}
    </div>
  );
  return <OpenTask.Provider value={openTask}>{page}</OpenTask.Provider>;
});

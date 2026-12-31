// The canvas (ADR-017, UX.md rule 13): the zones and cards of scene.ts where layout.ts put them, drawn with React Flow
// over the whole screen. It pans and zooms freely, but never away from the map (`heldTo`), and shows more the nearer the
// owner is: zones as tiles, then names and states, then everything. The camera frames it all when the page opens and
// follows it until the owner moves it, by a drag, a pinch, a key or a tap on a tile; then it is theirs, until they ask for
// «Show everything». Where everything is too much to be read at once, that button goes from the first look to all of it as
// tiles, and back.
import { createContext, forwardRef, memo, useContext, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Handle, Position, ReactFlow, useReactFlow, useViewportStore, type Edge, type Node, type NodeHandle, type NodeProps, type NodeTypes, type Viewport } from '@xyflow/react';
import { Icon, navigate, TONE_WORDS, ToneIcon, type IconName } from '../kit/index.ts';
import { ui } from '../data/index.ts';
import { AccountWords, CardView } from './cards.tsx';
import { Ties } from './Ties.tsx';
import { ZoneTakes } from './takes.tsx';
import { boxOf, distance, farthest, FRAME, heldTo, standsOn, viewOf, type Box, type Distance, type Placed, type Room, type Shape, type Side } from './layout.ts';
import { cardUnsolved, toneInZone, type Card, type OnAccount, type Tie, type Zone } from './scene.ts';

type LysicaNode = Node<{ face: ReactNode; account: OnAccount | null }, 'lysica'>;
type ZoneNode = Node<{ zone: Zone; side: Position }, 'zone'>;
type CardNode = Node<{ card: Card }, 'card'>;
type AnyNode = LysicaNode | ZoneNode | CardNode;

const ZONE_ICON: Record<Zone['kind'], IconName> = { computer: 'computer', life: 'heart', board: 'board', machine: 'gauge', objectives: 'target' };
/** Where a zone's line leaves her, and where it ends. */
const FACING: Record<ReturnType<typeof standsOn>, [from: Position, to: Position]> = { east: [Position.Right, Position.Left], west: [Position.Left, Position.Right], north: [Position.Top, Position.Bottom], south: [Position.Bottom, Position.Top] };
/** On a tall screen all of them run down between the two columns, and each turns off to the head of its zone. */
const line = (side: Side, shape: Shape): [from: Position, to: Position] => (shape === 'tall' ? [Position.Bottom, FACING[standsOn(side, shape)][1]] : FACING[standsOn(side, shape)]);

/** Takes the camera to a zone or a card: for what is drawn inside React Flow. */
const GoTo = createContext<(id: string) => void>(() => undefined);

/** Where a handle is, said outright: the boxes have fixed sizes, so React Flow never has to measure one before it draws a line. */
function handle(type: 'source' | 'target', position: Position, box: { w: number; h: number }, beside = box.h / 2): NodeHandle {
  const x = position === Position.Left ? 0 : position === Position.Right ? box.w : box.w / 2;
  const y = position === Position.Top ? 0 : position === Position.Bottom ? box.h : beside;
  return { type, position, id: position, x, y, width: 1, height: 1 };
}

const LysicaView = memo(function LysicaView({ data }: NodeProps<LysicaNode>) {
  return <div className="mission-lysica" data-testid="map-lysica">{data.face}{data.account && <small className="lys-account" data-testid="lys-account"><Icon name="user" size={13} /><AccountWords on={data.account} /></small>}{Object.values(FACING).map(([from]) => <Handle key={from} id={from} type="source" position={from} isConnectable={false} />)}</div>;
});

function ZoneActions({ zone }: { zone: Zone }) {
  const button = (icon: IconName, label: string, run: () => void, testId: string) => <button className="icon-btn" onClick={run} aria-label={label} title={label} data-testid={testId}><Icon name={icon} size={16} /></button>;
  if (zone.node) return zone.node.online ? button('plus', `New session on ${zone.title}`, () => ui.open({ kind: 'new-session', nodeId: zone.node!.id }), `zone-new-${zone.title}`) : null;
  if (zone.kind === 'life') return button('plus', 'Connect an account', () => navigate('/plugins'), 'zone-connect');
  return zone.kind === 'machine' ? button('plus', 'Add a Claude account', () => ui.open({ kind: 'add-account' }), 'zone-add-account') : null;
}

/** The marks a tile has room for; how many more there are is said in a number. */
const DOTS = 12;

const ZoneView = memo(function ZoneView({ data, id }: NodeProps<ZoneNode>) {
  const { zone, side } = data;
  const goTo = useContext(GoTo);
  const cards = zone.cards.filter((c) => c.kind !== 'invite');
  // The objectives have no page of all of them: their name brings them near.
  const open = zone.kind === 'objectives' ? null : zone.kind === 'computer' ? '/computers' : zone.kind === 'life' || zone.kind === 'board' ? '/plugins' : '/accounts';
  const says = zone.node && !zone.node.online ? 'offline' : zone.full ? `${TONE_WORDS[zone.tone]}, starts no new worker` : zone.unsolved ? `${TONE_WORDS[zone.tone]}, a task ended unsolved` : TONE_WORDS[zone.tone];
  return (
    <section className={`zone zone-${zone.kind} zone-tone-${zone.tone}`} aria-label={zone.title} data-tone={zone.tone} data-testid={zone.node ? `map-computer-${zone.node.name}` : `zone-${zone.kind}`}>
      <Handle id={side} type="target" position={side} isConnectable={false} />
      <header className="zone-head">
        <button className="zone-title" onClick={() => (open === null ? goTo(id) : navigate(open))} title={zone.node ? `${zone.node.hostname}, Claude Code ${zone.node.claudeVersion ?? '?'}` : undefined}><Icon name={ZONE_ICON[zone.kind]} size={18} /><span className="zone-name"><b>{zone.title}</b>{cards.length > 0 && <span className="count">{cards.length}</span>}</span></button>
        {zone.node && !zone.node.online && <span className="mc-word">offline</span>}
        {zone.node?.online && <ZoneTakes id={zone.node.id} />}
        <ToneIcon tone={zone.tone} unsolved={zone.unsolved} size={17} label={says} />
        <ZoneActions zone={zone} />
      </header>
      <button className="zone-far" onClick={() => goTo(id)} aria-label={`${zone.title}: ${says}, ${cards.length}. Go nearer`} data-testid={`zone-tile-${zone.title}`}>
        <span className="zone-far-mark"><Icon name={ZONE_ICON[zone.kind]} size={84} />{(zone.tone === 'needs-you' || zone.tone === 'broken') && <ToneIcon tone={zone.tone} size={56} label="" />}</span>
        <b>{zone.title}</b>
        <span className="zone-dots">{cards.slice(0, DOTS).map((c) => <ToneIcon key={c.id} tone={toneInZone(c)} unsolved={cardUnsolved(c)} size={26} label="" />)}{cards.length > DOTS && <small>+{cards.length - DOTS}</small>}</span>
      </button>
    </section>
  );
});

const CardNodeView = memo(function CardNodeView({ data }: NodeProps<CardNode>) { return <CardView card={data.card} />; });

// Defined once, outside every component: a new object here would make React Flow mount every node again.
const NODE_TYPES: NodeTypes = { lysica: LysicaView, zone: ZoneView, card: CardNodeView };
const MAX_ZOOM = 2;
/** All of it as tiles. No smaller than this: over a high sheet, or with a large fleet, they would be specks; the fingers go farther. */
const TILES = { min: 0.16, max: 0.34 };
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const shallow = (a: object, b: object): boolean => {
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>, keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every((k) => Object.is(x[k], y[k]) || (Array.isArray(x[k]) && Array.isArray(y[k]) && x[k].length === y[k].length && x[k].every((v, i) => Object.is(v, (y[k] as unknown[])[i]))));
};

/** The nodes of this drawing, each the very object of the one before while nothing about it changed: only what changed is drawn again. */
function useNodes(zones: Zone[], placed: Placed, shape: Shape, face: ReactNode, herAccount: OnAccount | null, arranging: boolean, drag: { id: string; x: number; y: number } | null): AnyNode[] {
  const before = useRef(new Map<string, AnyNode>());
  return useMemo(() => {
    const next = new Map<string, AnyNode>();
    const put = (n: AnyNode, what: object, wasWhat: (o: AnyNode) => object) => {
      const was = before.current.get(n.id);
      const same = was && was.type === n.type && was.position.x === n.position.x && was.position.y === n.position.y && was.width === n.width && was.height === n.height && was.draggable === n.draggable && shallow(what, wasWhat(was));
      next.set(n.id, same ? was : n);
    };
    const base = (id: string, b: Box) => ({ id, position: { x: b.x, y: b.y }, width: b.w, height: b.h, measured: { width: b.w, height: b.h }, draggable: false, selectable: false, focusable: false });
    // Over the ties: one may pass behind her once the owner has moved a zone.
    put({ ...base('lysica', placed.lysica), zIndex: 1, type: 'lysica', data: { face, account: herAccount }, handles: Object.values(FACING).map(([from]) => handle('source', from, placed.lysica)) }, { face, ...herAccount }, (o) => { const was = (o as LysicaNode).data; return { face: was.face, ...was.account }; });
    const at = new Map(placed.zones.map((z) => [z.id, z]));
    for (const zone of zones) {
      const z = at.get(zone.id);
      if (!z) continue;
      const side = line(zone.side, shape)[1];
      const moved = drag?.id === zone.id ? { ...z, x: drag.x, y: drag.y } : z;
      put({ ...base(zone.id, moved), draggable: arranging, type: 'zone', data: { zone, side }, handles: [handle('target', side, z, shape === 'tall' ? FRAME.top / 2 : undefined)] }, { ...zone, side }, (o) => ({ ...(o as ZoneNode).data.zone, side: (o as ZoneNode).data.side }));
      const boxes = new Map(z.cards.map((c) => [c.id, c]));
      for (const card of zone.cards) put({ ...base(card.id, boxes.get(card.id)!), parentId: zone.id, type: 'card', data: { card }, handles: [] }, card, (o) => (o as CardNode).data.card);
    }
    before.current = next;
    return [...next.values()];
  }, [zones, placed, shape, face, herAccount, arranging, drag]);
}

export interface CanvasHandle {
  /** Frames everything, and follows it again. Pressed over a first look that leaves some of it out: all of it, as tiles. */
  fit(): void;
  /** Brings one card to the middle, near enough to read all of it, or a whole zone, near enough to read its names. */
  show(id: string): void;
  zoom(by: 'in' | 'out'): void;
}

interface CameraHandle extends CanvasHandle {
  /** Told of every move, once it is made: one of the owner's (`e`) that would lose the map is held where it still shows. Without `v` a gesture begins, which may have moved it already. */
  onMove(e: MouseEvent | TouchEvent | null, v?: Viewport): void;
}

/** The camera, inside React Flow: frames everything until the owner moves it, and tells the wrapper how near they are. */
const Camera = forwardRef<CameraHandle, { placed: Placed; shape: Shape; room: Room; moved: React.MutableRefObject<boolean>; wrapper: React.RefObject<HTMLElement>; onDistance(d: Distance): void }>(function Camera({ placed, shape, room, moved, wrapper, onDistance }, ref) {
  const flow = useReactFlow();
  const before = useRef<Distance>('mid');
  const near = useViewportStore((s) => (before.current = distance(s.transform[2], before.current)));
  useLayoutEffect(() => onDistance(near), [near, onDistance]);

  const opened = useRef(false);
  /** Where the last press of nearer or farther is going: the next one, before it is there, goes on from that and not from half-way. */
  const aim = useRef({ zoom: 0, until: 0 });
  /** All of it, in place of a first look that leaves something out: as it is where its names can be read then, else as tiles. */
  const afar = useRef(false);
  /** The view before the move that is being made. */
  const last = useRef<Viewport | null>(null);
  /** The owner's last event that moved it. */
  const answered = useRef<Event | null>(null);
  /** Where on the canvas the pointer is, or the middle of the fingers. */
  const under = (e: MouseEvent | TouchEvent): [x: number, y: number] => {
    const { left, top } = wrapper.current!.getBoundingClientRect(), all = 'touches' in e ? [...e.touches] : [e];
    return [all.reduce((sum, t) => sum + t.clientX, 0) / all.length - left, all.reduce((sum, t) => sum + t.clientY, 0) / all.length - top];
  };
  const first = () => { const fill = shape === 'tall', v = viewOf(placed.bounds, room, { fill }); return v.whole ? v : { ...viewOf(placed.first, room, { fill }), whole: false }; };
  const all = () => { const v = viewOf(placed.bounds, room); return v.whole ? v : viewOf(placed.bounds, room, TILES); };
  const frame = (duration: number) => void flow.setViewport(afar.current ? all() : first(), { duration: still() ? 0 : duration });
  const { x, y, w, h } = placed.bounds;
  const drawn = useRef(shape);
  useLayoutEffect(() => {
    // The screen was turned: every zone has another place now, and what the owner had in view is not there any more.
    if (drawn.current !== shape) moved.current = afar.current = false;
    drawn.current = shape;
    if (moved.current || !room.width) return;
    frame(opened.current ? 320 : 0);
    opened.current = true;
  }, [x, y, w, h, room, shape]);

  useImperativeHandle(ref, () => ({
    fit: () => {
      afar.current = !moved.current && !afar.current && !first().whole;
      moved.current = false;
      frame(320);
    },
    show: (id) => {
      const box = boxOf(placed, id);
      if (!box) return;
      moved.current = true;
      void flow.setViewport(viewOf(box, room, placed.zones.some((z) => z.id === id) ? { max: 1 } : { min: 0.9, max: 1.05 }), { duration: still() ? 0 : 320 });
    },
    zoom: (by) => {
      moved.current = true;
      const from = performance.now() < aim.current.until ? aim.current.zoom : flow.getZoom();
      const zoom = Math.min(MAX_ZOOM, Math.max(farthest(placed.bounds, room), by === 'in' ? from * 1.25 : from / 1.25)), duration = still() ? 0 : 180;
      aim.current = { zoom, until: performance.now() + duration };
      // About the middle of the canvas.
      const v = flow.getViewport(), about = (at: number, side: number) => side / 2 + (at - side / 2) * zoom / v.zoom;
      void flow.setViewport(heldTo(placed, room, v, { zoom, x: about(v.x, room.width), y: about(v.y, room.height) }), { duration });
    },
    // React Flow's own limit (`translateExtent`) is a box on the canvas: it cannot be so much of the screen at every zoom, and
    // it pulls back a view that is outside it. So its move is put right in the same event, before anything is drawn.
    onMove: (e, given) => {
      // What React Flow says a gesture begins with is the view as the button went down, which a wheel may have moved since.
      const v = given ?? flow.getViewport();
      const from = last.current ?? v, unmoved = from.x === v.x && from.y === v.y && from.zoom === v.zoom;
      // A wheel's gesture stays open for a moment, and the frames of a move of the camera's own carry its event then: one event is one move.
      const own = e && e !== answered.current && room.width > 0;
      if (e && (given || !unmoved)) answered.current = e;
      const to = own ? heldTo(placed, room, from, v, v.zoom === from.zoom ? undefined : under(e)) : v;
      last.current = to;
      if (to !== v) void flow.setViewport(to);
    },
  }));

  // Whoever walks the cards with the keyboard is never left looking at something else.
  useEffect(() => {
    const el = wrapper.current;
    if (!el) return;
    const onFocus = (e: FocusEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest('.react-flow__node') || !t.matches(':focus-visible')) return;
      // The browser has scrolled the canvas to it already, which React Flow undoes: the camera is what moves.
      el.querySelector('.react-flow')?.scrollTo(0, 0);
      const a = t.getBoundingClientRect(), b = el.getBoundingClientRect();
      const left = b.x + room.left, top = b.y + room.top, width = room.width - room.left - room.right, height = room.height - room.top - room.bottom;
      if (a.left >= left && a.top >= top && a.right <= left + width && a.bottom <= top + height) return;
      const v = flow.getViewport();
      moved.current = true;
      // To the middle, or with its head at the top when it is larger than the view.
      void flow.setViewport({ ...v, x: v.x + (a.width > width ? left - a.left : left + width / 2 - a.left - a.width / 2), y: v.y + (a.height > height ? top - a.top : top + height / 2 - a.top - a.height / 2) });
    };
    el.addEventListener('focusin', onFocus);
    return () => el.removeEventListener('focusin', onFocus);
  }, [flow, room, wrapper, moved]);
  return null;
});

export interface CanvasProps {
  zones: Zone[]; placed: Placed; shape: Shape; face: ReactNode;
  /** The account Lysica runs on, said under her face as on a session's card. */
  herAccount: OnAccount | null;
  ties: readonly Tie[];
  /** The owner can see the cards: no other tab, and no panel, is over them, and they are not far away. */
  seen: boolean;
  /** Whether the owner is so far away that zones are tiles, without cards or ties. */
  onFar(far: boolean): void;
  /** The page's own controls over the canvas: what they cover is kept free when everything is framed. */
  covered: Pick<Room, 'top' | 'right' | 'bottom' | 'left'>;
  /** When what is shown was last true, or null while it is live. */
  lost: string | null;
  arranging: boolean;
  onPlace(zone: string, at: { x: number; y: number }): void;
}

export const Canvas = forwardRef<CanvasHandle, CanvasProps>(function Canvas({ zones, placed, shape, face, herAccount, ties, seen, onFar, covered, lost, arranging, onPlace }, ref) {
  const wrapper = useRef<HTMLDivElement>(null);
  const camera = useRef<CameraHandle>(null);
  const hold = useMemo<CanvasHandle>(() => ({ fit: () => camera.current?.fit(), show: (id) => camera.current?.show(id), zoom: (by) => camera.current?.zoom(by) }), []);
  useImperativeHandle(ref, () => hold, [hold]);
  const moved = useRef(false);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [drag, setDrag] = useState<{ id: string; x: number; y: number } | null>(null);
  // React Flow says nothing of a drag whose zone went away under it: it is over.
  if (drag && !placed.zones.some((z) => z.id === drag.id)) setDrag(null);
  // The stylesheet reacts to it, and what waits for the owner to see a card: a zoom draws no card again.
  const [near, setNear] = useState<Distance>('mid');
  useLayoutEffect(() => onFar(near === 'far'), [near, onFar]);
  useLayoutEffect(() => {
    const el = wrapper.current!;
    const read = () => setSize((s) => (s.width === el.clientWidth && s.height === el.clientHeight ? s : { width: el.clientWidth, height: el.clientHeight }));
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const { top, right, bottom, left } = covered;
  const room = useMemo<Room>(() => ({ ...size, top, right, bottom, left }), [size, top, right, bottom, left]);
  const nodes = useNodes(zones, placed, shape, face, herAccount, arranging, drag);
  const edges = useMemo<Edge[]>(() => zones.map((z) => {
    const [from, to] = line(z.side, shape);
    return { id: `e:${z.id}`, ...(shape === 'tall' ? { type: 'smoothstep', pathOptions: { offset: 0, borderRadius: 12 } } : {}), zIndex: shape === 'tall' && z.tone === 'needs-you' ? 1 : 0, source: 'lysica', target: z.id, sourceHandle: from, targetHandle: to, className: `mission-edge edge-${z.tone}`, focusable: false, selectable: false, ariaLabel: `${z.title}: ${TONE_WORDS[z.tone]}` };
  }), [zones, shape]);

  /** What a drag does, with the arrow keys, for the zone the keyboard stands in. */
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = ({ ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24] } as Record<string, [number, number]>)[e.key];
    const z = arranging && step ? placed.zones.find((p) => p.id === (e.target as HTMLElement).closest<HTMLElement>('.react-flow__node')?.dataset.id) : undefined;
    if (!z) return;
    e.preventDefault();
    onPlace(z.id, { x: z.x + step[0] + (z.side === 'west' ? z.w : 0), y: z.y + step[1] });
  };

  return (
    <div ref={wrapper} onKeyDown={onKeyDown} className={`mission-canvas${arranging ? ' arranging' : ''}`} data-testid="fleet-map" data-distance={near} data-shape={shape} data-lost={lost !== null} role="group" aria-label="Mission control">
      <GoTo.Provider value={hold.show}><ReactFlow<AnyNode, Edge> nodes={nodes} edges={edges} nodeTypes={NODE_TYPES} forceColorMode="dark" minZoom={farthest(placed.bounds, room)} maxZoom={MAX_ZOOM}
        panOnDrag panOnScroll zoomOnPinch zoomOnScroll={false} zoomOnDoubleClick={false} panActivationKeyCode={null} zoomActivationKeyCode={['Meta', 'Control']}
        nodesDraggable={arranging} nodesConnectable={false} elementsSelectable={false} nodesFocusable={false} edgesFocusable={false} disableKeyboardA11y
        deleteKeyCode={null} selectionKeyCode={null} multiSelectionKeyCode={null} paneDragThreshold={4} nodeDragThreshold={4}
        onMoveStart={(e) => { if (e) moved.current = true; camera.current?.onMove(e); }}
        onMove={(e, v) => camera.current?.onMove(e, v)}
        onNodeDrag={(_, n) => setDrag({ id: n.id, ...n.position })}
        onNodeDragStop={(_, n) => {
          setDrag(null);
          const z = placed.zones.find((p) => p.id === n.id);
          if (z) onPlace(n.id, { x: Math.round(n.position.x) + (z.side === 'west' ? z.w : 0), y: Math.round(n.position.y) });
        }}>
        <Camera ref={camera} placed={placed} shape={shape} room={room} moved={moved} wrapper={wrapper} onDistance={setNear} />
        {!drag && <Ties ties={ties} placed={placed} shape={shape} wrapper={wrapper} seen={seen} />}
      </ReactFlow></GoTo.Provider>
    </div>
  );
});

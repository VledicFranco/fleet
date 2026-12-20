// The live map (docs/vision.md, the «See» test): the graph from graph.ts drawn with React Flow. It is a picture of the
// hub's state and nothing else: no node can be dragged, connected or deleted. It is laid out for the room the page
// gives it, so the whole fleet is always in view, on a phone too: nothing pans or zooms, and a finger on it scrolls the
// page. The centre is whatever the caller puts there (Lysica's face: this view does not know her).
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BaseEdge, Position, ReactFlow, type Edge, type EdgeProps, type EdgeTypes, type NodeHandle } from '@xyflow/react';
import type { AccountInfo, NodeInfo, SessionInfo, TaskInfo } from '@fleet/protocol';
import { fleetGraph, scaleFor, shapeFor, type Room } from './graph.ts';
import { SPOT_TYPES, SpotContext, type SpotNode } from './spots.tsx';

type FleetEdge = Edge<{ path: string }>;

/**
 * Where a node's handles are, said outright (the boxes have fixed sizes): React Flow then never has to measure a node
 * before it can draw its edges, so an update of the fleet's state never blanks them.
 */
const handles = (w: number, h: number): NodeHandle[] => [
  { type: 'target', position: Position.Left, x: 0, y: h / 2, width: 1, height: 1 },
  { type: 'source', position: Position.Right, x: w, y: h / 2, width: 1, height: 1 },
];

const LineView = ({ data }: EdgeProps<FleetEdge>) => <BaseEdge path={data?.path ?? ''} />;
const LINE: EdgeTypes = { line: LineView };

/**
 * React Flow calls its box an `application`, where a screen reader passes every key on and reads only what takes the
 * focus. This map is text to browse, like the rest of the page, and the prop cannot say so: its own role comes last.
 */
const readable = (el: HTMLDivElement | null) => el?.setAttribute('role', 'presentation');
/** Nor is a node something to select, move or delete, which is what React Flow tells a screen reader about each. */
const NO_HELP = { 'aria-describedby': undefined, 'aria-roledescription': undefined };

const PAD = 12;
/**
 * The room for the map: the page's width, and the height a glance has (what the window shows below the page's bar and
 * Lysica's line). Measured again only when the width changes: a phone's browser bar sliding away must not redraw it.
 */
function useRoom() {
  const ref = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<Room | null>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    const measure = () => {
      const width = el.clientWidth - 2 * PAD;
      if (width <= 0) return;
      const height = shapeFor(width) === 'stack' ? Math.max(440, window.innerHeight - 180) : Math.max(480, Math.min(640, window.innerHeight - 320));
      setRoom((now) => (now?.width === width ? now : { width, height }));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return { ref, room };
}

export interface FleetMapProps {
  nodes: NodeInfo[];
  /** The live workers. Lysica is the centre, not one of them. */
  sessions: SessionInfo[];
  accounts: AccountInfo[];
  /** The active tasks: each shows on its worker's node, or on its own while it has none. */
  tasks: TaskInfo[];
  suggestions: ReadonlyMap<string, number>;
  /** What stands at the centre of the map; `small` on a phone, where it heads the map as one line. */
  centre: (small: boolean) => ReactNode;
}

export function FleetMap({ nodes, sessions, accounts, tasks, suggestions, centre }: FleetMapProps) {
  const { ref, room } = useRoom();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = useCallback((group: string) => setOpen((now) => {
    const next = new Set(now);
    if (!next.delete(group)) next.add(group);
    return next;
  }), []);
  const graph = useMemo(() => room && fleetGraph(nodes, sessions, accounts, suggestions, tasks, room, open), [nodes, sessions, accounts, suggestions, tasks, room, open]);
  const small = graph?.shape === 'stack';
  const context = useMemo(() => ({ centre: centre(small), toggle }), [centre, small, toggle]);
  const rfNodes = useMemo(() => (graph?.spots ?? []).map((spot) => ({
    id: spot.id, type: spot.kind, data: { spot }, position: { x: spot.x, y: spot.y }, width: spot.w, height: spot.h,
    draggable: false, selectable: false, focusable: false, handles: handles(spot.w, spot.h),
    domAttributes: NO_HELP,
  }) as SpotNode), [graph]);
  const rfEdges = useMemo<FleetEdge[]>(() => (graph?.links ?? []).map((l) => ({
    id: l.id, type: 'line', source: l.from, target: l.to, data: { path: l.path },
    animated: l.flow === 'busy', className: `map-edge flow-${l.flow}`, focusable: false, selectable: false,
    // Each node says its state and where it belongs in words: read aloud, the lines would only repeat it.
    domAttributes: { 'aria-hidden': true },
  })), [graph]);

  const scale = graph && room ? scaleFor(graph, room) : 1;
  const viewport = graph && room && { zoom: scale, x: PAD + (room.width - graph.width * scale) / 2 - graph.x * scale, y: PAD - graph.y * scale };
  return (
    <div ref={ref} className={`fleet-map card${small ? ' map-small' : ''}`} style={{ height: graph ? Math.ceil(graph.height * scale) + 2 * PAD + 10 : 250 }}
      data-testid="fleet-map" data-shape={graph?.shape} role="group" aria-label="Map of your fleet">
      {viewport && (
        <SpotContext.Provider value={context}>
          <ReactFlow ref={readable} nodes={rfNodes} edges={rfEdges} nodeTypes={SPOT_TYPES} edgeTypes={LINE} forceColorMode="dark" viewport={viewport} minZoom={0.1}
            nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} nodesFocusable={false} edgesFocusable={false}
            panOnDrag={false} zoomOnPinch={false} zoomOnScroll={false} zoomOnDoubleClick={false} preventScrolling={false}
            // Its shortcuts listen on the whole page: Space would no longer scroll it or open a folded panel.
            panActivationKeyCode={null} zoomActivationKeyCode={null} selectionKeyCode={null} multiSelectionKeyCode={null} deleteKeyCode={null} />
        </SpotContext.Provider>
      )}
    </div>
  );
}

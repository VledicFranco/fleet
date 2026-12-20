// The live map (docs/vision.md, the «See» test): the graph from layout.ts drawn with React Flow. It is a picture of
// the hub's state and nothing else: no node can be dragged, connected or deleted. An edge moves while work flows along
// it and turns amber while its session waits for the owner; every state is also written in words on its node (colour
// is never the only cue). The centre is whatever the caller puts there (Lysica's face: this view does not know her).
import { memo, useEffect, useMemo, type ReactNode } from 'react';
import { Handle, Position, ReactFlow, useReactFlow, type Edge, type Node, type NodeHandle, type NodeProps, type NodeTypes } from '@xyflow/react';
import type { AccountInfo, NodeInfo, SessionInfo } from '@fleet/protocol';
import { Icon, navigate, sessionFolder, StateBadge } from '../kit/index.ts';
import { fleetGraph, SIZE, type ComputerSpot, type Flow, type SessionSpot, type Side } from './layout.ts';

type LysicaNode = Node<{ centre: ReactNode; sides: Side[] }, 'lysica'>;
type ComputerNode = Node<{ spot: ComputerSpot }, 'computer'>;
type SessionNode = Node<{ spot: SessionSpot }, 'session'>;
type MapNode = LysicaNode | ComputerNode | SessionNode;

const inner = (side: Side) => (side === 'right' ? Position.Left : Position.Right);
const outer = (side: Side) => (side === 'right' ? Position.Right : Position.Left);

/**
 * Where a node's handles are, said outright (the boxes have fixed sizes): React Flow then never has to measure a node
 * before it can draw its edges, so an update of the fleet's state never blanks them.
 */
function handle(type: 'source' | 'target', position: Position, box: { w: number; h: number }, id?: string): NodeHandle {
  return { type, position, id, x: position === Position.Right ? box.w : 0, y: box.h / 2, width: 1, height: 1 };
}

const FLOW_WORDS: Record<Flow, string> = { idle: 'quiet', busy: 'working', waiting: 'needs you', limited: 'out of usage', off: 'offline' };

const LysicaSpotView = memo(function LysicaSpotView({ data }: NodeProps<LysicaNode>) {
  return (
    <div className="map-lysica" data-testid="map-lysica">
      {data.centre}
      {data.sides.map((side) => <Handle key={side} id={side} type="source" position={outer(side)} isConnectable={false} />)}
    </div>
  );
});

const ComputerSpotView = memo(function ComputerSpotView({ data }: NodeProps<ComputerNode>) {
  const { node, side, sessions, flow } = data.spot;
  return (
    <div className={`map-computer flow-${flow}`} data-testid={`map-computer-${node.name}`} data-flow={flow}
      title={`${node.hostname} · Claude Code ${node.claudeVersion ?? '?'}`}>
      <Handle type="target" position={inner(side)} isConnectable={false} />
      <Icon name="computer" size={16} />
      <span className="min0">
        <b className="ellipsis">{node.name}</b>
        <small className="muted">{node.online ? `${sessions} session${sessions === 1 ? '' : 's'} · ${FLOW_WORDS[flow]}` : 'offline'}</small>
      </span>
      <Handle type="source" position={outer(side)} isConnectable={false} />
    </div>
  );
});

const SessionSpotView = memo(function SessionSpotView({ data }: NodeProps<SessionNode>) {
  const { session: s, side, account, suggestions, flow } = data.spot;
  const open = () => navigate(`/session/${encodeURIComponent(s.id)}`);
  return (
    <div className={`map-session session-card st-${s.state}${flow === 'waiting' || flow === 'limited' ? ' wants' : ''} nopan`}
      data-testid={`session-card-${s.name}`} data-flow={flow} role="link" tabIndex={0} onClick={open}
      onKeyDown={(e) => { if (e.key === 'Enter') open(); }}>
      <Handle type="target" position={inner(side)} isConnectable={false} />
      <div className="row between gap">
        <b className="ellipsis session-title">{s.role === 'supervisor' && <Icon name="bot" />}{s.name}</b>
        <span className="row gap">
          {suggestions > 0 && <span className="badge badge-warn" data-testid="suggestion-count">{suggestions}</span>}
          <StateBadge state={s.state} gate={s.gate} />
        </span>
      </div>
      <div className="muted small ellipsis" title={s.cwd}>{sessionFolder(s)} · {account}{s.model ? ` · ${s.model}` : ''}</div>
      <div className="map-session-last ellipsis" data-testid="last-message">{s.lastMessage ?? ''}</div>
    </div>
  );
});

// Defined once, outside every component: a new object here would make React Flow mount every node again.
const NODE_TYPES: NodeTypes = { lysica: LysicaSpotView, computer: ComputerSpotView, session: SessionSpotView };

/** Fit the whole graph in view again whenever its shape changes (a session started or ended, a computer came). */
function Refit({ shape }: { shape: string }) {
  const flow = useReactFlow();
  useEffect(() => { void flow.fitView({ padding: 0.08, maxZoom: 1 }); }, [flow, shape]);
  return null;
}

export interface FleetMapProps {
  nodes: NodeInfo[];
  /** The live workers. Lysica is the centre, not one of them. */
  sessions: SessionInfo[];
  accounts: AccountInfo[];
  suggestions: ReadonlyMap<string, number>;
  /** What stands at the centre of the map. */
  centre: ReactNode;
}

export function FleetMap({ nodes, sessions, accounts, suggestions, centre }: FleetMapProps) {
  const graph = useMemo(() => fleetGraph(nodes, sessions, accounts, suggestions), [nodes, sessions, accounts, suggestions]);
  const rfNodes = useMemo<MapNode[]>(() => graph.spots.map((spot): MapNode => {
    const base = { id: spot.id, position: { x: spot.x, y: spot.y }, draggable: false, selectable: false, focusable: false };
    if (spot.kind === 'lysica') {
      const sides = [...new Set(graph.links.filter((l) => l.from === 'lysica').map((l) => l.side))];
      const handles = sides.map((side) => handle('source', outer(side), SIZE.lysica, side));
      return { ...base, type: 'lysica', data: { centre, sides }, width: SIZE.lysica.w, height: SIZE.lysica.h, handles };
    }
    if (spot.kind === 'computer') {
      const handles = [handle('target', inner(spot.side), SIZE.computer), handle('source', outer(spot.side), SIZE.computer)];
      return { ...base, type: 'computer', data: { spot }, width: SIZE.computer.w, height: SIZE.computer.h, handles };
    }
    return { ...base, type: 'session', data: { spot }, width: SIZE.session.w, height: SIZE.session.h, handles: [handle('target', inner(spot.side), SIZE.session)] };
  }), [graph, centre]);
  const rfEdges = useMemo<Edge[]>(() => graph.links.map((l) => ({
    id: l.id, source: l.from, target: l.to, sourceHandle: l.from === 'lysica' ? l.side : undefined,
    animated: l.flow === 'busy', className: `map-edge flow-${l.flow}`, focusable: false, selectable: false,
    ariaLabel: `${FLOW_WORDS[l.flow]}`,
  })), [graph]);
  const shape = graph.spots.map((s) => s.id).join(' ');
  // Tall enough for the graph at full size, within what a page can spare.
  const height = Math.min(560, Math.max(250, graph.height + 70));

  return (
    <div className="fleet-map card" style={{ height }} data-testid="fleet-map" role="group" aria-label="Map of your fleet">
      <ReactFlow nodes={rfNodes} edges={rfEdges} nodeTypes={NODE_TYPES} forceColorMode="dark"
        fitView fitViewOptions={{ padding: 0.08, maxZoom: 1 }} minZoom={0.35} maxZoom={1.25}
        nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} nodesFocusable={false} edgesFocusable={false}
        zoomOnScroll={false} zoomOnDoubleClick={false} preventScrolling={false} panOnDrag>
        <Refit shape={shape} />
      </ReactFlow>
    </div>
  );
}

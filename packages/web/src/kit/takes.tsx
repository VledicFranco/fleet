// What a session or a computer takes, in words (O-12). Each figure reads its own, so a new reading draws the figure again and never the
// card, the zone or the page around it; where nothing is known, nothing is drawn.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { NodeInfo } from '@fleet/protocol';
import { roomKind } from '@fleet/protocol/browser';
import { readings, useNodeUse, useResources } from '../data/index.ts';
import { cpuText, fullText, memText, roomText } from './format.ts';
import { Icon } from './icons.tsx';
import { useFleet } from './route.ts';
import { NONE_UNREAD, notRead, seen, type Seen } from './unread.ts';

/** What the figures are, under the pointer: over a card or a row its own button lies, so `sessionAbout` says it there. */
export const TAKES_ABOUT = 'Memory and CPU: with everything it started, CPU in % of one core (250% is two and a half cores)';

/** `short`: on a card of the map, where its name needs the room; whoever hears the card hears «CPU» too. `className`: where it stands says how it looks. */
export function SessionTakes({ id, short = false, className }: { id: string; short?: boolean; className?: string }) {
  const [mem, cpu] = useResources((nodes) => {
    for (const n of nodes) for (const s of n.sessions) if (s.sessionId === id) return `${memText(s.memMb)}|${s.cpuPct === null ? '' : cpuText(s.cpuPct)}`;
    return '|';
  }).split('|');
  if (!mem) return null;
  return (
    <span className={className} title={TAKES_ABOUT} data-testid="session-takes">
      {!short && <Icon name="gauge" size={13} />}<span>{mem}{cpu && (short ? <> {cpu}<span className="sr"> CPU</span></> : <> · <span className="takes-cpu">{cpu} CPU</span></>)}</span>
    </span>
  );
}

/** On the computers' page: the same in full, and the computer's own memory. */
export function ComputerTakes({ id }: { id: string }) {
  const n = useNodeUse(id);
  if (!n) return null;
  return (
    <div className="muted small" data-testid="computer-takes">
      Its sessions take {memText(n.sessionsMb)}{n.limitMb !== null ? ` of ${memText(n.limitMb)}, your limit (${fullText(n.sessionsMb, n.limitMb)})` : n.refuses ? '' : ', no limit set'} · {memText(n.memMb)} of {memText(n.totalMb)} memory in use
      {n.refuses && <div className="hint-warn" data-testid="computer-full">It starts no new worker: {roomText(n.refuses)}</div>}
    </div>
  );
}

/**
 * The computers that start no new worker until the owner makes room or mends the limit (`nodeTone`). One whose sessions just started,
 * or where a short check of Fleet's own runs, is not among them: that is over in minutes (one that did not end is `reached`). What uses it is drawn again only when it changes.
 */
export function useFull(): ReadonlySet<string> {
  const ids = useResources((nodes) => nodes.filter((n) => n.node.refuses && roomKind(n.node.refuses) !== 'held').map((n) => n.nodeId).join('\n'));
  return useMemo(() => new Set(ids ? ids.split('\n') : []), [ids]);
}

/**
 * The computers the last reading names. Of one it does not name nothing is known, which is not «it has room»: none is named before the first reading, after one
 * that failed and while the page is not looked at (data/resources.ts), nor is the one that has yet to report since the hub started, or whose last report the hub
 * leaves out as too old.
 */
export function useRead(): ReadonlySet<string> {
  const ids = useResources((nodes) => nodes.map((n) => n.nodeId).join('\n'));
  return useMemo(() => new Set(ids ? ids.split('\n') : []), [ids]);
}

/**
 * Of `computers`, those that answer and are not read: a reading just taken left one out though the page has known its link for longer than a report may take
 * (unread.ts, whose rule this hook only tells what the page sees and reads). It tells it which computers answer and by which link (the hub's `connectedAt`,
 * new with every hello), each reading as it is taken, and that none stands: one failed, the page is not looked at, the hub went away. What uses it is drawn
 * again only when another computer is not read.
 */
export function useNotRead(computers: ReadonlyArray<Pick<NodeInfo, 'id' | 'online' | 'connectedAt'>>): ReadonlySet<string> {
  const { connected } = useFleet(), answer = computers.filter((c) => c.online).map((c) => `${c.id}\t${c.connectedAt ?? ''}`).join('\n');
  const state = useRef(NONE_UNREAD), [ids, setIds] = useState('');
  const tell = useCallback((e: Seen) => { state.current = seen(state.current, e); setIds(notRead(state.current).join('\n')); }, []);
  useEffect(() => tell({ t: 'answer', at: Date.now(), online: answer ? answer.split('\n').map((c) => ({ id: c.split('\t')[0], link: c.split('\t')[1] })) : [] }), [answer, tell]);
  useEffect(() => { if (!connected) tell({ t: 'lost' }); }, [connected, tell]);
  useEffect(() => readings((names) => tell(names ? { t: 'read', at: Date.now(), names } : { t: 'lost' })), [tell]);
  return useMemo(() => new Set(ids ? ids.split('\n') : []), [ids]);
}

// What a session or a computer takes, in words (O-12). Each figure reads its own, so a new reading draws the figure again and never the
// card, the zone or the page around it; where nothing is known, nothing is drawn.
import type { NodeResources } from '@fleet/protocol';
import { useResources } from '../data/index.ts';
import { cpuText, memText } from './format.ts';
import { Icon } from './icons.tsx';

const ABOUT = 'Memory and CPU it takes with everything it started. CPU is in % of one core: 250% is two and a half cores';

/** `short`: on a card of the map, where its name needs the room. */
export function SessionTakes({ id, short = false }: { id: string; short?: boolean }) {
  const text = useResources((nodes) => {
    for (const n of nodes) for (const s of n.sessions) if (s.sessionId === id) return [memText(s.memMb), s.cpuPct === null ? '' : cpuText(s.cpuPct, short)].filter(Boolean).join(short ? ' ' : ' · ');
    return null;
  });
  if (text === null) return null;
  return <span className={short ? 'mc-flag' : undefined} title={ABOUT} data-testid="session-takes">{!short && <Icon name="gauge" size={13} />}{text}</span>;
}

const ofNode = (id: string) => (nodes: readonly NodeResources[]) => nodes.find((n) => n.nodeId === id)?.node ?? null;
const sessionsText = (n: NodeResources['node']) => `${memText(n.sessionsMb)}${n.limitMb === null ? '' : ` of ${memText(n.limitMb)}`}`;

/** On the head of a computer's zone: what its sessions take together, or that it starts no more of them. */
export function ZoneTakes({ id }: { id: string }) {
  const n = useResources(ofNode(id));
  if (!n || (!n.sessionsMb && !n.refuses)) return null;
  return <span className={`mc-word zone-takes${n.refuses ? ' full' : ''}`} title={n.refuses ? `It starts no new worker: ${n.refuses}` : 'Memory its sessions take together'} data-testid="zone-takes">{n.refuses ? 'no room' : sessionsText(n)}</span>;
}

/** On the computers' page: the same in full, and the computer's own memory. */
export function ComputerTakes({ id }: { id: string }) {
  const n = useResources(ofNode(id));
  if (!n) return null;
  return (
    <div className="muted small" data-testid="computer-takes">
      Its sessions take {sessionsText(n)}{n.limitMb === null ? ', no limit set' : ', your limit'} · {memText(n.memMb)} of {memText(n.totalMb)} memory in use
      {n.refuses && <div className="takes-full" data-testid="computer-full">It starts no new worker: {n.refuses}</div>}
    </div>
  );
}

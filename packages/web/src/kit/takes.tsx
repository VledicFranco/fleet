// What a session or a computer takes, in words (O-12). Each figure reads its own, so a new reading draws the figure again and never the
// card, the zone or the page around it; where nothing is known, nothing is drawn.
import type { NodeResources } from '@fleet/protocol';
import { useResources } from '../data/index.ts';
import { cpuText, fullText, memText } from './format.ts';
import { Icon } from './icons.tsx';

const ABOUT = 'Memory and CPU it takes with everything it started. CPU is in % of one core: 250% is two and a half cores';

/** `short`: on a card of the map, where its name needs the room; whoever hears the card hears «CPU» too. */
export function SessionTakes({ id, short = false }: { id: string; short?: boolean }) {
  const [mem, cpu] = useResources((nodes) => {
    for (const n of nodes) for (const s of n.sessions) if (s.sessionId === id) return `${memText(s.memMb)}|${s.cpuPct === null ? '' : cpuText(s.cpuPct)}`;
    return '|';
  }).split('|');
  if (!mem) return null;
  return (
    <span className={short ? 'mc-flag' : undefined} title={ABOUT} data-testid="session-takes">
      {!short && <Icon name="gauge" size={13} />}<span>{mem}{cpu && (short ? <> {cpu}<span className="sr"> CPU</span></> : ` · ${cpu} CPU`)}</span>
    </span>
  );
}

const ofNode = (id: string) => (nodes: readonly NodeResources[]) => nodes.find((n) => n.nodeId === id)?.node ?? null;

/**
 * On the head of a computer's zone, beside its name: what its sessions take together, or that it starts no new worker. A refusal without
 * a limit is a limit it cannot read (@fleet/node resources), which is the owner's to put right.
 */
export function ZoneTakes({ id }: { id: string }) {
  const n = useResources(ofNode(id));
  if (!n || (!n.sessionsMb && !n.refuses)) return null;
  const text = n.refuses ? (n.limitMb === null ? 'fix limit' : 'no room') : n.limitMb === null ? memText(n.sessionsMb) : fullText(n.sessionsMb, n.limitMb);
  return <span className={`mc-word zone-takes${n.refuses ? ' full' : ''}`} title={n.refuses ? `It starts no new worker: ${n.refuses}` : n.limitMb === null ? 'Memory its sessions take together' : `Its sessions take ${memText(n.sessionsMb)} of ${memText(n.limitMb)}, your limit`} data-testid="zone-takes">{text}</span>;
}

/** On the computers' page: the same in full, and the computer's own memory. */
export function ComputerTakes({ id }: { id: string }) {
  const n = useResources(ofNode(id));
  if (!n) return null;
  return (
    <div className="muted small" data-testid="computer-takes">
      Its sessions take {memText(n.sessionsMb)}{n.limitMb !== null ? ` of ${memText(n.limitMb)}, your limit` : n.refuses ? '' : ', no limit set'} · {memText(n.memMb)} of {memText(n.totalMb)} memory in use
      {n.refuses && <div className="takes-full" data-testid="computer-full">It starts no new worker: {n.refuses}</div>}
    </div>
  );
}

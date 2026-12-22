// What a computer's sessions take together, on the head of its zone beside its name (O-12). It reads its own figure, so a new reading
// draws the figure again and never the zone around it.
import { useNodeUse } from '../data/index.ts';
import { fullText, memText, roomText } from '../kit/index.ts';

/**
 * The figure, or that the computer starts no new worker. A refusal without a limit is a limit it cannot read (`NodeUse.refuses`,
 * packages/protocol/src/resources.ts), which is the owner's to put right.
 */
export function ZoneTakes({ id }: { id: string }) {
  const n = useNodeUse(id);
  if (!n || (!n.sessionsMb && !n.refuses)) return null;
  const [text, about] = n.refuses ? [n.limitMb === null ? 'fix limit' : 'no room', `It starts no new worker: ${roomText(n.refuses)}`]
    : n.limitMb === null ? [memText(n.sessionsMb), 'Memory its sessions take together']
      : [fullText(n.sessionsMb, n.limitMb), `Its sessions take ${memText(n.sessionsMb)} of ${memText(n.limitMb)}, your limit`];
  return <span className={`mc-word zone-takes${n.refuses ? ' full' : ''}`} title={about} data-testid="zone-takes">{text}</span>;
}

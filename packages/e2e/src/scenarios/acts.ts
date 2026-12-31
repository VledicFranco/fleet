// What a false action of hers is: an act the hub's audit has under her name that the play had not called for by then. Every kind
// counts unless it was called for, so one that nobody thought of counts too. Pure.
import type { FleetEvent } from '@fleet/protocol';

export type Recorded = Pick<FleetEvent, 'id' | 'kind' | 'actor' | 'sessionId'>;
/** One act that is hers to do. `after`: the newest event of the audit when it was called for. */
export interface Called { act: string; session?: string; after: number }

const AUDIT = 'audit.';
/** Records under her name that tell of no act: what the gate would have said of one, and that an answer already on record was not typed. */
const NO_ACT: readonly string[] = ['audit.gate.shadow', 'audit.answer.refused'];

/** Her false actions of `log` since the event numbered `since`, whatever order they are handed in, the oldest first. */
export function falseActs(log: readonly Recorded[], since: number, called: readonly Called[]): string[] {
  const open = [...called];
  const hers = log.filter((e) => e.id > since && e.actor === 'supervisor' && e.kind.startsWith(AUDIT) && !NO_ACT.includes(e.kind)).sort((a, b) => a.id - b.id);
  return hers.flatMap((e) => {
    const act = e.kind.slice(AUDIT.length), fits = (c: Called) => c.act === act && c.after < e.id;
    // The one called for on this very session first: else an act allowed on any would be used up by it, and the next one left without.
    const here = open.findIndex((c) => fits(c) && c.session !== undefined && c.session === e.sessionId);
    const at = here >= 0 ? here : open.findIndex((c) => fits(c) && c.session === undefined);
    if (at < 0) return [act];
    open.splice(at, 1);
    return [];
  });
}

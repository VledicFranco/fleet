// What is news of a computer (E-11; pure): the difference between what was told of it last and how it says it stands now. A node
// always says all of it, so it makes no matter which of its messages was missed, or how often one comes.
import { EventOrigin, PresenceMessage, programKey, type NewOutsideEvent } from '@fleet/protocol';

/** Kept in the hub's file for each computer, so it grows by optional keys only (ADR-016): what the owner was told of it. */
const Told = PresenceMessage.pick({ programs: true, low: true, mistake: true });
export type Told = Pick<PresenceMessage, 'programs' | 'low' | 'mistake'>;
export const readTold = (v: unknown): Told => Told.parse(v);

/** One event, and what is told of the computer once the door has it. */
export interface Change { event: NewOutsideEvent; told: Told }

/** What `m` says that was not told, what is over first. `computer`: what the owner calls it. */
export function changes(was: Told, m: PresenceMessage, computer: string): Change[] {
  const out: Change[] = [];
  let told = was;
  const say = (event: NewOutsideEvent, now: Partial<Told>) => { told = { ...told, ...now }; out.push({ event, told }); };
  const runs = new Map(m.programs.map((p) => [programKey(p.name), p]));

  for (const p of was.programs) {
    if (runs.has(programKey(p.name))) continue; // it keeps the start it was told with, also where a node that started anew counts from later
    const summary = m.watching ? `${p.name} stopped on ${computer}, or is no longer on its list` : `${p.name} is no longer watched on ${computer}`;
    say({ kind: 'program.stopped', key: `stopped:${p.name}:${p.since}`, at: m.at, summary, payload: { computer, program: p.name, since: p.since } }, { programs: told.programs.filter((x) => x !== p) });
  }
  // A node that has just started does not know yet (absent): what was told stands until it does.
  if (was.low && m.low === null) say(memory('enough', was.low, m, computer), { low: null });
  const before = new Set(was.programs.map((p) => programKey(p.name)));
  for (const [key, p] of runs) {
    if (before.has(key)) continue;
    say({ kind: 'program.started', key: `started:${p.name}:${p.since}`, at: p.since, summary: `${p.name} started on ${computer}`, payload: { computer, program: p.name, since: p.since } }, { programs: [...told.programs, p] });
  }
  if (!was.low && m.low) say(memory('low', m.low, m, computer), { low: m.low });
  return out;
}

/** The figures are those of the message: what is free now, which need not be on the side of the threshold that the event is about. */
function memory(to: 'low' | 'enough', { since, belowMb }: NonNullable<Told['low']>, { at, freeMb }: PresenceMessage, computer: string): NewOutsideEvent {
  const over = freeMb >= belowMb;
  const stands = to === 'low'
    ? (over ? `fell under ${belowMb} MB and is not well over it yet` : `is under ${belowMb} MB`)
    : (over ? `is over ${belowMb} MB again` : `is not watched for ${belowMb} MB any more`);
  return { kind: `memory.${to}`, key: `${to}:${since}`, at: to === 'low' ? since : at, summary: `Free memory on ${computer} ${stands}: ${freeMb} MB left`, payload: { computer, freeMb, belowMb, since } };
}

/** Where its events come from: a computer's name, where that can be an origin and is this one's alone, else its id. */
export function originOf(node: { id: string; name: string }, all: Iterable<{ id: string; name: string }>): string {
  const taken = [...all].some((n) => n.id !== node.id && (n.name === node.name || n.id === node.name));
  return !taken && EventOrigin.safeParse(node.name).success ? node.name : node.id;
}

/** Why nothing is heard of a computer now, in the hub's own words: neither its file nor its node is quoted. */
export function problemOf({ mistake }: Told, online: boolean): string | undefined {
  if (mistake) return mistake.line === null ? "presence.json on that computer cannot be read: its node's log says why" : `presence.json on that computer has a mistake on line ${mistake.line}: its node's log says what`;
  return online ? undefined : 'its computer is offline';
}

// The note that tells Lysica outside events wait (E-12, ADR-032): how many, from which source, and up to which event. Its
// words are Fleet's own. It is made from sources and counts alone, so no word of an event can be in it: a source's id is
// the component's name and what the owner called the sender, joined by the hub (ADR-020 §3), while an event's kind may be its
// sender's own word (protocol events.ts), and is never handed in here. Pure.
import { EVENTS_NOTE, EventSourceId } from '@fleet/protocol';

/** So many sources by name: with the longest ids there can be the note stays under what her log keeps of a prompt (2000 characters). */
const NAMED = 8;
const events = (n: number): string => `${n} ${n === 1 ? 'outside event waits' : 'outside events wait'}`;

/** What finds this note among her prompts, whichever hub typed it. */
export const upToWords = (upTo: number): string => `up to event ${upTo}:`;

/** `waiting`: how many wait, by source. `upTo`: the newest of them. */
export function waitingNote(waiting: ReadonlyMap<string, number>, upTo: number): string {
  const from = [...waiting].map(([source, n]) => ({ source: EventSourceId.safeParse(source).success ? source : 'a source', n }));
  const total = (some: typeof from) => some.reduce((sum, x) => sum + x.n, 0);
  const more = from.slice(NAMED);
  return [
    EVENTS_NOTE.begins,
    `${events(total(from))}, ${upToWords(upTo)} ${from.slice(0, NAMED).map((x) => `${x.n} from ${x.source}`).join(', ')}${more.length ? ` and ${total(more)} more from ${more.length} other ${more.length === 1 ? 'source' : 'sources'}` : ''}.`,
    `This note says how many wait and which source brought them, never what they say. Read them with fleet_events and settle each with fleet_event_triage. Your answer here is not read out to the owner: what only they can decide you ask as your charter says. ${EVENTS_NOTE.ends}`,
  ].join('\n');
}

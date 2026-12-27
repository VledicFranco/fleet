// What Lysica is told of workers that stand still, and what the owner is asked about one (ADR-038). Pure. Her note is Fleet's words, ids
// and states alone: no name, no folder and no word of a worker is ever handed to it. A card names the session, between quotes.
import { clip, oneLine } from '@fleet/harness';
import { asIdentifier, CARD_LIMITS, IDLE_NOTE, NAME_SHOWN_MAX, type NewDecisionCard, type StandingState } from '@fleet/protocol';
import { IDLE, type AskWhy } from './rules.ts';

/** So many are named in a note, and the rest counted. */
const LISTED = 8;
const SAYS: Record<StandingState, string> = { idle: 'idle', 'awaiting-permission': 'waits for a permission', limited: 'out of usage' };

/** Words of a note no other note has: how her log is asked for it. */
export const noteNumber = (no: number): string => `(note ${no} on workers)`;

export function standingNote(due: ReadonlyArray<{ id: string; state: StandingState }>, no: number): string {
  const more = due.length - LISTED;
  return [
    `${IDLE_NOTE.begins} ${due.length} ${due.length === 1 ? 'waits' : 'wait'} for your decision ${noteNumber(no)}:`,
    ...due.slice(0, LISTED).map((w) => `- ${asIdentifier(w.id, NAME_SHOWN_MAX) ?? 'one whose id cannot be shown'}: ${SAYS[w.state]}`),
    ...(more > 0 ? [`and ${more} more`] : []),
    `fleet_idle says since when each stands still, what you may do there and how the owner wants it. Read a worker before you decide, and take one step for each: a prompt, an answer, another account, its end, a question to the owner, or fleet_idle_leave. ${IDLE_NOTE.ends}`,
  ].join('\n');
}

export const GO_ON = 'go-on', END = 'end', LEAVE = 'leave';
/** What the owner is asked once she is told no more. Nobody is told the answer: the hub does it (desk.ts). */
export function whatNowCard(session: string, name: string, commander: string, why: AskWhy): NewDecisionCard {
  const called = clip(oneLine(name).replaceAll('«', '"').replaceAll('»', '"'), 60);
  return {
    what: clip(`«${called}» stands still. What should become of it?`, CARD_LIMITS.what),
    why: clip(why === 'rounds'
      ? `${commander} was told ${IDLE.rounds} times that it stands still, and you wrote nothing there meanwhile. Fleet tells ${commander} no more of it until you decide.`
      : `Fleet told ${commander} twice that it stands still, and nothing came of it.`, CARD_LIMITS.why),
    options: [
      { id: GO_ON, label: `Let ${clip(commander, 20)} go on with it`, cost: `Up to ${IDLE.rounds} more turns, then you are asked again` },
      { id: END, label: 'End it', cost: 'What it has not finished stays so; it can be started again' },
      { id: LEAVE, label: 'Leave it there', cost: 'It waits until you write to it' },
    ],
    // Names the worker, so that nothing else is decided about it while this waits: no rule ends it (rule-ports.ts).
    worker: { session, step: 'end', option: END },
    recommend: why === 'rounds' ? LEAVE : GO_ON,
    undo: 'You can write to it, or start it again, at any time.',
  };
}

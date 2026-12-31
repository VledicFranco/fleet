// What Lysica is told of workers that stand still, and what the owner is asked about one (ADR-038). Pure. Her note is Fleet's words, ids
// and states alone: no name, no folder and no word of a worker is ever handed to it. A card names the session, between quotes.
import { clip, oneLine } from '@fleet/harness';
import { accountRefused, asIdentifier, CARD_LIMITS, IDLE_NOTE, NAME_SHOWN_MAX, planRefused, type AccountInfo, type NewDecisionCard, type SessionInfo, type StandingState } from '@fleet/protocol';
import { CHOOSING } from '../rules/index.ts';
import { IDLE, type AskWhy } from './rules.ts';

/** So many are named in a note, and the rest counted. */
const LISTED = 8;
const SAYS: Record<StandingState, string> = { idle: 'idle', 'awaiting-permission': 'waits for a permission', limited: 'out of usage' };

const PLAN = { refused: 'its account\'s plan ended or is unpaid', again: 'stopped on its account, which can be used again' };

/**
 * How it stands with the plan of the account a session stopped on, by the account as it is now, for it may be paid for since: refused, or to be used again. Undefined: it is out of
 * usage, or the session did not stop. Where the account says nothing of it now (logged out, not known), what the session was told as it stopped counts.
 */
export function planNow(s: Pick<SessionInfo, 'state' | 'limitHit'>, a: Pick<AccountInfo, 'status' | 'depletedReason'> | undefined): keyof typeof PLAN | undefined {
  if (s.state !== 'limited') return undefined;
  if (a?.status === 'depleted') return accountRefused(a) ? 'refused' : undefined;
  return !planRefused(s.limitHit?.message) ? undefined : a?.status === 'ready' ? 'again' : 'refused';
}

/** Words of a note no other note has: how her log is asked for it. */
export const noteNumber = (no: number): string => `(note ${no} on workers)`;

/** `plan`: see `planNow`. `ownerEnds`: they chose to end it, and that could not be done. `chooses`: what it asks is no permission: Claude's own question, with answers of its own. */
export function standingNote(due: ReadonlyArray<{ id: string; state: StandingState; plan?: keyof typeof PLAN; ownerEnds?: boolean; chooses?: boolean }>, no: number): string {
  const more = due.length - LISTED;
  return [
    `${IDLE_NOTE.begins} ${due.length} ${due.length === 1 ? 'waits' : 'wait'} for your decision ${noteNumber(no)}:`,
    ...due.slice(0, LISTED).map((w) => `- ${asIdentifier(w.id, NAME_SHOWN_MAX) ?? 'one whose id cannot be shown'}: ${w.chooses ? CHOOSING : w.plan ? PLAN[w.plan] : SAYS[w.state]}${w.ownerEnds ? '; the owner chose to end it, and that could not be done' : ''}`),
    ...(more > 0 ? [`and ${more} more`] : []),
    `fleet_idle says since when each stands still, what you may do there and how the owner wants it. Read a worker before you decide, and take one step for each: a prompt, an answer, another account, its end where may.end says so, a question to the owner that names it in worker, or fleet_idle_leave. ${IDLE_NOTE.ends}`,
  ].join('\n');
}

export const GO_ON = 'go-on', END = 'end', LEAVE = 'leave';
/** What the owner is asked once she is told no more. Nobody is told the answer: the hub does it (desk.ts). */
export function whatNowCard(session: string, name: string, commander: string, why: AskWhy): NewDecisionCard {
  const called = clip(oneLine(name).replaceAll('«', '"').replaceAll('»', '"'), 60);
  return {
    what: clip(`What should become of «${called}»?`, CARD_LIMITS.what), // as true where it goes on by itself and stops again meanwhile
    why: clip(why === 'rounds'
      ? `${commander} was told ${IDLE.rounds} times that it stands still, and you wrote nothing there meanwhile. Fleet tells ${commander} no more of it until you decide.`
      : `Fleet told ${commander} twice that it stands still, and nothing came of it.`, CARD_LIMITS.why),
    options: [
      { id: GO_ON, label: `Let ${clip(commander, 20)} go on with it`, cost: `Up to ${IDLE.rounds} more turns, then you are asked again` },
      { id: END, label: 'End it', cost: 'What it has not finished stays so; it can be started again' },
      { id: LEAVE, label: 'Leave it there', cost: `Nobody is told of it until you or ${clip(commander, 20)} write to it` },
    ],
    worker: { session, step: 'end', option: END },
    recommend: why === 'rounds' ? LEAVE : GO_ON,
    undo: 'You can write to it, or start it again, at any time.',
  };
}

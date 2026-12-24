// What the session whose work was cut is told, and what the owner is asked about it (ADR-035). Pure. The session is told Fleet's words
// alone: no name, no screen and nobody's words are in them. A card names the session, between quotes.
import { clip, oneLine } from '@fleet/harness';
import { CARD_LIMITS, promptWords, RESTART_NOTE, type NewDecisionCard, type SessionInfo } from '@fleet/protocol';
import { AGAIN_MS, type AskedWhy, type CutWork, type LeftWhy } from './rules.ts';

type Cut = CutWork['cut'];

/** How long ago it was last seen at work, said from an hour on: what it had read may be old. */
const sinceWords = (ms: number | null): string => {
  if (ms === null || ms < AGAIN_MS) return '';
  const hours = Math.round(ms / 3_600_000), days = Math.round(hours / 24);
  return `You were last seen at work about ${hours < 48 ? `${hours} hour${hours === 1 ? '' : 's'}` : `${days} days`} ago: what you had looked up may have changed since. `;
};

/** The note that has the session go on: a prompt of Fleet's own, typed once. */
export const goOnNote = (cut: Cut, since: number | null = null): string => [
  `${RESTART_NOTE.begins} and that cut your work off ${cut === 'question' ? 'while a question of yours waited for an answer: nobody\'s answer reached you' : 'in the middle of your turn'}.`,
  `${sinceWords(since)}Look first at what is already done: the step that was under way may have happened, whole or in part. Check that before you do it again, above all where it sends, pays, publishes or deletes something.`,
  `Then go on with what you had been asked to do, and no further. ${RESTART_NOTE.ends}`,
].join('\n');

/** Whether a prompt holds every word of that note (its opening anybody can type), whatever it says of how long ago that was: this is worked out as it is typed. */
export function holdsGoOn(cut: Cut, prompt: string): boolean {
  const [begins, ...rest] = goOnNote(cut).split('\n'), words = promptWords(prompt);
  return [begins, rest.join('\n')].every((part) => words.includes(promptWords(part)));
}

const LEFT: Record<LeftWhy, string> = {
  prompted: 'it was given something to do already',
  stopped: 'somebody had stopped it',
  replaced: 'another session took its place',
  task: 'its task has ended',
  ended: 'it ended',
  fresh: 'its conversation was not there to be resumed, so it starts anew and knows nothing of that work',
};
export const leftWhy = (why: LeftWhy): string => LEFT[why];

const ASKED: Record<AskedWhy, string> = {
  twice: 'What it does may be what brings its computer down, so Fleet does not start it a third time by itself.',
  undecided: 'You had not said yes to going on after the restart before this one, so this one is yours to decide too.',
  'long-ago': 'It came back more than an hour ago, while no hub was there to have it go on: things may have moved on since.',
  'switched-off': 'You had Fleet type nothing by itself to have a session go on (FLEET_ROTATE_RESUME_PROMPT is empty).',
};
export const askedWhy = (why: AskedWhy): string => ASKED[why];

/**
 * Why what has it go on did not go in: it was never ready in time (`late`), its computer would not type it (`refused`), or it may have been typed and
 * nothing says it was taken (`unsure`). In Fleet's words: a computer's own are on the log, never on a card, which the owner reads as Fleet's.
 */
export function notInWhy(how: 'late' | 'refused' | 'unsure', s: Pick<SessionInfo, 'state'> | undefined): string {
  const why = how === 'refused' ? 'words stand in its prompt box, or its computer could not see that it is empty'
    : how === 'unsure' ? 'nothing says that it took the note' : s && s.state !== 'idle' ? `it was not ready for a prompt (${s.state})` : 'you were writing there, or its computer was away';
  return `Fleet could not have it go on by itself: ${why}.`;
}

export const GO = 'go-on', LEAVE = 'leave';
/** What the owner is asked. Whatever they choose, the session is told as after every card (cards/words.ts): the label says all it is to do. */
export function goOnCard(name: string, cut: Cut, why: string, twice: boolean): NewDecisionCard {
  const called = clip(oneLine(name).replaceAll('«', '"').replaceAll('»', '"'), 60);
  return {
    what: clip(`«${called}» was cut ${twice ? 'twice within an hour' : 'off'} by a restart of its computer. Should it go on?`, CARD_LIMITS.what),
    why: clip(`${cut === 'question' ? 'A question of its waited for an answer, which is lost.' : 'It was in the middle of its turn.'} ${why}`, CARD_LIMITS.why),
    options: [
      { id: GO, label: 'Look at what is done, then go on', cost: 'What was under way may have happened already: it checks that first' },
      { id: LEAVE, label: 'Leave it there', cost: 'Its work stays as it is, unfinished' },
    ],
    recommend: GO,
    undo: 'You can stop it, or write to it, at any time.',
  };
}

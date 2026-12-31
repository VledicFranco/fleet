// The owner's daily journeys: what they say, when it is over, the screens they cross, the most each may take on a phone, and what
// excuses one that takes more today. How each is walked: walks.ts. What the numbers mean, and how a record goes: README.md.
import type { Cost, Miss } from './rules.ts';

/** To look something up or to answer it, to give an order, to read the week. A limit never moves to make a run pass. */
const LOOK: Cost = { seconds: 10, touches: 1 }, ORDER: Cost = { seconds: 20, touches: 2 }, WEEK: Cost = { seconds: 30, touches: 2 };

export interface Journey {
  n: number;
  /** The owner's words. */
  says: string;
  /** When it is over: known, or done. */
  over: string;
  screens: readonly string[];
  limit: Cost;
  record?: Miss;
  /** Written down, and not run: its result cannot be reached yet. The task that makes it possible gives it its walk; the epic where no task does. */
  waits?: string;
}

const CANVAS = 'the canvas', TRAY = 'the tray', TALK = 'her conversation', SESSION = 'the session\'s page', LOG = 'the audit log', LIST = 'the list of everything';

export const JOURNEYS: readonly Journey[] = [
  { n: 1, says: 'Does anything need me?', over: 'known when the owner knows whether a decision waits', screens: [CANVAS], limit: LOOK,
    record: { task: 'B-16', why: 'the first screen says in a few words whether a decision waits', seconds: 20.25, touches: 0 } },
  { n: 2, says: 'She asked while the phone was in my pocket', over: 'done when Lysica\'s card is answered', screens: [CANVAS, TRAY], limit: LOOK,
    record: { task: 'B-16', why: 'what asks stands alone on the screen, in fewer words', seconds: 28.5, touches: 1 } },
  { n: 3, says: 'Get this done', over: 'done when the page says it has started', screens: [TALK], limit: ORDER },
  { n: 4, says: 'Is it working?', over: 'known when the page says which job is at work', screens: [CANVAS], limit: LOOK,
    record: { task: 'B-16', why: 'the first screen says in a few words what is at work', seconds: 25.5, touches: 1 } },
  { n: 5, says: 'Is it done?', over: 'known when the page says that it is over and not solved', screens: [CANVAS], limit: LOOK,
    record: { task: 'B-16', why: 'the first screen says in a few words what ended', seconds: 25, touches: 0 } },
  { n: 6, says: 'May it write this file?', over: 'done when the file is there', screens: [CANVAS, TRAY], limit: LOOK,
    record: { task: 'B-16', why: 'what asks stands alone on the screen', seconds: 20.25, touches: 1 } },
  { n: 7, says: 'An account ran out', over: 'known when the page says that the work goes on elsewhere, or until when it waits', screens: [CANVAS, SESSION], limit: LOOK,
    record: { task: 'B-16', why: 'the page says by itself where the work went on', seconds: 31.5, touches: 1 } },
  { n: 8, says: 'A computer is away', over: 'known when the page names it as away', screens: [CANVAS], limit: LOOK,
    record: { task: 'B-16', why: 'the first screen says in a few words what is away', seconds: 23.5, touches: 1 } },
  { n: 9, says: 'The update failed', over: 'known when the page says that it did not go out', screens: [CANVAS, LIST], limit: LOOK,
    record: { task: 'B-16', why: 'the page says by itself that an update failed', seconds: 47.5, touches: 2 } },
  { n: 10, says: 'What did she do this week?', over: 'known when her acts of the week are read', screens: [CANVAS, LOG], limit: WEEK,
    record: { task: 'V-14', why: 'her week stands in a short review', seconds: 41.25, touches: 3 } },
  { n: 11, says: 'Later, I am at the till', over: 'done when the card is put off and comes back by itself', screens: [TRAY], limit: LOOK, waits: 'B-16' },
  { n: 12, says: 'Don\'t ask me that again', over: 'done when her card\'s answer is a rule', screens: [TRAY], limit: LOOK, waits: 'H-10' },
  { n: 13, says: 'Remind me every Friday', over: 'done when the page says that she will', screens: [TALK], limit: { seconds: 15, touches: 2 }, waits: 'A-12' },
];

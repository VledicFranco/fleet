// What the owner has yet to hear of work that ended (A-25, ADR-041): which ends they have not seen, and what Lysica said of them. Both go by the last
// reply of hers they saw, which their page keeps on the hub. Zod-free: the hub and the page go by this one rule.
import type { TaskInfo } from './model.ts';

/** The page's key for the newest reply of hers the owner saw, on whichever device: that event's number in the hub's log (`/api/state`). There it only moves forward. */
export const LAST_SEEN = 'lysica.seen';

/** Whether the owner has yet to see that this task ended: she is still to be told of it, or they saw no reply of hers since she was. Never of one nobody is told of. */
export const endUnseen = (t: Pick<TaskInfo, 'toldIn'>, seen: number): boolean => t.toldIn !== undefined && (t.toldIn === null || t.toldIn > seen);

/** What she answered to one note that tasks ended, while the owner has not seen it: the reply, as `lastReply` has one, and the tasks that note told her of. */
export interface EndedWork { id: number; at: string; text: string; tasks: number[] }

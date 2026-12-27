// The note that tells Lysica which tasks she started ended (A-25, ADR-041): of each its number, whether it is solved, how many tries it took and
// the closed word for why not. Its words are Fleet's own: the brief, the folder, the worker's name and what a computer said of a task are never
// handed in, so no word anybody chose can be in it. Pure.
import { TASKS_NOTE, type TaskResidual } from '@fleet/protocol';

/** How a task ended, as the note has it. `owner`: they confirmed it themselves. */
export interface TaskEnd { id: number; solved: boolean; owner: boolean; tries: number; why: TaskResidual | null }

/** So many by number, and the rest counted: with the longest the note stays under what her log keeps of a prompt (2000 characters). */
const LISTED = 20;
const tries = (n: number): string => (n === 0 ? 'never begun' : `${n} ${n === 1 ? 'try' : 'tries'}`);

/** Words of a note no other note has: how her log is asked for it. */
export const noteNumber = (no: number): string => `(note ${no} on tasks)`;

/**
 * What failed comes first: that is hers to do something about. `again`: a note before this one was typed for some of them, and nothing says that a turn on
 * it ended: she may have filed the work again in it, or in one the owner had her go on with, which her log does not tell from any other.
 */
export function endedNote(ends: readonly TaskEnd[], no: number, again = false): string {
  const sorted = [...ends].sort((a, b) => Number(a.solved) - Number(b.solved) || a.id - b.id), more = sorted.length - LISTED;
  return [
    `${TASKS_NOTE.begins} ${sorted.length} ${noteNumber(no)}:`,
    ...sorted.slice(0, LISTED).map((t) => `- task ${t.id}: ${t.solved ? 'solved' : 'not solved'}, ${tries(t.tries)}${t.owner ? ', confirmed by the owner' : ''}${t.why ? `, ${t.why}` : ''}`),
    ...(more > 0 ? [`and ${more} more, in fleet_tasks`] : []),
    ...(again ? ['Some of these may be a repeat: an earlier note on them was lost, or the turn on it broke off. Before you file one again, look whether that was done already: in fleet_tasks, and what each newer one is for in fleet_task_brief.'] : []),
    `What each was for is in fleet_task_brief. One that is not solved is yours first: decide now what you do about it, and where the same work failed twice ask the owner instead of filing it a third time. Then tell the owner, in one short sentence for each: what they have now, or what is missing and what you do about it. ${TASKS_NOTE.ends}`,
  ].join('\n');
}

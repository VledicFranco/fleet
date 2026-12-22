// A task's status and reason in the owner's words (UX rule 8). Pure but for the commander's name, which Fleet's own reasons
// say by the name she goes by (`named`); a reason Fleet does not know is shown as it came. The canvas's cards and the list use them.
import { roomKind } from '@fleet/protocol/browser';
import { named } from '../data/index.ts';
import { roomText } from './format.ts';

const STATUS: Record<string, string> = {
  queued: 'waiting for a worker', working: 'working', verifying: 'checking', suspended: 'waits for you',
  solved: 'solved', residual: 'ended unsolved', canceled: 'canceled',
};

const REASON: Record<string, string> = {
  folder_busy: 'another worker is in that folder', worktree_removing: 'a removed session\'s separate copy is still being deleted there',
  no_account: 'no account with headroom', supervisor_budget: 'Lysica\'s budget has no worker free', spawn_failed: 'the worker could not start',
  check_failed: 'the check kept failing', check_unavailable: 'that computer cannot check files yet (update it)',
  worker_exited: 'the worker went away', deadline: 'ran out of time', owner_rejected: 'you rejected it', retry_dismissed: 'you dismissed its retry', canceled: 'canceled',
};

export const taskStatusText = (s: string): string => STATUS[s] ?? s;

/** The hub's closed codes read as sentences, also what a task that ran out of time had waited for; its own sentences pass through. */
export const taskReasonText = (r: string): string => (Object.hasOwn(REASON, r) ? named(REASON[r]) : roomKind(r) ? `its computer starts no new worker: ${roomText(r)}` : r
  .replace(/^deadline: (.+?) \((.+)\)$/, (_, why: string, last: string) => `${named(REASON.deadline)}: ${why} (${taskReasonText(last)})`)
  .replace(/^refused: (\w+)$/, 'the file could not be checked ($1)'));

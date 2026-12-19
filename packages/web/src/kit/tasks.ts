// A task's status and reason in the owner's words (UX rule 8; RFC 002 A-4). Pure: the dashboard's Tasks panel uses them.

const STATUS: Record<string, string> = {
  queued: 'waiting for a worker', working: 'working', verifying: 'checking', suspended: 'waits for you',
  solved: 'solved', residual: 'ended unsolved', canceled: 'canceled',
};

const REASON: Record<string, string> = {
  folder_busy: 'another worker is in that folder', no_account: 'no account with headroom', supervisor_budget: 'Lysica\'s budget has no worker free', spawn_failed: 'the worker could not start',
  check_failed: 'the check kept failing', check_unavailable: 'that computer cannot check files yet (update it)',
  worker_exited: 'the worker went away', deadline: 'ran out of time', owner_rejected: 'you rejected it', retry_dismissed: 'you dismissed its retry', canceled: 'canceled',
};

export const taskStatusText = (s: string): string => STATUS[s] ?? s;

/** The hub's closed codes read as sentences; its own sentences pass through. */
export const taskReasonText = (r: string): string => REASON[r] ?? r.replace(/^refused: (\w+)$/, 'the file could not be checked ($1)');

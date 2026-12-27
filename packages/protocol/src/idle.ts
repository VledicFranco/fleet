// Workers that stand still (ADR-038): what Lysica may decide about one, what she is told of them, and how the owner wants workers
// managed. Types and closed lists alone: the browser bundle uses them too.

/** The steps a worker that stands still can be given: a prompt, an answer to its question, another account, its end, or none for now. */
export const WORKER_STEPS = ['go-on', 'answer', 'handoff', 'end', 'leave'] as const;
export type WorkerStep = (typeof WORKER_STEPS)[number];

/** Why one is left as it is: the owner goes on there, it waits for other work, or something it started still runs. */
export const LEAVE_REASONS = ['owner-goes-on', 'waits-for-other-work', 'still-running'] as const;
export type LeaveReason = (typeof LEAVE_REASONS)[number];
/** For how many hours one may be left. */
export const LEAVE_HOURS = { min: 1, max: 24 } as const;

/** The states a worker stands still in. */
export const STANDING_STATES = ['idle', 'awaiting-permission', 'limited'] as const;
export type StandingState = (typeof STANDING_STATES)[number];

/** Why she is not told of one now, though it stands still: the owner's words were the last there lately, something waits for them or is on its way there, its task goes on, or ended and she is being told so by itself or was just now, or it was left. */
export const QUIET_WHYS = ['too-soon', 'owner-there', 'card', 'suggestion', 'cut-work', 'on-its-way', 'task', 'left', 'told', 'owner-asked'] as const;
export type QuietWhy = (typeof QUIET_WHYS)[number];

/** A worker that stands still, in states and counts alone. */
export interface StandingWorker {
  session: string;
  state: StandingState;
  since: string;
  /** Something it started takes the processor. One that waits quietly does not show. Null: not known. */
  runs: boolean | null;
  /** Whose credential started it, or started it again since it ended, by handing it on too where that was the owner. Null: Fleet did, for a task, or it is not known. */
  startedBy: 'supervisor' | 'human' | null;
  /** What the supervisor may do there now: `suggest`: a prompt of hers waits for the owner's tap. `end`: it is hers to end by herself; of any other the owner's yes is asked, on a card or by a standing rule (ADR-030). */
  may: { prompt: 'send' | 'suggest'; act: boolean; end: boolean };
  /** They chose to end it on Fleet's own card and that could not be done: to end it is hers now, whoever started it. Until their next word there. */
  ownerEnds?: true;
  /** How often she may still be told that it is idle before the owner is asked. */
  roundsLeft: number;
  quiet?: QuietWhy;
}

/** Why no note about them goes in now: the owner switched it off, so many went in within the hour or the day, or her account runs low (then of permissions alone). */
export type IdleHeld = 'off' | 'hour' | 'day' | 'account';

/** What `GET /api/idle?brief=1` answers: what the status tells. */
export interface IdleBrief { standing: number; held?: IdleHeld; notes: { hour: number; day: number } }

/** How many preferences stand at once, how long one is, and how many of hers wait for the owner. */
export const WORKER_PREFERENCES = { standing: 20, chars: 200, proposed: 10 } as const;
/** The subject a fact about how the owner wants workers managed is kept under: reserved, as only the owner's own count. */
export const WORKERS_SUBJECT = 'workers';

/** What `GET /api/idle` answers. */
export interface IdleList extends IdleBrief { workers: StandingWorker[]; preferences: Array<{ id: number; text: string; since: string }> }

/** One that counts. `quote`: the owner's words it rests on; `from`: `decisions` for one Fleet proposed from what they decided. */
export interface WorkerPreference { id: number; text: string; since: string; quote?: string }
/** One that waits for the owner's tap, and counts for nothing until then. `words`: Lysica wrote it, on a quote of theirs; `decisions`: Fleet did. */
export interface PreferenceOffer { id: string; text: string; from: 'words' | 'decisions'; quote?: string; /** The one that counts now, which it would take the place of. */ instead?: string }

/** What her page shows of all this: whether she is told, what counts, and what waits for a tap. */
export interface WorkersPage { on: boolean; notes: { hour: number; day: number }; preferences: WorkerPreference[]; offers: PreferenceOffer[]; /** This hub keeps no memory, so no preference either. */ noMemory?: true }

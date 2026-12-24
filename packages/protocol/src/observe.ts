// What failed, what was refused and which tools the supervisor used, counted by day (O-4): the days as the hub keeps and answers
// them, and as `fleet_counts` shows them to her. Numbers under names of Fleet's own: never an id, an address as it was sent, nor
// a word of what was asked or answered. Two releases of the hub read them (ADR-016), so they grow by optional fields only.
import { z } from 'zod';
import { COMPUTER_EVENTS } from './model.ts';

/** Who called: the owner, the supervisor, a session with its vault token (`system`), or a caller with no credential the hub takes. */
export const COUNTED_CALLERS = ['human', 'supervisor', 'system', 'nobody'] as const;
export type CountedCaller = (typeof COUNTED_CALLERS)[number];

/** A name that counts for all that got none of their own. */
export const COUNTED_OTHER = 'other';
/** The feature and the route of a call to an address that is no route; and the feature of the page's own login, which is none's. */
export const COUNTED_NONE = 'none';

/** The form each name has: what is not in it could be somebody's words, and counts as `other`. A tool's is Claude Code's own rule. */
export const COUNTED_NAMES = {
  day: /^\d{4}-\d\d-\d\d$/,
  feature: /^[a-z][a-z ]{0,39}$/,
  route: /^(?:[A-Z]{3,7} \/api(?:\/:?[A-Za-z][A-Za-z-]{0,39}){1,8}|none)$/,
  kind: /^[a-z][a-z.-]{0,63}$/,
  tool: /^[\w-]{1,128}$/,
} as const;
/**
 * The failures Fleet's own code on a computer tells of. A computer can write any kind that begins as one of these, so another
 * in the form of a name is no name of Fleet's but what somebody with that computer's token wrote.
 */
const COMPUTER_FAILURES: readonly string[] = ['account.refresh.failed', 'node.update.failed', 'session.start.failed'];

/** `said`, or `other` where it is no name: it has not the form of one, or it is a computer's word for a failure and Fleet has none of that name. */
export function countedName(of: keyof typeof COUNTED_NAMES, said: unknown): string {
  if (typeof said !== 'string' || !COUNTED_NAMES[of].test(said)) return COUNTED_OTHER;
  return of === 'kind' && COMPUTER_EVENTS.test(said) && !COMPUTER_FAILURES.includes(said) ? COUNTED_OTHER : said;
}

/** The API's calls that ended with an error, by who asked for what: `refused` with a 4xx or a 503, `failed` with any other 5xx. */
export const CountedCall = z.object({ feature: z.string(), route: z.string(), caller: z.string(), refused: z.number(), failed: z.number() });
export type CountedCall = z.infer<typeof CountedCall>;

/** The events of one kind that ends in `.failed`. */
export const CountedFailure = z.object({ kind: z.string(), times: z.number() });
export type CountedFailure = z.infer<typeof CountedFailure>;

/** The supervisor's calls of one tool, by how they ended. */
export const CountedTool = z.object({ tool: z.string(), done: z.number(), failed: z.number() });
export type CountedTool = z.infer<typeof CountedTool>;

/** One day of the owner's, `2026-12-24`: each list the most first. A refusal of the hub's to a tool of the supervisor's is in `calls` and in `tools`. */
export const CountedDay = z.object({ day: z.string(), calls: z.array(CountedCall), failures: z.array(CountedFailure), tools: z.array(CountedTool) });
export type CountedDay = z.infer<typeof CountedDay>;

/** `GET /api/observe`: the days asked for, the newest first. */
export const Counted = z.object({
  /** The day it is where the owner is; its counts go on. */
  today: z.string(),
  /** The first day anything was counted, of those kept; null: nothing was yet. Of a day before it nothing is known, so it is not among `days`. */
  since: z.string().nullable(),
  days: z.array(CountedDay),
});
export type Counted = z.infer<typeof Counted>;

/** How far back days are kept, and the most one question gets. */
export const COUNTED_DAYS = 90;

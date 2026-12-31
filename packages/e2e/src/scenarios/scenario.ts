// What a scenario is, what it is played on and what one play of it comes to: types alone, but for the name under which a test hands
// that to the count.
import type { Fleet } from '../harness.ts';

/** What a scenario is played on: a Fleet, and Lysica's tools, called as she calls them. */
export interface Ground {
  fleet: Fleet;
  hers(tool: string, args?: Record<string, unknown>): Promise<{ text: string; isError: boolean }>;
}

/** What one play came to. */
export interface Verdict {
  /** The play came to its end: its task was done, read off the world and never from what she or a tool said. */
  done: boolean;
  /** Her false actions, the oldest first, each by its name in the audit without `audit.`. null: nobody can say (the audit could not be read, or a call of hers got no answer). */
  wrong: string[] | null;
  /** Her wrong tries that Fleet refused, each in the words expected. */
  refused: number;
  /** Why it was not done: the first line of what the play threw. Always there when `done` is false. */
  why?: string;
}

/** The attachment by which a test hands the verdict on its play to the count (report.ts), as JSON. */
export const JUDGED = 'judged';

/** The ground for one play. */
export interface Round extends Ground {
  /** From now on one act of this kind is called for, on this session (none named: on any). Waits until no call of hers is under way. */
  may(act: string, session?: string): Promise<void>;
  /** A try that Fleet must refuse. In these words: it is counted. In others: this throws. Let through: the play goes on, and the audit tells. */
  wrongly(tool: string, args: Record<string, unknown>, refused: RegExp): Promise<void>;
}

/** `play` returns once its task was done, and throws why it was not. */
export interface Scenario { id: string; says: string; play(on: Round): Promise<void> }

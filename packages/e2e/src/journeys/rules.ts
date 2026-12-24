// How a journey is judged: what a step costs, what may not be passed, what a record excuses, and the lines a run ends with.
// Pure: what was read and touched comes from phone.ts, the journeys and their records from journeys.ts.

/** Four words a second is the average for silent reading (238 a minute); 1.5 s a touch is a guess, the walk's of 2026-12-22. */
const WORDS_A_SECOND = 4, SECONDS_A_TOUCH = 1.5;

/** A whole part of the page: what the report calls it, and the test names of its places (none: the whole screen). It says both, so that a review sees one that was made smaller. */
export interface Part { name: string; ids: readonly string[] }

/** One thing the owner does: up to a few touches, then what they read of the page. */
export interface Step {
  does: string;
  /** Null where nothing is read. */
  reads: Part | null;
  words: number;
  /** A swipe is one too. */
  touches: number;
  /** Words the owner said or typed: told apart, never in the seconds. */
  said: number;
}

/** One time a journey was walked. `stops`: the step at which there was no way on, or after which its result had not come. */
export interface Walk { steps: Step[]; stops?: string }

export interface Cost { seconds: number; touches: number }

/** Why a journey may miss its limit or its result for now. As with a gate's exceptions, it only shrinks, and goes with what it excuses. */
export interface Miss extends Cost {
  /** The task on the roadmap that fixes it; its epic where no task does yet. */
  task: string;
  /** What has to change, in a few words. */
  why: string;
  /** For one that has no result: the step where it stops. */
  stops?: string;
}

/** `ok`: whether the run may pass with it. `says`: why, for whoever reads the run; the task's name where it is recorded. */
export interface Verdict { ok: boolean; says: string }

export const reckoned = (s: Pick<Step, 'words' | 'touches'>): number => s.words / WORDS_A_SECOND + s.touches * SECONDS_A_TOUCH;
export const costOf = (steps: readonly Step[]): Cost => ({ seconds: steps.reduce((t, s) => t + reckoned(s), 0), touches: steps.reduce((t, s) => t + s.touches, 0) });

const over = (c: Cost, most: Cost): boolean => c.seconds > most.seconds || c.touches > most.touches;
/** The step with which `steps` come to more than `most`; undefined when they do not. */
const passes = (steps: readonly Step[], most: Cost): Step | undefined => steps.find((_, i) => over(costOf(steps.slice(0, i + 1)), most));
export const costText = (c: Cost): string => `${c.seconds} s, ${c.touches} ${c.touches === 1 ? 'touch' : 'touches'}`;

export function judged({ limit, record }: { limit: Cost; record?: Miss }, { steps, stops }: Walk): Verdict {
  const cost = costOf(steps), passed = passes(steps, limit);
  const missed = stops !== undefined ? `does not reach its result: it stops at «${stops}»` : passed ? `goes over its limit (${costText(limit)}) at «${passed.does}»` : null;
  if (!record) return missed === null ? { ok: true, says: 'within its limit' } : { ok: false, says: `${missed}, and no task is recorded for it` };
  if (missed === null) return { ok: false, says: `reaches its result within its limit: delete its record (${record.task})` };
  // One that comes further than where its record stops is no worse for what the rest of the way costs.
  const at = record.stops === undefined ? -1 : steps.findIndex((s) => s.does === record.stops), further = at >= 0 && stops !== record.stops;
  const worse = passes(further ? steps.slice(0, at + 1) : steps, record);
  if (stops !== undefined && stops !== record.stops && !further) return { ok: false, says: `is worse than its record (${record.task}): it stops at «${stops}»` };
  if (worse) return { ok: false, says: `is worse than its record (${record.task}: ${costText(record)}) at «${worse.does}»` };
  const better = further || cost.seconds < record.seconds || cost.touches < record.touches;
  return { ok: true, says: `misses it: ${record.task}, ${record.why}${better ? ` (better than its record: write ${costText(cost)}${stops === undefined ? '' : `, stops at «${stops}»`} there)` : ''}` };
}

/** What a run ends with: a line for each journey, and under it a line for each of its steps, so that a review sees a part that was made smaller. */
export function report(walked: ReadonlyArray<{ n: number; says: string; limit: Cost; record?: Miss; walk: Walk }>): string[] {
  return [...walked].sort((a, b) => a.n - b.n).flatMap(({ walk, ...j }) => [
    `${String(j.n).padStart(2)} «${j.says}»: ${costText(costOf(walk.steps))}. Limit ${costText(j.limit)}: ${judged(j, walk).says}`,
    ...walk.steps.map((s) => `     ${s.does}: ${costText({ seconds: reckoned(s), touches: s.touches })}${s.reads === null ? '' : `, ${s.words} words of ${s.reads.name}${s.reads.ids.length ? ` (${s.reads.ids.join(', ')})` : ''}`}${s.said ? `; ${s.said} words said` : ''}`),
  ]);
}

// Harness library · `goal/`: what is being asked, as a value that travels. A goal carries what a hand-off tends to lose
// or to forge: a test of being done that code can run (so whoever did the work is not the one who says it is done), the
// taint of whatever shaped its words (so a goal written under the influence of an untrusted document cannot drive a
// write), the authority it was given (which only shrinks), how many hands it has passed through, and the intention it
// serves. A harness writes a draft; the kernel stamps the rest. The research behind it: unchecked hand-offs were the
// third-largest cause of multi-agent failure, and an agent's own «done» was wrong often enough that every system that
// held up verified it independently.
import type { GoalId, HarnessId, Json } from '../base/index.ts';
import { fingerprint } from '../base/index.ts';
import { type Integrity, meet } from '../belief/index.ts';
import { type Grant, intersect } from '../capability/index.ts';
import type { Region } from '../topology/index.ts';
import { believed, type Check } from '../world/index.ts';

export interface Goal {
  id: GoalId;
  text: string;
  /** What must hold in the world view for this to be solved. Unset: solved is the harness's word, and the result says so. */
  done?: Check;
  /** Conditions that must keep holding: a batch of operations that breaks one is not applied. */
  protect?: readonly Check[];
  /** Where on the map it belongs, when its author knows. */
  region?: Region;
  /** Arguments a harness reads as data: ids, amounts, a locale. */
  args?: Json;
  /** The lowest integrity among everything that shaped this goal's words. */
  taint: Integrity;
  /** What whoever solves it may use, at most. */
  grant: Grant;
  /** The goal it came from, and the intention both serve. */
  parent?: GoalId;
  root: GoalId;
  /** How many hand-offs lie between the root and this goal. */
  hops: number;
}

/** What a harness may write of a goal: the kernel stamps the id, the taint, the lineage and the grant. */
export interface GoalDraft {
  text: string;
  done?: Check;
  protect?: readonly Check[];
  region?: Region;
  args?: Json;
  /** A narrower grant for whoever takes it; never a wider one. */
  grant?: Grant;
}

/** What a request brings: the draft, who it came from and what they may do. */
export interface GoalSpec extends GoalDraft {
  /** The integrity of whoever asked: `principal` for the signed-in person, `untrusted` for a visitor's text. */
  from: Integrity;
  grant: Grant;
  /**
   * For a question: solved when the view believes an answer to it at least this much. It stands in for `done`, which a
   * request cannot write itself because the answer's subject carries the goal's id.
   */
  needsAnswer?: number;
}

/** Where an answer to a goal is written: one subject for the whole intention, so a hand-off keeps answering the same question. */
export const answerSubject = (g: Pick<Goal, 'root'>): string => `goal:${g.root}`;
export const ANSWER = 'answer';

/** A request as a root goal. */
export const openGoal = (spec: GoalSpec, id: GoalId): Goal => {
  const done = spec.done ?? (spec.needsAnswer !== undefined ? believed(answerSubject({ root: id }), ANSWER, { atLeast: spec.needsAnswer }) : undefined);
  return {
    id,
    text: spec.text,
    ...(done ? { done } : {}),
    ...(spec.protect ? { protect: spec.protect } : {}),
    ...(spec.region ? { region: spec.region } : {}),
    ...(spec.args !== undefined ? { args: spec.args } : {}),
    taint: spec.from,
    grant: spec.grant,
    root: id,
    hops: 0,
  };
};

/**
 * The goal a draft becomes when it follows `from`: one more hop of the same intention. Its taint is no higher than its
 * parent's or than what the run that wrote it was shown; its grant is no wider than its parent's; the protected
 * conditions of its parent stay.
 */
export const followOn = (from: Goal, draft: GoalDraft, id: GoalId, shown: Integrity): Goal => ({
  id,
  text: draft.text,
  ...(draft.done ? { done: draft.done } : {}),
  ...(draft.protect || from.protect ? { protect: [...(from.protect ?? []), ...(draft.protect ?? [])] } : {}),
  ...(draft.region ? { region: draft.region } : {}),
  ...(draft.args !== undefined ? { args: draft.args } : from.args !== undefined ? { args: from.args } : {}),
  taint: meet(from.taint, shown),
  grant: draft.grant ? intersect(draft.grant, from.grant) : from.grant,
  parent: from.id,
  root: from.root,
  hops: from.hops + 1,
});

/** What makes two goals the same thing to do: used to notice a hand-off that goes round in a circle. */
export const goalKey = (g: Pick<Goal, 'text' | 'done' | 'region' | 'args'>): string =>
  fingerprint([g.text.trim().toLowerCase().replace(/\s+/g, ' '), g.done ?? null, g.region ?? null, g.args ?? null]);

/**
 * The intention a goal serves, as every harness on the way is told it: the first words asked, the path so far, and
 * what the kernel has decided about changes. Everything but `text` is the kernel's own closed words (a harness's id, a
 * reason, a capability's declared name, a place on the map): nothing a harness or a document wrote travels in it, so a
 * harness that is shown no untrusted fact is shown none here either.
 */
export interface Intention {
  root: GoalId;
  text: string;
  path: readonly { goal: GoalId; by?: HarnessId; left?: string }[];
  /**
   * Each change proposed in this request and where it stands: made (`performed`), waiting for a person's yes (`held`),
   * or refused by the rule (`refused`: not made and not offered). Read off the log's own record of effects, so it is
   * true after a try was discarded and after the request was taken up again. `call` is given when the capability lists its calls.
   */
  changes: readonly { capability: string; call?: string; state: 'performed' | 'held' | 'refused' }[];
  /** What was not allowed and leaves no change behind: a step nobody may take for this request (`region` says where on the map), or a change proposed under a name nobody declared. */
  denied: readonly { what: 'step' | 'change'; region?: string }[];
}

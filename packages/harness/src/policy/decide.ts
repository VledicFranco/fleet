// Harness library · `policy/`: the two decisions code takes for a run. Which harness a goal goes to: the declarations
// filter (allowed from here, on its region or resembling its words, able to work under the goal's grant, accepting
// input as tainted as the goal), what each has shown ranks, and the harness's own look at the goal has the last word. And
// what happens to a proposed change: performed, held for a person, or refused, from its kind, its taint and whether it
// was endorsed. Both are functions of values: the same inputs give the same answer, and a trace can show why.
import type { HarnessId } from '../base/index.ts';
import { atLeast } from '../belief/index.ts';
import type { Decision, EffectClass, Intent } from '../capability/index.ts';
import type { Goal } from '../goal/index.ts';
import { ANY, type Competence, fitOf, mean, optimistic, resemblance } from '../topology/index.ts';
import type { Harness } from '../unit/index.ts';
import type { WorldView } from '../world/index.ts';
import { type EffectRules, mayHandTo, type Policy } from './policy.ts';

/** Why a harness was not a candidate for a goal. Closed words. */
export const REJECTIONS = ['tried', 'transition', 'grant', 'taint', 'region', 'declined'] as const;
export type Rejection = (typeof REJECTIONS)[number];

export interface Candidate {
  harness: Harness;
  /** How it was matched: by the goal's region, or by its words when the goal names none. */
  by: 'region' | 'words';
  /** How closely its declaration fits (region) or resembles (words) the goal. */
  fit: number;
  /** What it has shown in this region, read as the policy ranks: the estimate's mean, its optimistic reading, or a draw from it. */
  competence: number;
  score: number;
}

export interface Routing {
  candidates: Candidate[];
  rejected: { harness: HarnessId; why: Rejection }[];
}

export interface RouteInput {
  goal: Goal;
  view: WorldView;
  among: readonly Harness[];
  competence: Competence;
  policy: Policy;
  from: HarnessId | null;
  tried: ReadonlySet<HarnessId>;
  random: () => number;
}

/** The harnesses a goal may go to, best first, and why each other one may not take it. */
export function route(input: RouteInput): Routing {
  const { goal, policy } = input;
  const candidates: Candidate[] = [];
  const rejected: Routing['rejected'] = [];
  const where = goal.region ?? { skill: ANY, domain: ANY };
  for (const h of input.among) {
    const d = h.declares;
    const no = (why: Rejection): void => {
      rejected.push({ harness: d.id, why });
    };
    if (input.tried.has(d.id)) no('tried');
    else if (!mayHandTo(policy.transitions, input.from, d.id)) no('transition');
    else {
      // The place first, then the authority: «grant» and «taint» are said only of a harness that does this kind of work,
      // so a goal nobody takes can tell «nobody does that» from «the one that does may not, for this request».
      const fit = goal.region ? fitOf(d, goal.region) : resemblance(goal.text, d);
      if (goal.region ? fit <= 0 : fit < policy.routing.resemblance) no('region');
      else if (!d.needs.every((c) => goal.grant.capabilities.includes(c))) no('grant');
      // a composite reads nothing itself: each part checks its own floor when it runs, so wrapping a harness hides none of its refusals
      else if (!h.parts?.length && !atLeast(goal.taint, d.floor)) no('taint');
      else if (h.accepts && !h.accepts(goal, input.view)) no('declined');
      else {
        const rank = policy.routing.rank;
        const estimate = input.competence.of(d.id, where);
        const shown = rank === 'sample' ? input.competence.sample(d.id, where, input.random) : rank === 'optimistic' ? optimistic(estimate) : mean(estimate);
        // what it has shown ranks; how closely it declared the place breaks ties, so a specialist goes before a generalist
        candidates.push({ harness: h, by: goal.region ? 'region' : 'words', fit, competence: shown, score: shown + (goal.region ? 0.01 * fit : 0.2 * fit) });
      }
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.harness.declares.id.localeCompare(b.harness.declares.id));
  return { candidates, rejected };
}

export interface EffectVerdict {
  decision: Decision;
  /** A closed word: `not_granted`, `not_an_effect`, `endorsed`, `always_endorsed`, `tainted` (of a refusal and of a hold), `allowed`. */
  why: string;
}

/**
 * What happens to a proposed change. One the grant does not allow is refused whatever else holds; one a person endorsed
 * is performed; otherwise its kind's rule decides from its taint.
 */
export function decideEffect(rules: EffectRules, intent: Pick<Intent, 'capability' | 'taint'>, effect: EffectClass, granted: boolean, endorsed: boolean): EffectVerdict {
  if (!granted) return { decision: 'refuse', why: 'not_granted' };
  if (effect !== 'write' && effect !== 'external') return { decision: 'refuse', why: 'not_an_effect' };
  // its own rule only if the table has that key itself: a capability named like something every object inherits
  // (`constructor`, `toString`) must get its kind's rule, never a function read as a rule with no floor
  const own = rules.byCapability && Object.hasOwn(rules.byCapability, intent.capability) ? rules.byCapability[intent.capability] : undefined;
  const rule = own ?? rules[effect];
  // a change driven by what is under the rule's floor is not a person's to endorse: it is never offered to one
  if (rule.refuseBelow && !atLeast(intent.taint, rule.refuseBelow)) return { decision: 'refuse', why: 'tainted' };
  if (endorsed) return { decision: 'perform', why: 'endorsed' };
  if (rule.endorse === 'always') return { decision: 'hold', why: 'always_endorsed' };
  if (atLeast(intent.taint, rule.minTaint)) return { decision: 'perform', why: 'allowed' };
  return rule.endorse === 'never' ? { decision: 'refuse', why: 'tainted' } : { decision: 'hold', why: 'tainted' };
}

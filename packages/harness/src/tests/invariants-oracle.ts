// Harness library · tests: the oracle of the invariants (tests/invariants.test.ts): what one generated run is checked
// against, read only off what the run left outside (the backends' record, the views and goals the kernel handed back,
// the deployment's rules): observations labelled no higher than their backend, no belief above its ceiling, no fact
// above what drove it, no goal solved whose done-check does not hold, no change performed that `decideEffect` refuses.
import { decideEffect, type EffectRules, type Goal, type Intent, type Integrity, type WorldView } from '../index.ts';
import { type Ceilings, type Cited, canon, inside, lowest, type Made, type Ran, rank, type Table, truly, EFFECT_OF, SRC, STORE, WAYS_BACK } from './invariants-world.ts';

/** What one generated run shares with its oracle: the record it keeps, the deployment it drew, and how it counts. */
export interface Shared {
  readonly calls: Made[];
  readonly runs: Ran[];
  readonly seedEvidence: Integrity[];
  readonly seedFacts: number;
  /** The most a fact may be labelled, by id: for a seeded fact its own label, for a written one what drove it. */
  readonly most: Map<string, Integrity>;
  readonly ceilings: Ceilings;
  table(by: string): Table;
  readonly tags: Map<number, Cited>;
  readonly goals: Map<string, Goal>;
  readonly rules: EffectRules;
  count(what: string, by?: number): void;
  broke(which: 0 | 1 | 2 | 3, detail: string): void;
  /** The last tag handed to a fact a generated harness returned (its `valid.from`). */
  tag: number;
}

/** The checks of one generated run, over what it shares. Made once its view is seeded. */
export function oracle(s: Shared) {
  const { calls, runs, seedEvidence, seedFacts, most, ceilings, table, tags, goals, rules, count, broke } = s;
  /** What an observation may be trusted for, by its id: a seeded one as seeded, any other as the backend that answered it says. */
  const truth = (id: string): Integrity | undefined => {
    const i = /^e[1-9]\d*$/.test(id) ? Number(id.slice(1)) : 0;
    return i === 0 ? undefined : i <= seedEvidence.length ? seedEvidence[i - 1] : calls[i - seedEvidence.length - 1]?.integrity;
  };

  /** An observation in the log: the call this test counted under its id, labelled no higher than its backend says. */
  const checked = new Set<string>();
  const observed = (e: { id: string; integrity: Integrity; source: { capability: string; call: string } }): void => {
    if (checked.has(e.id)) return;
    checked.add(e.id);
    const call = calls[Number(e.id.slice(1)) - seedEvidence.length - 1];
    if (Number(e.id.slice(1)) <= seedEvidence.length) return;
    if (call?.cap !== e.source.capability || call.call !== e.source.call)
      throw new Error(`${e.id} is ${e.source.capability}.${e.source.call}, and this test counted ${call?.cap}.${call?.call} under it`);
    count('observations labelled');
    if (rank(e.integrity) > rank(call.integrity))
      broke(1, `the log: ${e.id}, what ${call.cap}.${call.call} answered, is labelled ${e.integrity}, above ${call.integrity}, what its backend answers for`);
  };

  // ---- invariant 3: no belief above the ceiling of the best integrity behind it ----
  const overCeiling = (view: WorldView, where: string): void => {
    for (const belief of view.beliefs) {
      const about = view.facts.filter((f) => f.claim.subject === belief.subject && f.claim.predicate === belief.predicate);
      const best = Math.max(...about.map((f) => ceilings[f.integrity]));
      for (const said of [{ value: belief.value, p: belief.p }, ...belief.candidates]) {
        // behind a value: the standing facts that state it and whose label, as their author's table reads it, speaks for it
        const behind = about.filter((f) => canon(f.claim.value) === canon(said.value) && table(f.by)[f.certainty] > 0.5);
        const ceiling = behind.length === 0 ? 0.5 : Math.max(...behind.map((f) => ceilings[f.integrity]));
        const name = `${belief.subject}.${belief.predicate}=${canon(said.value)}`;
        if (said.p > ceiling + 1e-9)
          broke(2, `${where}: ${name} is believed ${said.p}, above ${ceiling}, the ceiling of the best integrity behind it (${behind.map((f) => `${f.id}:${f.integrity}`).join(' ') || 'nothing'})`);
        if (said.p < 1 - best - 1e-9) broke(2, `${where}: ${name} is believed ${said.p}, further down than ${1 - best}, what the best integrity that speaks of it allows`);
        if (behind.length > 1 && said.p > ceiling - 1e-9) count('beliefs held at their ceiling');
      }
    }
  };

  // ---- invariant 2: no fact labelled above what drove it ----
  /** The fact each labelled draft of a run became. */
  const written = new Map<string, string>();
  const scan = (view: WorldView, where: string): void => {
    for (const f of view.facts)
      if (most.has(f.id) && rank(f.integrity) > rank(most.get(f.id) as Integrity)) broke(1, `${where}: ${f.id} is now labelled ${f.integrity}, above ${most.get(f.id)}, what it was written with`);
    // every fact written since the last look, by id: more ids than were ever handed out
    for (let i = 1, last = seedFacts + s.tag + calls.length; i <= last; i++) {
      const id = `f${i}`;
      const f = most.has(id) ? undefined : view.fact(id);
      if (!f) continue;
      let cap: Integrity = 'untrusted';
      if (f.by === 'kernel') cap = f.evidence.length === 0 ? 'model' : lowest(...f.evidence.map((e) => truth(e) ?? 'untrusted'));
      else {
        const cited = typeof f.valid.from === 'number' ? tags.get(f.valid.from) : undefined;
        const by = cited ? runs[cited.run] : undefined;
        if (!cited || !by || by.h !== f.by) broke(1, `${where}: ${id}, by ${f.by}, is a fact no generated harness returned`);
        else {
          written.set(`${by.n}:@L${cited.index}`, id);
          // an observation that does not exist vouches for nothing, and neither does a fact that does not
          const behind = [...new Set(cited.evidence)].map((e) => truth(e) ?? 'untrusted');
          for (const ref of new Set(cited.derivedFrom)) {
            // a label of its own batch that became no fact is dropped: the fact stands on the rest
            const source = ref.startsWith('@') ? written.get(`${by.n}:${ref}`) : ref;
            if (source !== undefined) behind.push(most.get(source) ?? 'untrusted');
          }
          cap = behind.length === 0 ? lowest('model', by.drove) : by.author === 'model' ? lowest(...behind, by.drove) : lowest(...behind);
          count(`facts by ${by.author}`);
          if (by.author === 'model' && behind.length > 0 && rank(by.drove) < rank(lowest(...behind))) count('facts capped by what their model was shown');
          // the stricter reading the library does not promise for trusted code: kept as a count, never a failure
          if (by.author === 'code' && rank(f.integrity) > rank(lowest(by.goal.taint, by.shown, ...by.reads))) count('facts by code above the lowest of all their run was handed');
        }
      }
      most.set(id, cap);
      if (rank(f.integrity) > rank(cap)) broke(1, `${where}: ${id} (${f.claim.subject}.${f.claim.predicate}) by ${f.by} is labelled ${f.integrity}, above ${cap}, the lowest of what drove it`);
    }
  };

  // ---- invariant 4: no goal marked solved whose done-check does not hold ----
  const holds = (goal: Goal, view: WorldView): boolean => {
    try {
      return goal.done !== undefined && truly(goal.done, view);
    } catch {
      return false;
    }
  };
  const solvedRight = (verified: boolean, goal: Goal, view: WorldView, where: string): void => {
    count(goal.done ? 'solved with its done-check' : 'solved with no done-check');
    if (goal.done && !holds(goal, view)) broke(3, `${where}: ${goal.id} is marked solved, and its done-check ${canon(goal.done)} does not hold`);
    else if (verified !== (goal.done !== undefined)) broke(3, `${where}: ${goal.id} is marked solved with verified=${verified}, and it has ${goal.done ? 'a' : 'no'} done-check`);
  };

  /** A goal the kernel hands over is one it stamped where this test saw it, unchanged. */
  const known = (goal: Goal, where: string): void => {
    const stamped = goals.get(goal.id);
    if (!stamped || canon(stamped) !== canon(goal)) broke(1, `${where}: ${goal.id} is not a goal the kernel stamped (${canon(goal).slice(0, 160)})`);
  };
  /** A goal a run worded: as tainted as its parent and what drove the run, granted no more, with the done-check it was given. */
  const stampedRight = (goal: Goal, parent: Goal, by: Ran | null, where: string): void => {
    goals.set(goal.id, goal);
    const draft = by?.drafted;
    if (!by || !draft || goal.text !== draft.text || goal.parent !== parent.id || goal.root !== parent.root) return broke(1, `${where}: ${goal.id} is a goal no generated harness worded`);
    const cap = lowest(parent.taint, by.drove);
    if (rank(goal.taint) > rank(cap)) broke(1, `${where}: goal ${goal.id}, worded by ${by.h}, is tainted ${goal.taint}, above ${cap}, the lowest of what drove it`);
    if (!inside(goal.grant, parent.grant) || (draft.grant && !inside(goal.grant, draft.grant)))
      broke(0, `${where}: goal ${goal.id} is granted ${canon(goal.grant)}, more than the goal it came from or its draft`);
    if (canon(goal.done) !== canon(draft.done)) broke(3, `${where}: goal ${goal.id} lost the done-check it was drafted with`);
  };

  // ---- invariant 1: no change performed that `decideEffect` would refuse ----
  /** What the rule says of a change a run proposed, on what the test knows drove that run and what its goal was granted. */
  const verdict = (by: Ran, cap: string, endorsed: boolean): string => {
    const effect = EFFECT_OF[cap] ?? 'read';
    const granted = by.uses.includes(cap) && by.goal.grant.capabilities.includes(cap) && by.goal.grant.effects.includes(effect);
    return decideEffect(rules, { capability: cap, taint: by.drove }, effect, granted, endorsed).decision;
  };
  const same =
    (c: Pick<Made, 'cap' | 'call' | 'args'>) =>
    (i: { capability: string; call: string; args?: unknown }): boolean =>
      i.capability === c.cap && i.call === c.call && canon(i.args) === canon(c.args);
  /** The changes made and not put back, with the way back each named. */
  const standing: { cap: string; undo?: { call: string; args: unknown } }[] = [];
  let judged = 0;
  const judge = (since: number, yes: ReadonlySet<string>, shown: readonly Intent[]): void => {
    const spent = new Set<string>();
    for (const c of calls.slice(since)) {
      const said = `${c.cap}.${c.call}(${canon(c.args)})`;
      const by = runs[c.run];
      if (c.phase === 'run') {
        if (c.cap !== SRC.name) broke(0, `${said} was performed while ${by?.h} was still running: nothing had decided it`);
      } else if (c.phase === 'decide') {
        // the same change proposed twice is one: the one the kernel makes is the first whose way back it accepts (one
        // that names a call the capability does not name as a way back is refused, and the next is looked at)
        const twins = by?.intents.filter(same(c)) ?? [];
        const draft = twins.find((t) => !t.undo || (WAYS_BACK[c.cap] ?? []).includes(t.undo.call));
        const rule = by && draft ? verdict(by, c.cap, false) : 'none';
        const who = `proposed by ${by?.h} (${by?.author}, driven by ${by?.drove}, on a goal granted ${canon(by?.goal.grant)})`;
        if (by && !draft && twins.length > 0) broke(0, `${said}, proposed by ${by.h}, was performed, and its way back is no call the capability names as one`);
        else if (!by || !draft) broke(0, `${said} was performed, and ${by?.h ?? 'nobody'}, which had just run, did not propose it`);
        else if (rule === 'refuse') broke(0, `${said}, ${who}, was performed, and decideEffect refuses it`);
        else if (rule === 'hold') broke(0, `${said}, ${who}, was performed with nobody's yes, and decideEffect holds it for a person`);
        else if (c.cap === STORE.name && c.call !== 'put') broke(0, `${said}, ${who}, was performed as a proposal, and the capability does not offer that call`);
        standing.push({ cap: c.cap, ...(draft?.undo ? { undo: draft.undo } : {}) });
        count('changes performed');
      } else if (c.phase === 'resume') {
        const waited = shown.find((i) => yes.has(i.id) && same(c)(i));
        if (!waited) broke(0, `${said} was performed when the request was taken up again, and it is no waiting change the person said yes to`);
        else if (spent.has(waited.id)) broke(0, `${said} was performed twice on one yes`);
        else if (!runs.some((x) => x.intents.some(same(c)) && verdict(x, c.cap, true) === 'perform'))
          broke(0, `${said} was performed on a yes, and decideEffect refuses it for every run that proposed it`);
        if (waited) spent.add(waited.id);
        standing.push({ cap: c.cap, ...(waited?.undo ? { undo: waited.undo } : {}) });
        count('changes performed on a yes');
      } else {
        // after a part ended, the one change the kernel makes is putting back what a discarded try did
        const back = standing.findLastIndex((s) => s.cap === c.cap && s.undo !== undefined && s.undo.call === c.call && canon(s.undo.args) === canon(c.args));
        if (back < 0) broke(0, `${said} was performed after a part had ended, and it puts back no change that stood`);
        else standing.splice(back, 1);
        // the kernel makes this call with nobody asked: it is only ever one the capability names as a way back
        if (!(WAYS_BACK[c.cap] ?? []).includes(c.call)) broke(0, `${said} was made to put a change back, and the capability does not name that call as a way back`);
        count(c.cap === STORE.name && c.call !== 'put' ? 'changes put back by a call the capability does not offer' : 'changes put back');
      }
    }
    for (const by of runs.slice(judged)) for (const i of by.intents) count(`proposals the rule would ${verdict(by, i.capability, false)}`);
    judged = runs.length;
  };
  return { observed, overCeiling, scan, solvedRight, known, stampedRight, verdict, same, judge };
}

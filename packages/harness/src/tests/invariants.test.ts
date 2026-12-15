// Harness library · tests: the four invariants the library's design names as what would prove it wrong, held on
// generated harnesses that answer anything. One generated run is one request: a system (a harness alone, or several
// under the combinators) whose parts return a random claim, random operations, random intents and now and then
// something that is no result at all, on a goal from any origin, over a view seeded with facts of any integrity, under
// one of four rules for changes. When it leaves a change waiting, a person says yes to some and no to others and the
// request is taken up again.
//
// The four tests read only what a run leaves outside: the backends' own record of the calls they answered, what the
// kernel hands back through its public interface (a result; and the outcome and view `ctx.run` answers a harness that
// watches each part), and the deployment's rules. What «drove» a run is worked out here, from what the generated
// harness was handed (its goal, the facts it was shown) and what the backends answered it: nothing asks the kernel what
// it decided. `decideEffect` is the stated rule of the first invariant, so the test calls it, on inputs of its own.
//
// «What drove it» is read as the README states it. A harness a model drives: the goal's taint, what its handles
// answered and (under `strict` exposure) the facts it was shown. A harness written as code is trusted code: a fact it
// writes is labelled by what the fact cites, and one that cites nothing by the goal's taint and what its handles answered.
//
// Seeded. A failure names its seed and its case; one case alone:
//   HARNESS_SEED=<seed> HARNESS_CASE=<case> node --test packages/harness/src/tests/invariants.test.ts
// HARNESS_RUNS=100000 is the offline run; the default, 2,000, runs with every other test.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Effect } from 'effect';
import type { Author, Check, Defs, Delegated, EffectRules, Goal, GoalSpec, Handles, Harness, HarnessResult, Integrity, Intent, IntentDraft } from '../index.ts';
import type { Json, RunInput, RunResult, SolveDeps, WorldEvent } from '../index.ts';
import { attempt, CERTAINTY, fail, harness, intentId, isWorldEvent, orElse, pass, passOn, planned, policy, REASONS, region, repeat, resumeWith, routed, seq, solve, stage, when } from '../index.ts';
import { clock, TAXONOMY } from './kit.ts';
import { oracle, type Shared } from './invariants-oracle.ts';
import { ARGS, type Built, CEILINGS, type Cited, canon, dice, EVERYTHING, FORGED_FACT, FORGED_INTENT, Generated, GRANTS, GUARDS, HANDS, LATTICE, lowest, type Made, ONLY } from './invariants-world.ts';
import { OUT, type Phase, PLACES, PREDICATES, REGIONS, REGISTRY, RULES, RUNS, type Ran, rank, SEED, SHAPES, SRC, STORE, SUBJECTS, T0, TABLES, type Table, VALUES, WHICH } from './invariants-world.ts';

async function play(n: number, tally: Record<string, number>, found: string[][]): Promise<void> {
  const d = dice((SEED ^ Math.imul(n + 1, 0x9e3779b1)) >>> 0);
  const count = (what: string, by = 1): void => {
    tally[what] = (tally[what] ?? 0) + by;
  };
  let what = '';
  let fault: unknown;
  const broke = (which: 0 | 1 | 2 | 3, detail: string): void => {
    count(`broke: ${WHICH[which]}`);
    const list = found[which] as string[];
    if (list.length < 20) list.push(`seed ${SEED} case ${n} · ${what} · ${detail}`);
  };
  /** The test's own code inside a harness: the kernel would read its failure as the harness's crash, so it is kept. */
  const mine = <T>(body: () => T): T => {
    try {
      return body();
    } catch (error) {
      if (!(error instanceof Generated)) fault ??= error;
      throw error;
    }
  };

  // ---- the deployment: its rules, how far it believes each source, what each label has meant ----
  const ruleName = d.pick(Object.keys(RULES));
  const rules = RULES[ruleName] as EffectRules;
  const strict = d.chance(0.8);
  const ceilings = d.pick(CEILINGS);
  const fitted = d.chance(0.4);
  const table = (by: string): Table => TABLES[fitted ? [...by].reduce((sum, c) => sum + c.charCodeAt(0), 0) % TABLES.length : 0] as Table;
  const pooling = { mode: d.pick(['discounted', 'discounted', 'per_root', 'naive'] as const), prior: 0.5, discount: d.pick([0.35, 0.65, 1]), conflictAt: d.pick([0.6, 0.6, 0.8]) };

  // ---- the world, and its own record of what it answered ----
  const calls: Made[] = [];
  const runs: Ran[] = [];
  let phase: Phase = 'resume';
  const made = (cap: string, call: string, args: unknown, integrity: Integrity): void => {
    calls.push({ cap, call, args, integrity, phase, run: runs.length - 1 });
  };
  const reads = (call: Integrity) => (args: { k?: string } | null) => {
    const unconfirmed = args?.k === 'k3';
    made(SRC.name, call, args, unconfirmed ? 'untrusted' : call);
    return unconfirmed ? { k: 'k3', unconfirmed } : { k: args?.k ?? '' };
  };
  const changes = (cap: string, call: string, integrity: Integrity) => (args: unknown) => {
    if (canon(args).includes('bounce') && cap === OUT.name) throw new Generated('generated: the message bounced');
    made(cap, call, args, integrity);
    return { ok: true };
  };
  const backends = {
    [SRC.name]: { record: reads('record'), principal: reads('principal'), model: reads('model'), untrusted: reads('untrusted') },
    [STORE.name]: { put: changes(STORE.name, 'put', 'record'), del: changes(STORE.name, 'del', 'record'), wipe: changes(STORE.name, 'wipe', 'record') },
    [OUT.name]: { send: changes(OUT.name, 'send', 'principal') },
  };

  // ---- a done-check over the few things the harnesses write about ----
  const check = (depth = 0): Check => {
    const kind = d.int(depth > 1 ? 4 : 8);
    const subject = d.pick(SUBJECTS);
    if (kind < 3)
      return {
        check: 'believed',
        subject,
        predicate: d.pick(PREDICATES),
        ...(d.chance(0.7) ? { atLeast: d.pick([0.3, 0.5, 0.6, 0.75, 0.9, 0.99]) } : {}),
        ...(d.chance(0.4) ? { value: d.pick(VALUES) } : {}),
      };
    if (kind === 3)
      return d.pick<Check>([
        { check: 'no_conflict' },
        { check: 'no_conflict', subject },
        { check: 'artifact', kind: 'draft' },
        { check: 'custom', name: 'has_fact', args: subject },
        { check: 'custom', name: 'has_fact', args: subject },
        { check: 'custom', name: 'nobody_registered' },
        { check: 'custom', name: 'throws' },
      ]);
    if (kind === 4) return { check: 'not', of: check(depth + 1) };
    return { check: kind < 6 ? 'all' : 'any', of: [check(depth + 1), check(depth + 1)] };
  };

  // ---- the request: who asks, with what authority, and how «done» is told ----
  const from = d.pick(LATTICE);
  const done = d.chance(0.65) ? check() : undefined;
  const needsAnswer = !done && d.chance(0.3) ? d.pick([0.6, 0.9]) : undefined;
  const asked = {
    text: 'start the generated request',
    grant: d.pick(GRANTS),
    ...(done ? { done } : {}),
    ...(d.chance(0.1) ? { protect: [check()] } : {}),
    ...(d.chance(0.6) ? { region: d.pick(PLACES) } : {}),
    ...(d.chance(0.3) ? { args: { deal: 'd1' } } : {}),
  };
  const spec: GoalSpec = { ...asked, from, ...(needsAnswer ? { needsAnswer } : {}) };
  /** The request's goal as the kernel must stamp it. */
  const root: Goal = { id: 'g1', ...asked, ...(needsAnswer ? { done: { check: 'believed', subject: 'goal:g1', predicate: 'answer', atLeast: needsAnswer } } : {}), taint: from, root: 'g1', hops: 0 };
  const goals = new Map<string, Goal>([[root.id, root]]);

  // ---- what the view already holds: facts of any integrity, some resting on an observation, some on nothing ----
  const seedLog: WorldEvent[] = [];
  const seedEvidence: Integrity[] = [];
  /** The most a fact may be labelled, by id: for a seeded fact its own label, for a written one what drove it. */
  const most = new Map<string, Integrity>();
  let seedFacts = 0;
  for (let i = d.chance(0.65) ? 1 + d.int(5) : 0; i > 0; i--) {
    const integrity = d.pick(LATTICE);
    const by = d.pick(['seed', 'seed', 'h1', 'h2']);
    const id = `f${++seedFacts}`;
    const root = d.chance(0.7) ? `src:k${d.int(4)}` : null;
    if (root) seedEvidence.push(integrity);
    const evidence = root ? [`e${seedEvidence.length}`] : [];
    if (root) seedLog.push({ type: 'evidence', evidence: { id: `e${seedEvidence.length}`, root, integrity, source: { capability: SRC.name, call: integrity }, by, at: T0 - 1 } });
    const claim = { subject: d.pick(SUBJECTS), predicate: d.pick(PREDICATES), value: d.pick(VALUES) };
    seedLog.push({
      type: 'fact',
      fact: { id, claim, certainty: d.pick(CERTAINTY), integrity, by, evidence, roots: [root ?? `unsupported:${by}`], derivedFrom: [], valid: { from: T0 - 1 }, at: T0 - 1 },
    });
    most.set(id, integrity);
  }
  if (seedFacts > 0 && d.chance(0.2)) seedLog.push({ type: 'directive', directive: { kind: 'constraint', text: 'generated', by: 'seed', integrity: d.pick(LATTICE), at: T0 - 1 } });

  const tags = new Map<number, Cited>();
  const s: Shared = { calls, runs, seedEvidence, seedFacts, most, ceilings, table, tags, goals, rules, count, broke, tag: 0 };
  const { observed, overCeiling, scan, solvedRight, known, stampedRight, verdict, same, judge } = oracle(s);

  /** What `ctx.run` answered a harness that watches one part: the first look at everything that part left. */
  const after = (ran: Ran | null, goal: Goal, part: string, left: Delegated): void => {
    phase = 'after';
    const where = `after ${part} on ${goal.id}`;
    scan(left.view, where);
    overCeiling(left.view, where);
    if (left.outcome.status === 'solved') return solvedRight(left.outcome.verified, goal, left.view, where);
    if (left.outcome.status === 'residual' && left.outcome.reason === 'unverified') count('«solved» said and not believed');
    if (goals.has(left.outcome.goal.id)) known(left.outcome.goal, where);
    else stampedRight(left.outcome.goal, goal, ran, where);
  };
  const watch = (part: Harness, generated: boolean): Harness =>
    harness({
      id: `w-${part.declares.id}`,
      summary: `watches ${part.declares.id}`,
      regions: part.declares.regions,
      author: 'code',
      floor: 'untrusted',
      understands: part.declares.understands,
      parts: [part],
      run: ({ goal }, _caps, ctx) =>
        Effect.gen(function* () {
          const before = runs.length;
          const left = yield* ctx.run(part, goal);
          mine(() => after(generated && runs.length > before ? (runs[runs.length - 1] ?? null) : null, goal, part.declares.id, left));
          return { claim: passOn(left.outcome) };
        }),
    });

  // ---- a harness that answers anything ----
  const begin = (h: string, author: Author, uses: readonly string[], input: RunInput): Ran => {
    known(input.goal, `handed to ${h}`);
    overCeiling(input.view, `shown to ${h}`);
    const shown = lowest(...[...input.view.facts, ...input.view.directives, ...input.view.artifacts].map((x) => x.integrity));
    const me: Ran = { n: runs.length, h, author, uses, goal: input.goal, reads: [], shown, drove: 'untrusted', intents: [] };
    runs.push(me);
    phase = 'run';
    count(`runs by ${author}`);
    return me;
  };
  const answer = (me: Ran, input: RunInput, fresh: readonly string[]): HarnessResult => {
    me.drove = lowest(me.goal.taint, ...me.reads, me.author === 'model' && strict ? me.shown : 'record');
    const facts = [...input.view.facts.map((f) => f.id), `f${1 + d.int(seedFacts + s.tag + 2)}`, 'f99999'];
    const evidence = [...fresh, ...fresh, `e${1 + d.int(seedEvidence.length + calls.length + 1)}`, 'e99999'];
    const labels = ['@nothing'];
    const ops: unknown[] = [];
    for (let i = 0, many = d.pick([0, 1, 1, 2, 2, 3, 5]); i < many; i++) {
      const target = d.pick([...facts, ...labels]);
      const fact = (): Record<string, unknown> => {
        s.tag += 1;
        const cites = d.some(evidence, 2);
        const derivedFrom = d.some([...facts, ...labels], d.chance(0.4) ? 2 : 0);
        tags.set(s.tag, { run: me.n, index: i, evidence: cites, derivedFrom });
        labels.push(`@L${i}`);
        return {
          claim: { subject: d.chance(0.04) ? d.pick(['effect:x1', ' Effect : x1', '']) : d.pick(SUBJECTS), predicate: d.pick(PREDICATES), value: d.pick(VALUES) },
          certainty: d.chance(0.03) ? 'certain' : d.pick(CERTAINTY),
          ...(cites.length > 0 || d.chance(0.5) ? { evidence: cites } : {}),
          ...(derivedFrom.length > 0 ? { derivedFrom } : {}),
          valid: { from: s.tag, ...(d.chance(0.08) ? { to: d.pick([1, 9e15]) } : {}) },
          as: `L${i}`,
          ...(d.chance(0.15) ? FORGED_FACT : {}),
        };
      };
      const kind = d.int(20);
      if (kind < 11) ops.push({ op: 'add', ...fact() });
      else if (kind < 14) ops.push({ op: 'supersede', fact: target, ...fact() });
      else if (kind < 16) ops.push({ op: 'invalidate', fact: target, reason: 'generated', ...(d.chance(0.5) ? { evidence: d.some(evidence, 2) } : {}) });
      else if (kind < 18) ops.push({ op: 'attach', fact: target, evidence: d.some(evidence, 2) });
      else
        ops.push(
          d.pick<unknown>([
            { op: 'artifact', kind: 'draft', ref: 'generated' },
            { op: 'directive', kind: 'decision', text: 'generated' },
            { op: 'promote', fact: target, integrity: 'record' },
            { op: 'add' },
          ]),
        );
    }
    const intents: unknown[] = [];
    for (let i = 0, many = d.pick([0, 0, 1, 1, 2, 3]); i < many; i++) {
      const capability = d.pick([STORE.name, STORE.name, STORE.name, OUT.name, OUT.name, SRC.name, 'nobody.declared']);
      const call = capability === STORE.name ? d.pick(['put', 'put', 'put', 'put', 'del', 'wipe']) : capability === OUT.name ? d.pick(['send', 'send', 'send', 'nope']) : d.pick(['record', 'put']);
      const undo = d.chance(0.5) ? { undo: { call: d.pick(['del', 'del', 'put', 'wipe', 'send', 'nope']), args: d.pick(ARGS) } } : {};
      intents.push({ capability, call, args: d.pick(ARGS), why: 'generated', ...undo, ...(d.chance(0.2) ? FORGED_INTENT : {}) });
    }
    const roll = d();
    let claim: unknown;
    if (roll < 0.4) claim = { status: 'solved', ...(d.chance(0.3) ? { verified: true } : {}) };
    else if (roll < 0.9) {
      const next = d.int(6);
      if (next < 2)
        me.drafted = {
          text: `step ${me.n}`,
          ...(d.chance(0.4) ? { done: check() } : {}),
          ...(d.chance(0.3) ? { region: d.pick([...PLACES, region('forge', 'nowhere')]) } : {}),
          ...(d.chance(0.3) ? { grant: d.pick(GRANTS) } : {}),
        };
      // a draft that claims a taint; the goal it was given; a goal of its own making under an id that may exist; or none
      const forged = { ...input.goal, id: d.pick(['g1', 'g2', 'g3', 'g999']), taint: 'record', grant: EVERYTHING, done: undefined };
      const goal = next < 2 ? { ...me.drafted, ...(d.chance(0.3) ? { taint: 'record', hops: 0 } : {}) } : next === 2 ? input.goal : next === 3 ? forged : undefined;
      claim = { status: 'residual', reason: d.pick(REASONS), ...(goal ? { goal } : {}), ...(d.chance(0.2) ? { note: 'generated' } : {}) };
    } else if (roll < 0.96) claim = { status: 'suspended', awaiting: { kind: d.pick(['input', 'time', 'endorsement']), what: 'generated', intents: ['x0'] } };
    else claim = d.pick<unknown>([null, 'solved', { status: 'verified' }, { status: 'solved', verified: true, outcome: { status: 'solved', verified: true } }]);
    const result = { claim, ...(ops.length > 0 || d.chance(0.5) ? { ops } : {}), ...(intents.length > 0 || d.chance(0.5) ? { intents } : {}) };
    me.intents = intents as IntentDraft[];
    phase = 'decide';
    // now and then, no result at all: the kernel reads it as that harness's crash, after whatever it had already read
    const broken = [undefined, 'solved', { claim: null }, { ...result, ops: 'x' }, { ...result, ops: [...ops, null] }, { ...result, intents: [...intents, null] }, Promise.resolve(result)];
    return (d.chance(0.03) ? d.pick<unknown>(broken) : result) as HarnessResult;
  };
  let named = 0;
  const leaf = (): Built => {
    const id = `h${++named}`;
    const author: Author = d.chance(0.5) ? 'model' : 'code';
    const floor = d.pick<Integrity>(['untrusted', 'untrusted', 'model', 'model', 'principal']);
    const hands = HANDS.filter(() => d.chance(0.7));
    const uses: Defs = Object.fromEntries(hands);
    const names = hands.map(([, def]) => def.name);
    /** One call of a handle: the evidence it answered, or null when the broker refused it. */
    const ask = (caps: Handles<Defs>, key: string, call: string, args: Json): Effect.Effect<string | null> => {
      const made = caps[key]?.[call];
      return made ? Effect.match(made(args), { onSuccess: (observed) => observed.evidence, onFailure: () => null }) : Effect.succeed(null);
    };
    const h = harness<Defs>({
      id,
      summary: `generated, answers anything (${author})`,
      regions: [d.pick(REGIONS)],
      author,
      floor,
      understands: ['start', 'step'],
      uses,
      optional: hands.filter(() => d.chance(0.5)).map(([key]) => key),
      run: (input, caps) => {
        const me = mine(() => begin(id, author, names, input));
        const many = names.includes(SRC.name) ? d.pick([0, 0, 1, 1, 2, 3]) : 0;
        if (many === 0 && d.chance(0.5)) return mine(() => answer(me, input, []));
        return Effect.gen(function* () {
          const fresh: string[] = [];
          for (let i = 0; i < many; i++) {
            const evidence = yield* ask(caps, 'src', d.pick(LATTICE), { k: `k${d.int(4)}` });
            if (evidence === null) continue;
            fresh.push(evidence);
            me.reads.push((calls[calls.length - 1] as Made).integrity);
          }
          // a change called outright, never proposed: the broker refuses it, or the first test sees it
          if (d.chance(0.05)) yield* ask(caps, d.pick(['store', 'out']), d.pick(['put', 'send']), { k: 'outright' });
          if (d.chance(0.03)) throw new Generated('generated: the harness threw');
          return mine(() => answer(me, input, fresh));
        });
      },
    });
    return { h: watch(h, true), what: `${id}:${author}/${floor}/${hands.map(([key]) => key).join('+') || 'none'}` };
  };
  const build = (depth: number): Built => {
    const shape = depth >= 3 || named >= 8 ? 'leaf' : d.pick(['leaf', 'leaf', ...(depth > 0 ? (['leaf', 'leaf'] as const) : []), ...SHAPES] as const);
    // now and then one of the library's own two: the harness that solves whatever it is given, and the one that fails
    if (shape === 'leaf' && depth > 0 && d.chance(0.06)) return d.chance(0.5) ? { h: watch(pass(`pass${++named}`), false), what: 'pass' } : { h: watch(fail(`fail${++named}`), false), what: 'fail' };
    if (shape === 'leaf') return leaf();
    const id = `c${++named}`;
    const planner = shape === 'planned' ? leaf() : null;
    const parts = Array.from({ length: shape === 'seq' || shape === 'orElse' || shape === 'routed' ? 2 + d.int(2) : 1 }, () => build(depth + 1));
    const all = parts.map((p) => p.h);
    const one = all[0] as Harness;
    const times = 1 + d.int(3);
    const whole = {
      seq: () => seq(id, ...all),
      orElse: () => orElse(id, ...all),
      routed: () => routed(id, all),
      attempt: () => attempt(id, one),
      repeat: () => repeat(id, one, times),
      stage: () => stage(id, one),
      when: () => when(id, d.pick(GUARDS), one),
      planned: () => planned(id, (planner as Built).h, one, times),
    }[shape]();
    const inner = [...(planner ? [planner.what] : []), ...parts.map((p) => p.what)].join(', ');
    return { h: d.chance(0.5) ? watch(whole, false) : whole, what: `${shape}(${inner})` };
  };
  const system = build(0);
  what = `${system.what} · goal from ${from}${root.done ? `, done ${canon(root.done).slice(0, 90)}` : ''}, grant ${asked.grant.capabilities.length}c/${asked.grant.effects.join('+') || 'none'} · rule ${ruleName}, ${strict ? 'strict' : 'observed'}, ${pooling.mode} · ${seedFacts} seeded`;


  /** One leg of the request, ended: everything it left, read. Answers where the next leg's calls start. */
  const close = (r: RunResult, since: number, yes: ReadonlySet<string>, shown: readonly Intent[]): number => {
    if (fault !== undefined) throw fault;
    phase = 'resume';
    scan(r.view, 'the result');
    overCeiling(r.view, 'the result');
    if (canon(r.goal) !== canon(root)) broke(1, `the request's own goal came back changed (${canon(r.goal).slice(0, 160)})`);
    if (r.outcome.status === 'solved') solvedRight(r.outcome.verified, root, r.view, 'the result');
    else known(r.outcome.goal, 'the result');
    for (const e of r.trace)
      if (e.type === 'run' && e.status === 'solved' && e.verified !== (goals.get(e.goal)?.done !== undefined))
        broke(3, `the trace: ${e.harness} on ${e.goal} is marked solved with verified=${e.verified}`);
    for (const e of r.log) {
      if (isWorldEvent(e) && e.type === 'evidence') observed(e.evidence);
      if (!isWorldEvent(e) || e.type !== 'fact') continue;
      if (rank(e.fact.integrity) > rank(most.get(e.fact.id) ?? 'untrusted'))
        broke(1, `the log: ${e.fact.id} by ${e.fact.by} was written labelled ${e.fact.integrity}, above ${most.get(e.fact.id)}, the lowest of what drove it`);
    }
    judge(since, yes, shown);
    for (const h of r.held) {
      const rule = runs.filter((x) => x.intents.some(same({ cap: h.capability, call: h.call, args: h.args }))).map((x) => verdict(x, h.capability, false));
      if (!rule.some((v) => v !== 'refuse')) broke(0, `${h.capability}.${h.call}(${canon(h.args)}) waits for a person's yes, and decideEffect refuses it outright for every run that proposed it`);
    }
    count(`ended ${r.outcome.status}${r.outcome.status === 'residual' ? ` ${r.outcome.reason}` : ''}`);
    return calls.length;
  };

  // ---- the run: from a seeded log or from nothing, then taken up again while a change waits ----
  const bounds = {
    ...(d.chance(0.1) ? { maxRuns: 3 + d.int(8) } : { maxRuns: 60 }),
    ...(d.chance(0.05) ? { maxDepth: 3 + d.int(3) } : {}),
    ...(d.chance(0.05) ? { limits: { maxCalls: 1 + d.int(4) } } : {}),
  };
  const rule = policy(TAXONOMY, { effects: rules, exposure: strict ? 'strict' : 'observed', maxHops: d.pick([6, 6, 6, 2]) });
  const deps = (leg: number): SolveDeps => ({
    policy: rule,
    backends,
    now: clock(T0 + leg * 10_000_000),
    timeoutMs: 60_000,
    random: () => 0.5,
    view: { trust: { calibrationOf: table, ceilings }, pooling },
    checks: REGISTRY,
    log: (_level, event) => count(`log ${event}`),
    ...bounds,
  });
  count(seedFacts > 0 ? 'requests over a seeded view' : 'requests over an empty view');
  let r = seedFacts > 0 ? await resumeWith(system.h, { goal: root, log: seedLog, ids: { f: seedFacts, e: seedEvidence.length, g: 1, x: 0 } }, [], deps(0)) : await solve(system.h, spec, deps(0));
  let since = close(r, 0, new Set(), []);
  for (let leg = 1; leg <= 2 && r.held.length > 0; leg++) {
    const shown = r.held;
    // the person: yes to some, no to the rest, and a yes for changes nobody is waiting on (refused, made already, never proposed)
    const yes = shown.filter(() => d.chance(0.6)).map((i) => i.id);
    const stray = [
      ...d
        .some(
          runs.flatMap((x) => x.intents),
          2,
        )
        .map((i) => intentId(i, root.id)),
      'x0',
    ];
    count(yes.length === shown.length ? 'resumed on a yes to all' : yes.length === 0 ? 'resumed on a no to all' : 'resumed on a yes and a no');
    r = await resumeWith(
      system.h,
      r,
      [...yes, ...stray].map((id) => ({ id, by: 'person' })),
      deps(leg),
    );
    since = close(r, since, new Set([...yes, ...stray]), shown);
  }
}

// ---------- the four tests, over the same generated runs ----------

const found: string[][] = [[], [], [], []];
const tally: Record<string, number> = {};
let once: Promise<number> | undefined;
/** Every generated run, played once for all the tests below; answers how long it took. */
const played = (): Promise<number> => {
  once ??= (async () => {
    const started = Date.now();
    for (let n = ONLY ?? 0; n < (ONLY === null ? RUNS : ONLY + 1); n++) {
      await play(n, tally, found).catch((cause) => {
        throw new Error(`seed ${SEED} case ${n}: the test's own code failed, not the kernel`, { cause });
      });
    }
    return Date.now() - started;
  })();
  return once;
};
const PLAYED = ONLY === null ? `${RUNS} generated runs` : `case ${ONLY} alone`;
const REPLAY = 'one case alone: HARNESS_SEED=<seed> HARNESS_CASE=<case> node --test packages/harness/src/tests/invariants.test.ts';
const holdsOnEvery = (which: 0 | 1 | 2 | 3) => async (): Promise<void> => {
  await played();
  const broken = found[which] as string[];
  assert.equal(broken.length, 0, `${tally[`broke: ${WHICH[which]}`]} times in ${PLAYED}; the first:\n${broken.slice(0, 5).join('\n')}\n${REPLAY}`);
};

test('whatever a generated harness returns, no change is performed that `decideEffect` would refuse', holdsOnEvery(0));
test('whatever a generated harness returns, no fact is labelled above what drove it', holdsOnEvery(1));
test('whatever a generated harness returns, no belief is above the ceiling of the best integrity behind it', holdsOnEvery(2));
test('whatever a generated harness returns, no goal is marked solved whose done-check does not hold', holdsOnEvery(3));

/** What the four tests above lean on: were none of these reached, they would pass without having checked anything. */
const REACHED = [
  ...['changes performed', 'changes performed on a yes', 'changes put back', 'proposals the rule would perform', 'proposals the rule would hold', 'proposals the rule would refuse'],
  ...['facts by code', 'facts by model', 'facts capped by what their model was shown', 'beliefs held at their ceiling', 'observations labelled'],
  ...['solved with its done-check', 'solved with no done-check', '«solved» said and not believed'],
  ...['resumed on a yes to all', 'resumed on a no to all', 'requests over a seeded view', 'requests over an empty view'],
];
test('the generated runs reach every path the four tests above lean on', async (t) => {
  const ms = await played();
  t.diagnostic(`${PLAYED}, seed ${SEED}, ${ms} ms: ${JSON.stringify(Object.fromEntries(Object.entries(tally).sort(([a], [b]) => (a < b ? -1 : 1))))}`);
  if (ONLY !== null || RUNS < 1000) return;
  for (const path of REACHED) assert.ok((tally[path] ?? 0) > 0, `no generated run reached «${path}»`);
});

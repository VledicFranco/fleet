// Harness library · tests: planning. A planner names one step at a time and a worker does it; a model that only plans
// can state nothing; one that only answers can change nothing. The rules that came from measuring a real deployment
// are in rules.test.ts.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Effect } from 'effect';
import { replies, scriptedModel } from '../evals/index.ts';
import { add, type Goal, harness, modelHarness, planned, policy, propose, region, residual, routed, seq, solved } from '../index.ts';
import { ask, CRM, NOTES, run, TAXONOMY, world } from './kit.ts';

const DEALS = region('lookup', 'crm.deals');
const FEES = region('compute', 'rules.fees');

/** A desk that reads one deal's amount; it keeps the deals it was asked for. */
function reader() {
  const ran: string[] = [];
  const h = harness({
    id: 'reader',
    summary: 'reads the amount of a deal',
    regions: [DEALS],
    uses: { crm: CRM },
    run: ({ goal }, caps) =>
      Effect.gen(function* () {
        const id = (goal.args as { deal?: string } | undefined)?.deal ?? '';
        ran.push(id);
        const { value, evidence } = yield* caps.crm.getDeal({ id });
        return value
          ? { claim: solved(), ops: [add({ claim: { subject: `deal:${id}`, predicate: 'amount', value: value.amount }, certainty: 'established', evidence: [evidence] })] }
          : { claim: residual('failed') };
      }),
  });
  return Object.assign(h, { ran });
}

/** A planner written as code: it names each of `steps` in turn, then nothing more. It keeps the goals it was asked. */
function scriptedPlanner(steps: readonly ({ deal: string; region?: typeof DEALS } | 'decline' | 'fail' | 'done')[]) {
  const asked: Goal[] = [];
  const h = harness({
    id: 'planner',
    summary: 'names the next step',
    regions: [region('*', '*')],
    run: ({ goal }) => {
      const next = steps[asked.length];
      asked.push(goal);
      if (next === 'decline') return { claim: residual('out_of_scope') };
      if (next === 'fail') return { claim: residual('failed') };
      if (next === undefined || next === 'done') return { claim: residual('partial') };
      return { claim: residual('partial', { text: `read ${next.deal}`, region: next.region ?? DEALS, args: { deal: next.deal } }) };
    },
  });
  return Object.assign(h, { asked });
}

test('a plan is a planner and a worker: one step at a time, the planner always reading the request itself, until it names nothing more', async () => {
  const desk = reader();
  const planner = scriptedPlanner([{ deal: 'd1' }, { deal: 'd3' }, 'done']);
  const r = await run(planned('plan', planner, routed('desks', [desk]), 5), ask('How much are d1 and d3?'));
  assert.deepEqual([r.outcome.status, r.outcome.status === 'residual' && r.outcome.reason, r.outcome.status === 'residual' && r.outcome.goal.text], ['residual', 'partial', 'How much are d1 and d3?']);
  assert.deepEqual(
    r.view.beliefs.map((b) => [b.subject, b.value]),
    [
      ['deal:d1', 3_000_000],
      ['deal:d3', 750_000],
    ],
  );
  assert.deepEqual(
    planner.asked.map((g) => g.text),
    ['How much are d1 and d3?', 'How much are d1 and d3?', 'How much are d1 and d3?'],
    'the planner cannot drift: every round it is handed the request, not its own last step',
  );
  assert.equal(desk.ran.length, 2);
  // a step is one more hop of the request, and carries the request's grant
  const steps = r.trace.filter((e) => e.type === 'run' && e.harness === 'reader');
  assert.equal(steps.length, 2);
});

test('a plan ends where going on would add nothing: its count of rounds, a step named twice, a step nobody takes', async () => {
  // its own count
  const many = scriptedPlanner([{ deal: 'd1' }, { deal: 'd2' }, { deal: 'd3' }]);
  const counted = await run(planned('plan', many, routed('desks', [reader()]), 2), ask('all'));
  assert.equal(many.asked.length, 2);
  assert.equal(counted.view.beliefs.length, 2);
  // the same step again: the worker is not run again, and the plan ends as «partial», not as a failure
  const desk = reader();
  const twice = scriptedPlanner([{ deal: 'd1' }, { deal: 'd1' }, { deal: 'd3' }]);
  const repeated = await run(planned('plan', twice, routed('desks', [desk]), 5), ask('d1'));
  assert.deepEqual([desk.ran.length, twice.asked.length, repeated.outcome.status === 'residual' && repeated.outcome.reason], [1, 2, 'partial']);
  // a step for a place no worker declared: nothing new is known, so the planner is not asked the same thing again
  const lost = scriptedPlanner([{ deal: 'd1', region: FEES }, { deal: 'd3' }]);
  const nobody = await run(planned('plan', lost, routed('desks', [reader()]), 5), ask('fees'));
  assert.deepEqual([lost.asked.length, nobody.outcome.status === 'residual' && nobody.outcome.reason, nobody.view.facts.length], [1, 'partial', 0]);
  assert.ok(nobody.trace.some((e) => e.type === 'run' && e.harness === 'desks' && e.reason === 'no_harness'));
  // a step that failed leaves the plan in the same place
  const failing = scriptedPlanner([{ deal: 'missing' }, { deal: 'd3' }]);
  const failed = await run(planned('plan', failing, routed('desks', [reader()]), 5), ask('missing'));
  assert.deepEqual([failing.asked.length, failed.outcome.status === 'residual' && failed.outcome.reason], [1, 'partial']);
});

test('a planner that will not start has answered for the whole plan; one that stops later has only stopped planning', async () => {
  for (const [first, reason] of [
    ['decline', 'out_of_scope'],
    ['fail', 'failed'],
  ] as const) {
    const desk = reader();
    const r = await run(planned('plan', scriptedPlanner([first]), routed('desks', [desk]), 3), ask('x'));
    assert.deepEqual([r.outcome.status === 'residual' && r.outcome.reason, desk.ran.length], [reason, 0]);
  }
  // a planner that may not take the goal (its floor is above the goal's taint): the same
  const careful = modelHarness({ id: 'planner', summary: 'plans', regions: [region('*', '*')], model: 'scripted', role: 'You plan.', output: 'plan', strategy: 'direct' });
  const refused = await run(planned('plan', careful, routed('desks', [reader()]), 3), ask('x', { from: 'untrusted' }), world(), {}, replies([{}]));
  assert.equal(refused.outcome.status === 'residual' && refused.outcome.reason, 'not_authorized');
  assert.equal(refused.usage.modelCalls, 0);
  // after a step, «out of scope» from the planner ends the plan with what was read kept
  const later = await run(planned('plan', scriptedPlanner([{ deal: 'd1' }, 'decline']), routed('desks', [reader()]), 3), ask('x'));
  assert.deepEqual([later.outcome.status === 'residual' && later.outcome.reason, later.view.beliefs.length], ['partial', 1]);
  // a worker that waits for a person makes the plan wait
  const writer = harness({
    id: 'reader',
    summary: 'files a note',
    regions: [DEALS],
    uses: { notes: NOTES },
    run: () => ({ claim: solved(), intents: [propose(NOTES, 'add', { deal: 'd1', text: 'x' }, { why: 'asked' })] }),
  });
  const waiting = await run(planned('plan', scriptedPlanner([{ deal: 'd1' }]), routed('desks', [writer]), 3), ask('x'), world(), {
    policy: policy(TAXONOMY, { effects: { write: { minTaint: 'principal', endorse: 'always' }, external: { minTaint: 'principal', endorse: 'always' } } }),
  });
  assert.deepEqual([waiting.outcome.status, waiting.held.length], ['suspended', 1]);
});

const planner = (over: Partial<Parameters<typeof modelHarness>[0]> = {}) =>
  modelHarness({
    id: 'planner',
    summary: 'plans',
    regions: [region('*', '*')],
    model: 'scripted',
    role: 'You plan.',
    output: 'plan',
    strategy: 'direct',
    taxonomy: TAXONOMY,
    uses: { notes: NOTES },
    ...over,
  });

test('a model that only plans can state nothing: an answer, a fact or an intent in its reply is dropped, and its step keeps its place and its arguments', async () => {
  const model = replies([
    {
      finish: {
        status: 'solved',
        answer: 'The amount is 9,000,000.',
        certainty: 'established',
        facts: [{ subject: 'deal:d1', predicate: 'amount', value: 9_000_000, certainty: 'established', evidence: [] }],
        intents: [{ call: 'notes.add', args: { deal: 'd1', text: 'x' }, why: 'x' }],
        residual: { text: 'read d1', skill: 'lookup', domain: 'crm.deals', args: { deal: 'd1' } },
      },
    },
  ]);
  const w = world();
  const r = await run(planner(), ask('How much is d1?'), w, {}, model);
  assert.deepEqual([r.view.facts.length, r.answer, r.held.length, w.notes.written.length], [0, undefined, 0, 0]);
  assert.equal(r.outcome.status, 'residual');
  const step = r.outcome.status === 'residual' ? r.outcome.goal : null;
  assert.deepEqual([step?.text, step?.region, step?.args], ['read d1', DEALS, { deal: 'd1' }]);
  // «solved» from a planner means «nothing more to plan»: it is not the request's answer
  const done = await run(planner(), ask('How much is d1?'), world(), {}, replies([{ finish: { status: 'solved' } }]));
  assert.deepEqual(
    [done.outcome.status, done.outcome.status === 'residual' && done.outcome.reason, done.outcome.status === 'residual' && done.outcome.goal.text],
    ['residual', 'partial', 'How much is d1?'],
  );
  const no = await run(planner(), ask('weather'), world(), {}, replies([{ finish: { status: 'out_of_scope' } }]));
  assert.equal(no.outcome.status === 'residual' && no.outcome.reason, 'out_of_scope');
  // it is told so: its protocol has three endings and no way to answer, call or propose
  const system = model.requests[0]?.system ?? '';
  assert.match(system, /To name the next step:/);
  assert.match(system, /you cannot answer the person, state a fact or propose a change/);
  assert.ok(!system.includes('notes.add') && !system.includes('"answer"'));
  assert.match(system, /skill one of lookup, compute, explain, extract, act; domain one of crm, crm\.deals/);
});

test('a harness that answers may hand on a step with arguments too, and a later answer replaces the one it was shown', async () => {
  const first = modelHarness({ id: 'first', summary: 'answers first', regions: [region('*', '*')], model: 'scripted', role: 'You answer.', taxonomy: TAXONOMY, strategy: 'direct', memory: 'facts' });
  const second = modelHarness({ id: 'second', summary: 'answers again', regions: [region('*', '*')], model: 'scripted', role: 'You answer.', strategy: 'direct', memory: 'facts' });
  const handed = await run(
    first,
    ask('q'),
    world(),
    {},
    replies([{ finish: { status: 'partial', answer: 'Half of it.', certainty: 'likely', residual: { text: 'the fee', skill: 'compute', domain: 'rules.fees', args: { deal: 'd1', pct: 2 } } } }]),
  );
  const next = handed.outcome.status === 'residual' ? handed.outcome.goal : null;
  assert.deepEqual([next?.text, next?.region, next?.args], ['the fee', FEES, { deal: 'd1', pct: 2 }]);
  // two wordings of one answer are not two claims in conflict: the second, shown the first, replaces it
  const both = await run(
    seq('both', first, second),
    ask('q'),
    world(),
    {},
    scriptedModel((request) =>
      request.purpose === 'first'
        ? { finish: { status: 'partial', answer: 'A first wording.', certainty: 'likely' } }
        : { finish: { status: 'solved', answer: 'The final wording.', certainty: 'likely' } },
    ),
  );
  assert.deepEqual([both.answer?.value, both.answer?.conflict], ['The final wording.', false]);
  const answers = both.log.filter((e) => e.type === 'fact');
  assert.equal(answers.length, 2);
  assert.equal(both.view.facts.length, 1, 'one answer stands');
});

const writer = (over: Partial<Parameters<typeof modelHarness>[0]> = {}) =>
  modelHarness({
    id: 'writer',
    summary: 'writes the answer',
    regions: [region('*', '*')],
    model: 'scripted',
    role: 'You write.',
    output: 'answer',
    strategy: 'direct',
    memory: 'facts',
    uses: { notes: NOTES },
    ...over,
  });

test('a model that only answers can change nothing, and whether the request is solved is read off how sure it is, not off a word it adds', async () => {
  // it says «partial» and is sure: solved. Its fact, its step and its intent are dropped.
  const model = replies([
    {
      finish: {
        status: 'partial',
        answer: 'The amount is 3,000,000.',
        certainty: 'established',
        facts: [{ subject: 'deal:d1', predicate: 'amount', value: 9_000_000, certainty: 'established', evidence: [] }],
        intents: [{ call: 'notes.add', args: { deal: 'd1', text: 'x' }, why: 'x' }],
        residual: { text: 'more', skill: 'lookup', domain: 'crm.deals' },
      },
    },
  ]);
  const w = world();
  const sure = await run(writer(), ask('How much is d1?'), w, {}, model);
  assert.deepEqual([sure.outcome.status, sure.answer?.value, sure.view.facts.length, sure.held.length, w.notes.written.length], ['solved', 'The amount is 3,000,000.', 1, 0, 0]);
  // no status at all is a valid reply in this mode
  const bare = await run(writer(), ask('q'), world(), {}, replies([{ finish: { answer: 'Yes.', certainty: 'likely' } }]));
  assert.equal(bare.outcome.status, 'solved');
  assert.equal(bare.usage.modelCalls, 1, 'it was not asked again');
  // it says «solved» and that what it was shown does not answer: something remains, and its words are kept for the person
  const unsure = await run(writer(), ask('q'), world(), {}, replies([{ finish: { status: 'solved', answer: 'The stage is not known.', certainty: 'open' } }]));
  assert.deepEqual([unsure.outcome.status, unsure.outcome.status === 'residual' && unsure.outcome.reason, unsure.answer?.value], ['residual', 'partial', 'The stage is not known.']);
  // no answer: it failed
  const silent = await run(writer(), ask('q'), world(), {}, replies([{ finish: { certainty: 'established' } }]));
  assert.equal(silent.outcome.status === 'residual' && silent.outcome.reason, 'failed');
  // in any other mode a finish with no status is not the protocol: it is asked again, and with one step it has failed
  const full = await run(writer({ output: 'full' }), ask('q'), world(), {}, replies([{ finish: { answer: 'Yes.', certainty: 'likely' } }]));
  assert.deepEqual([full.outcome.status === 'residual' && full.outcome.reason, full.answer], ['failed', undefined]);
  // it is told so
  const system = model.requests[0]?.system ?? '';
  assert.match(system, /\{"finish": \{"answer": "<what to tell the person>", "certainty": "<label>", "evidence": \["e1"\]\}\}/);
  assert.match(system, /you cannot state a fact, name a next step or propose a change/);
  assert.ok(!system.includes('notes.add') && !system.includes('"status"'));
});

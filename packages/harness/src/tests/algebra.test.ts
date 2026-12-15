// Harness library · tests: the algebra. The combinators are held to laws, checked on hundreds of generated harnesses
// with a seeded source of chance: two systems are the same when, on the same request, they end the same way and leave
// the same facts. The laws are what lets a system be rearranged without re-reading every part.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Effect } from 'effect';
import { seeded } from '../evals/index.ts';
import { add, attempt, fail, type Harness, harness, orElse, pass, type Reason, region, repeat, residual, routed, type RunResult, seq, solved, stage, when } from '../index.ts';
import { ask, CRM, NO_CRM, run } from './kit.ts';

type Ending = 'solved' | 'same' | 'next' | 'decline' | 'failed' | 'blocked';

/** A harness that writes `writes` facts of its own and ends one way. What it writes says in which order it ran. */
const part = (id: string, writes: number, ending: Ending): Harness =>
  harness({
    id,
    summary: `${id}: writes ${writes}, ends ${ending}`,
    regions: [region('*', '*')],
    run: ({ goal, view }) => {
      const ops = Array.from({ length: writes }, (_x, i) => add({ claim: { subject: id, predicate: `p${i}`, value: view.facts.length }, certainty: 'likely' }));
      const reason: Reason = ending === 'failed' ? 'failed' : ending === 'blocked' ? 'blocked' : ending === 'decline' ? 'out_of_scope' : 'partial';
      if (ending === 'solved') return { claim: solved(), ops };
      if (ending === 'next') return { claim: residual('partial', { text: `after ${id}` }), ops };
      return { claim: residual(reason, goal), ops };
    },
  });

const ENDINGS: Ending[] = ['solved', 'same', 'next', 'decline', 'failed', 'blocked'];

/** What a run leaves that another system must leave too to count as the same. */
const observed = (r: RunResult) => ({
  status: r.outcome.status,
  reason: r.outcome.status === 'residual' ? r.outcome.reason : null,
  goal: r.outcome.status === 'residual' ? r.outcome.goal.text : null,
  facts: r.view.facts.map((f) => `${f.claim.subject}.${f.claim.predicate}=${f.claim.value}`),
});

const same = async (a: Harness, b: Harness, why: string): Promise<void> => {
  const [ra, rb] = [await run(a, ask('start')), await run(b, ask('start'))];
  assert.deepEqual(observed(ra), observed(rb), why);
};

/** Three generated parts with distinct ids. */
function triple(random: () => number, n: number): [Harness, Harness, Harness] {
  const one = (name: string): Harness => part(`${name}${n}`, Math.floor(random() * 3), ENDINGS[Math.floor(random() * ENDINGS.length)] as Ending);
  return [one('a'), one('b'), one('c')];
}

test('`seq` is associative, and `pass` is its identity on both sides', async () => {
  const random = seeded(101);
  for (let n = 0; n < 150; n++) {
    const [a, b, c] = triple(random, n);
    await same(seq('l', seq('ab', a, b), c), seq('r', a, seq('bc', b, c)), `(${a.declares.summary}; ${b.declares.summary}); ${c.declares.summary}`);
    await same(seq('flat', a, b, c), seq('r', a, seq('bc', b, c)), 'three in a row is the same as nested');
    await same(seq('left', pass(), a), a, `pass; ${a.declares.summary}`);
    await same(seq('right', a, pass()), a, `${a.declares.summary}; pass`);
  }
});

test('`orElse` is associative, `fail` is its identity, and when nothing solves it nothing is left', async () => {
  const random = seeded(202);
  for (let n = 0; n < 150; n++) {
    const [a, b, c] = triple(random, n);
    await same(orElse('l', orElse('ab', a, b), c), orElse('r', a, orElse('bc', b, c)), `(${a.declares.summary} | ${b.declares.summary}) | ${c.declares.summary}`);
    const alone = await run(orElse('only', a), ask('start'));
    const withFail = [await run(orElse('f1', fail(), a), ask('start')), await run(orElse('f2', a, fail()), ask('start'))];
    for (const r of withFail) {
      assert.equal(r.outcome.status, alone.outcome.status);
      assert.deepEqual(observed(r).facts, observed(alone).facts);
    }
    if (alone.outcome.status === 'residual') assert.equal(alone.view.facts.length, 0, 'a try that did not solve leaves no fact');
  }
});

test('a failed `attempt` leaves the view as it found it and hands the goal on as it came', async () => {
  const random = seeded(303);
  for (let n = 0; n < 100; n++) {
    const [a, b] = triple(random, n);
    const r = await run(seq('s', stage('first', part(`w${n}`, 2, 'solved')), attempt('try', a), b), ask('start'));
    const tried = await run(attempt('try', a), ask('start'));
    if (tried.outcome.status === 'residual') {
      assert.equal(tried.outcome.reason, 'out_of_scope');
      assert.equal(tried.outcome.goal.text, 'start');
      assert.equal(tried.view.facts.length, 0);
      // so in a sequence the part after it sees exactly what the part before left
      assert.equal(r.view.facts.filter((f) => f.claim.subject === a.declares.id).length, 0);
    } else assert.equal(tried.view.facts.length, a.declares.summary.includes('writes 0') ? 0 : tried.view.facts.length);
  }
});

test('`repeat` once is the part itself, and however many times it is asked it ends', async () => {
  const random = seeded(404);
  for (let n = 0; n < 60; n++) {
    const [a] = triple(random, n);
    await same(repeat('once', a, 1), a, a.declares.summary);
    const many = await run(repeat('many', a, 1000), ask('start'), undefined, { maxRuns: 20 });
    assert.ok(many.trace.filter((e) => e.type === 'run').length <= 21, "bounded by its own count, the circle check, or the request's cap on runs");
  }
  // a part that keeps writing and handing the same goal back is stopped by the cap on runs, with what it wrote kept
  const busy = await run(repeat('busy', part('busy-part', 1, 'same'), 1000), ask('start'), undefined, { maxRuns: 10 });
  assert.equal(busy.outcome.status === 'residual' && busy.outcome.reason, 'budget');
  assert.equal(busy.view.facts.length, 9);
  let runs = 0;
  const counter = harness({
    id: 'counter',
    summary: 'counts its runs',
    regions: [region('*', '*')],
    run: ({ goal }) => {
      runs += 1;
      return { claim: residual('partial', goal), ops: [add({ claim: { subject: 'n', predicate: `run${runs}`, value: runs }, certainty: 'likely' })] };
    },
  });
  await run(repeat('thrice', counter, 3), ask('start'));
  assert.equal(runs, 3);
});

test('a guard runs its part only for the goals it lets through', async () => {
  const yes = part('yes', 1, 'solved');
  assert.equal(
    (
      await run(
        when('g', (goal) => goal.text === 'start', yes),
        ask('start'),
      )
    ).outcome.status,
    'solved',
  );
  const no = await run(
    when('g', (goal) => goal.text === 'other', yes),
    ask('start'),
  );
  assert.equal(no.outcome.status === 'residual' && no.outcome.reason, 'out_of_scope');
  assert.equal(no.view.facts.length, 0);
});

test("a system of harnesses is a harness: it nests to any depth and the kernel's checks reach every part", async () => {
  const reads = harness({
    id: 'reads',
    summary: 'reads a deal',
    regions: [region('lookup', 'crm.deals')],
    uses: { crm: CRM },
    run: (_input, caps) =>
      Effect.gen(function* () {
        const { value, evidence } = yield* caps.crm.getDeal({ id: 'd1' });
        return { claim: solved(), ops: [add({ claim: { subject: 'deal:d1', predicate: 'amount', value: value?.amount ?? 0 }, certainty: 'established', evidence: [evidence] })] };
      }),
  });
  const deep = seq('s1', pass('p1'), orElse('o1', fail('f1'), seq('s2', attempt('t1', fail('f2')), routed('desk', [repeat('again', reads, 2)]))));
  const r = await run(deep, ask('amount of d1', { region: region('lookup', 'crm.deals') }));
  assert.equal(r.outcome.status, 'solved');
  assert.equal(r.view.facts[0]?.integrity, 'record');
  // the same system under a grant that lacks the capability: the part four levels down is the one refused
  const denied = await run(deep, ask('amount of d1', { region: region('lookup', 'crm.deals'), grant: NO_CRM }));
  assert.notEqual(denied.outcome.status, 'solved');
  assert.equal(denied.usage.calls, 0);
  assert.ok(denied.trace.some((e) => e.type === 'run' && e.harness === 'reads' && e.reason === 'not_authorized'));
  // and the map of the whole system can be read from its parts
  assert.deepEqual(
    deep.parts?.map((p) => p.declares.id),
    ['p1', 'o1'],
  );
});

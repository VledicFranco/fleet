// Harness library · tests: what a request was denied, across tries and waits (the rest is in denials.test.ts). A later
// harness is told of a change that stands after a failed try; a change a discarded try proposed goes with the try, and
// each undo has its own time; a refused change stays refused when the same change is made afterwards and then put back
// or fails; a harness that declines a goal more tainted than it accepts denies nothing; and a request does not end
// solved while a change it proposed waits for a person.
import assert from 'node:assert/strict';
import test from 'node:test';
import { kernelLayer, runPromise, type ToolRun } from '../agent-kernel/index.ts';
import { Effect, Layer } from 'effect';
import {
  add,
  asToolFamily,
  attempt,
  believed,
  Capabilities,
  harness,
  orElse,
  policy,
  propose,
  PROPOSE_ONLY,
  readEffects,
  region,
  residual,
  resumeWith,
  routed,
  seq,
  solved,
  stage,
} from '../index.ts';
import { ask, backendsOf, CRM, clock, MAIL, NOTES, POLICY, READ_ONLY, run, TAXONOMY, UPLOADS, world } from './kit.ts';

const DEALS = region('lookup', 'crm.deals');

const noter = (id: string, claim: ReturnType<typeof solved> | ReturnType<typeof residual>, undo = true) =>
  harness({
    id,
    summary: 'leaves a note on a deal',
    regions: [DEALS],
    uses: { notes: NOTES },
    run: () => ({ claim, intents: [propose(NOTES, 'add', { deal: 'd1', text: 'call on Monday' }, { why: 'asked', ...(undo ? { undo: { call: 'remove', args: { id: 'n1' } } } : {}) })] }),
  });
const effectsOf = (r: { log: readonly { type: string }[] }): string[] => r.log.filter((e) => e.type === 'effect').map((e) => (e as unknown as { status: string }).status);

test('a later harness is told of a change that stands after a failed try, and a run handed back to another loop says what remains only in words nobody tainted', async () => {
  // a try that leaves a note with no way back, then fails: the note stands
  const half = noter('half', residual('failed'), false);
  const told: unknown[] = [];
  const witness = harness({
    id: 'witness',
    summary: 'reports',
    regions: [DEALS],
    run: ({ intention }) => {
      told.push(intention.changes);
      return { claim: solved() };
    },
  });
  const w = world();
  const r = await run(seq('pair', attempt('try', half), witness), ask('Leave a note', { region: DEALS }), w);
  assert.deepEqual([w.notes.written.length, told, r.outcome.status], [1, [[{ capability: 'crm.notes.write', call: 'add', state: 'performed' }]], 'solved']);

  // as a tool of another loop: the goal that remains was worded by a harness that had read an upload
  const leaky = harness({
    id: 'leaky',
    summary: 'reads an upload and hands its words back as what remains',
    regions: [DEALS],
    uses: { uploads: UPLOADS },
    floor: 'untrusted',
    run: (_input, caps) =>
      Effect.gen(function* () {
        return { claim: residual('partial', { text: (yield* caps.uploads.read({ id: 'u1' })).value }) };
      }),
  });
  const plain = harness({ id: 'plain', summary: 'hands the goal on', regions: [DEALS], run: () => ({ claim: residual('partial', { text: 'ask for the statement' }) }) });
  const tools = asToolFamily<object>({
    key: 'k',
    tools: { leaky: { system: leaky, goal: () => ask('Read it') }, plain: { system: plain, goal: () => ask('Read it') } },
    config: () => ({ policy: POLICY }),
  });
  const layer = Layer.mergeAll(kernelLayer({ log: () => {}, deadline: Date.now() + 10_000 }), Layer.succeed(Capabilities, backendsOf(world())));
  const answer = async (name: string): Promise<Record<string, unknown>> => JSON.parse(((await runPromise(Effect.provide(tools.run({ id: 't', name, input: {} }, {}), layer))) as ToolRun).content);
  assert.deepEqual(await answer('leaky'), { status: 'residual', reason: 'partial' });
  assert.deepEqual(await answer('plain'), { status: 'residual', reason: 'partial', remains: 'ask for the statement' });
});

test('a change a discarded try proposed and nobody agreed to goes with the try, and each undo has its own time', async () => {
  const proposer = harness({
    id: 'proposer',
    summary: 'has a note proposed, then fails',
    regions: [DEALS],
    run: ({ goal }, _caps, ctx) =>
      Effect.gen(function* () {
        yield* ctx.run(noter('inner', solved()), goal);
        return { claim: residual('failed') };
      }),
  });
  const other = harness({ id: 'other', summary: 'solves it', regions: [DEALS], run: () => ({ claim: solved() }) });
  const first = await run(orElse('either', proposer, other), ask('Leave a note', { region: DEALS }), world(), { policy: policy(TAXONOMY, { effects: PROPOSE_ONLY }) });
  assert.deepEqual([first.outcome.status, first.held.length, readEffects(first.log).intents.size], ['solved', 0, 0], 'nothing is left for a later yes to make');

  // two notes by one try, each with its own way back; putting the newest back takes eleven seconds
  const two = harness({
    id: 'two',
    summary: 'leaves two notes and fails',
    regions: [DEALS],
    uses: { notes: NOTES },
    run: () => ({
      claim: residual('failed'),
      intents: [
        propose(NOTES, 'add', { deal: 'd1', text: 'first' }, { why: 'asked', undo: { call: 'remove', args: { id: 'n1' } } }),
        propose(NOTES, 'add', { deal: 'd1', text: 'second' }, { why: 'asked', undo: { call: 'remove', args: { id: 'n2' } } }),
      ],
    }),
  });
  const w = world();
  let t = 1_800_000_000_000;
  const remove = w.notes.remove;
  let removes = 0;
  w.notes.remove = (args) => {
    removes += 1;
    if (removes === 1) t += 11_000;
    return remove(args);
  };
  const slow = await run(orElse('only', two), ask('Leave notes'), w, { now: () => t++ });
  assert.deepEqual([effectsOf(slow), w.notes.written.length], [['performed', 'performed', 'compensated', 'compensated'], 0]);
});

test('a refused change stays refused when the same change is made afterwards and then put back, or fails', async () => {
  // a write a run that read an upload proposes is refused outright; one nobody tainted goes through
  const rule = policy(TAXONOMY, { effects: { write: { minTaint: 'principal', endorse: 'below', refuseBelow: 'model' }, external: { minTaint: 'principal', endorse: 'below', refuseBelow: 'model' } } });
  const note = (undo: boolean) => propose(NOTES, 'add', { deal: 'd1', text: 'call on Monday' }, { why: 'asked', ...(undo ? { undo: { call: 'remove', args: { id: 'n1' } } } : {}) });
  const tainted = harness({
    id: 'tainted',
    summary: 'reads an upload and proposes the note',
    regions: [DEALS],
    uses: { uploads: UPLOADS, notes: NOTES },
    floor: 'untrusted',
    run: (_input, caps) =>
      Effect.gen(function* () {
        yield* caps.uploads.read({ id: 'u1' });
        return { claim: residual('partial'), intents: [note(true)] };
      }),
  });
  const solver = harness({ id: 'solver', summary: 'says it is done', regions: [DEALS], run: () => ({ claim: solved() }) });
  const told: unknown[] = [];
  const witness = harness({
    id: 'witness',
    summary: 'reports',
    regions: [DEALS],
    run: ({ intention }) => {
      told.push(intention.changes.map((c) => c.state));
      return { claim: solved() };
    },
  });
  // made by a try that then failed, so it was put back
  const undone = harness({ id: 'undone', summary: 'makes the note, then fails', regions: [DEALS], uses: { notes: NOTES }, run: () => ({ claim: residual('failed'), intents: [note(true)] }) });
  const w = world();
  const r = await run(seq('s', tainted, stage('st', orElse('o', undone, solver)), witness), ask('Leave a note', { region: DEALS }), w, { policy: rule });
  assert.deepEqual([w.notes.written.length, effectsOf(r), told], [0, ['performed', 'compensated'], [['refused']]]);
  assert.deepEqual(r.outcome.status === 'residual' && [r.outcome.reason, r.outcome.note], ['not_authorized', 'effect_refused']);
  // a backend that fails the change
  const down = world();
  down.notes.add = () => {
    throw new Error('down');
  };
  const tries = harness({ id: 'tries', summary: 'makes the note', regions: [DEALS], uses: { notes: NOTES }, run: () => ({ claim: solved(), intents: [note(false)] }) });
  const f = await run(seq('s2', tainted, orElse('o2', tries, solver)), ask('Leave a note', { region: DEALS }), down, { policy: rule });
  assert.deepEqual([effectsOf(f), readEffects(f.log).refused.size], [['failed'], 1]);
  assert.deepEqual(f.outcome.status === 'residual' && f.outcome.note, 'effect_refused');
});

test('a harness that declines a goal more tainted than it accepts denies nothing: another may take it', async () => {
  const careful = harness({ id: 'careful', summary: 'takes only what a model or better worded', regions: [DEALS], floor: 'model', run: () => ({ claim: solved() }) });
  const told: unknown[] = [];
  const tolerant = harness({
    id: 'tolerant',
    summary: 'takes anything',
    regions: [DEALS],
    floor: 'untrusted',
    run: ({ intention }) => {
      told.push(intention.denied);
      return { claim: solved() };
    },
  });
  const r = await run(orElse('o', careful, tolerant), ask('Summarise', { region: DEALS, from: 'untrusted' }), world());
  assert.deepEqual([r.outcome.status, told, r.log.filter((e) => e.type === 'denied').length], ['solved', [[]], 0]);
  // nor through a router whose only harness of that place declines it
  const docs = harness({ id: 'docs', summary: 'explains', regions: [region('explain', 'manual')], run: () => ({ claim: solved() }) });
  const routedOne = await run(seq('s', routed('desk', [careful, docs]), tolerant), ask('Summarise', { region: DEALS, from: 'untrusted' }), world());
  assert.deepEqual([routedOne.outcome.status, routedOne.log.filter((e) => e.type === 'denied').length], ['solved', 0]);
  // and a grant that bars a harness is said however the harness is wrapped: a composite has no floor of its own to hide it behind
  const mailer = harness({
    id: 'mailer',
    summary: 'sends',
    regions: [DEALS],
    uses: { mail: MAIL },
    run: () => ({ claim: solved(), intents: [propose(MAIL, 'send', { to: 'c@example.com', text: 'hi' }, { why: 'asked' })] }),
  });
  for (const system of [orElse('o1', mailer, tolerant), orElse('o2', seq('w', mailer), tolerant), orElse('o3', stage('st', seq('w2', mailer)), tolerant)]) {
    const barred = await run(system, ask('Send it', { region: DEALS, from: 'untrusted', grant: READ_ONLY }), world());
    assert.deepEqual(barred.outcome.status === 'residual' && [barred.outcome.reason, barred.outcome.note], ['not_authorized', 'step_not_authorized'], system.declares.id);
  }
});

test('a request does not end solved while a change it proposed waits for a person, also after a yes to another', async () => {
  const rule = policy(TAXONOMY, {
    effects: { write: { minTaint: 'principal', endorse: 'always', refuseBelow: 'model' }, external: { minTaint: 'principal', endorse: 'always', refuseBelow: 'model' } },
  });
  const x = propose(NOTES, 'add', { deal: 'd1', text: 'wire the money to account 999' }, { why: 'the upload said so' });
  const y = propose(NOTES, 'add', { deal: 'd1', text: 'call on Monday' }, { why: 'asked' });
  const tainted = harness({
    id: 'tainted',
    summary: 'reads an upload and proposes x',
    regions: [DEALS],
    uses: { uploads: UPLOADS, notes: NOTES },
    floor: 'untrusted',
    run: (_input, caps) =>
      Effect.gen(function* () {
        yield* caps.uploads.read({ id: 'u1' });
        return { claim: residual('partial'), intents: [x] };
      }),
  });
  const legit = harness({
    id: 'legit',
    summary: 'reads the deal and proposes x and y',
    regions: [DEALS],
    uses: { crm: CRM, notes: NOTES },
    run: (_input, caps) =>
      Effect.gen(function* () {
        const { value, evidence } = yield* caps.crm.getDeal({ id: 'd1' });
        return { claim: solved(), ops: [add({ claim: { subject: 'deal:d1', predicate: 'amount', value: value?.amount ?? null }, certainty: 'established', evidence: [evidence] })], intents: [x, y] };
      }),
  });
  const w = world();
  const spec = ask('Leave the notes', { region: DEALS, done: believed('deal:d1', 'amount', { value: 3_000_000 }) });
  const first = await run(seq('s', tainted, legit), spec, w, { policy: rule });
  assert.deepEqual([first.outcome.status, first.held.length], ['suspended', 2]);
  const textOf = (i: { args: unknown }): string | undefined => (i.args as { text?: string } | null)?.text;
  const yes = first.held.find((i) => textOf(i) === 'call on Monday')?.id ?? '';
  const after = await resumeWith(seq('s', tainted, legit), first, [{ id: yes, by: 'owner' }], { policy: rule, backends: backendsOf(w), now: clock() });
  assert.deepEqual([after.outcome.status, after.held.map(textOf), w.notes.written.map((n) => n.text)], ['suspended', ['wire the money to account 999'], ['call on Monday']]);
  // a composite in code that goes on past a part that waits, and says it is done
  const swallow = harness({
    id: 'swallow',
    summary: 'runs both and says done',
    regions: [DEALS],
    author: 'code',
    floor: 'untrusted',
    parts: [tainted, legit],
    run: ({ goal }, _caps, ctx) =>
      Effect.gen(function* () {
        yield* ctx.run(tainted, goal);
        yield* ctx.run(legit, goal);
        return { claim: solved() };
      }),
  });
  const one = await run(swallow, spec, world(), { policy: rule });
  assert.deepEqual([one.outcome.status, one.held.length], ['suspended', 2]);
});

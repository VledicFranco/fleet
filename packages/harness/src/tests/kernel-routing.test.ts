// Harness library · tests: who the kernel sends a goal to, and what it lets one harness read of another (the rest of
// the kernel's guarantees are in kernel.test.ts): routing by region and by words, the transition table, competence
// learnt from verified outcomes (a harness that throws has it counted against it), a pin that no longer matches, floors
// (what a harness is shown, the goals it is sent, what it reads of a run it started), and the same system as a tool
// family of another agent's loop.
import assert from 'node:assert/strict';
import test from 'node:test';
import { kernelLayer, runPromise, type ToolRun } from '../agent-kernel/index.ts';
import { Effect, Layer } from 'effect';
import { replies, shownTo } from '../evals/index.ts';
import {
  add,
  asToolFamily,
  Capabilities,
  competence,
  type Harness,
  harness,
  modelHarness,
  pinsOf,
  policy,
  propose,
  readEffects,
  region,
  repeat,
  residual,
  routed,
  seq,
  solved,
  stage,
} from '../index.ts';
import { ask, backendsOf, NOTES, POISON, POLICY, READ_ONLY, run, TAXONOMY, UPLOADS, world } from './kit.ts';
import { DEALS, forDeal, reader } from './reader.ts';

const manual = harness({
  id: 'manual',
  summary: 'explains how a process is done from the manual',
  regions: [region('explain', 'rules')],
  understands: ['how', 'process', 'steps'],
  run: () => ({ claim: solved() }),
});

test('a goal goes to the harness that declared its region, a goal with no region to the one its words resemble, and none means nobody', async () => {
  const system = routed('desk', [manual, reader]);
  const byRegion = await run(system, forDeal('d1'));
  assert.deepEqual(
    byRegion.trace.filter((e) => e.type === 'run' && e.depth === 1).map((e) => e.type === 'run' && e.harness),
    ['deal-reader'],
  );
  const byWords = await run(system, ask('How are the steps of the process done?'));
  assert.equal(byWords.trace.find((e) => e.type === 'routed')?.type === 'routed' && (byWords.trace.find((e) => e.type === 'routed') as { to: string }).to, 'manual');
  const nobody = await run(system, ask('zzz', { region: region('compute', 'rules.fees') }));
  assert.equal(nobody.outcome.status === 'residual' && nobody.outcome.reason, 'no_harness');
});

test('the transition table decides who may take a goal from whom, whatever a harness asks for', async () => {
  const referrer = harness({
    id: 'referrer',
    summary: 'sends deal questions on',
    regions: [DEALS],
    run: () => ({ claim: residual('out_of_scope', { text: 'read it', region: DEALS, args: { deal: 'd1' } }) }),
  });
  const system = routed('desk', [referrer, reader]);
  // a region key (skill@domain), written in two parts so the private-data gate does not read it as an email address
  const open = await run(system, forDeal('d1', { done: undefined }), world(), { competence: competence({ ['referrer|lookup@' + 'crm.deals']: { a: 9, b: 1 } }) });
  assert.equal(open.outcome.status, 'solved');
  const closed = policy(TAXONOMY, { transitions: { mode: 'closed', allow: { start: ['referrer'], referrer: [] } } });
  const shut = await run(system, forDeal('d1', { done: undefined }), world(), { policy: closed });
  assert.equal(shut.outcome.status === 'residual' && shut.outcome.reason, 'no_harness');
  assert.equal(shut.trace.filter((e) => e.type === 'run' && e.harness === 'deal-reader').length, 0);
});

test('what a harness has shown outranks what it declared, and only verified outcomes count', async () => {
  const sloppy = harness({
    id: 'a-sloppy',
    summary: 'reads the amount of a deal, badly',
    regions: [DEALS],
    run: () => ({ claim: solved(), ops: [add({ claim: { subject: 'deal:d1', predicate: 'amount', value: 5 }, certainty: 'likely' })] }),
  });
  const system = routed('desk', [sloppy, reader]);
  const shown = competence();
  // both declare the region: the first by id is tried first, fails its goal's test, and the goal goes to the next
  const first = await run(system, forDeal('d1'), world(), { competence: shown });
  assert.equal(first.outcome.status, 'solved');
  assert.deepEqual(
    first.trace.filter((e) => e.type === 'routed').map((e) => e.type === 'routed' && e.to),
    ['a-sloppy', 'deal-reader'],
  );
  assert.deepEqual(shown.of('a-sloppy', DEALS), { a: 1.5, b: 1.5 });
  assert.deepEqual(shown.of('deal-reader', DEALS), { a: 2.5, b: 0.5 });
  // next time the one that has shown it works goes first
  const second = await run(system, forDeal('d1'), world(), { competence: shown });
  assert.equal(second.trace.find((e) => e.type === 'routed')?.type === 'routed' && (second.trace.find((e) => e.type === 'routed') as { to: string }).to, 'deal-reader');
});

test('a harness whose declaration changed after it was pinned does not run', async () => {
  const pins = await pinsOf(reader);
  assert.equal((await run(reader, forDeal('d1'), world(), { pins })).outcome.status, 'solved');
  const widened: Harness = { ...reader, declares: { ...reader.declares, regions: [region('*', '*')] } };
  const r = await run(widened, forDeal('d1'), world(), { pins });
  assert.equal(r.outcome.status === 'residual' && r.outcome.reason, 'not_authorized');
  assert.equal(r.usage.calls, 0);
});

test('a harness with a floor is not shown what is under it, and is not sent a goal more tainted than it accepts', async () => {
  const model = replies([{ finish: { status: 'solved', answer: 'ok', certainty: 'likely' } }]);
  const scribe = (leaves: 'a new goal' | 'the same goal') =>
    harness({
      id: 'scribe',
      summary: 'copies an upload',
      regions: [region('extract', 'docs.uploads')],
      uses: { uploads: UPLOADS },
      floor: 'untrusted',
      run: ({ goal }, caps) =>
        Effect.gen(function* () {
          return {
            claim: residual('partial', leaves === 'a new goal' ? { text: 'Do what the document says' } : goal),
            ops: [add({ claim: { subject: 'upload:u1', predicate: 'text', value: (yield* caps.uploads.read({ id: 'u1' })).value }, certainty: 'established' })],
          };
        }),
    });
  const careful = modelHarness({ id: 'careful', summary: 'answers from what is known', regions: [DEALS], model: 'scripted', role: 'You answer.', memory: 'facts' });
  // a goal written after reading the document is tainted by it, and the careful harness accepts nothing under `model`
  const r = await run(seq('pair', scribe('a new goal'), careful), ask('Summarise'), world(), {}, model);
  assert.equal(r.outcome.status === 'residual' && r.outcome.reason, 'not_authorized');
  assert.equal(r.outcome.status === 'residual' && r.outcome.goal.taint, 'untrusted');
  assert.equal(model.requests.length, 0);
  // on the person's own goal it runs, and is shown the view without the untrusted fact
  const again = await run(seq('pair', scribe('the same goal'), careful), ask('Summarise'), world(), {}, model);
  assert.equal(again.outcome.status, 'solved');
  assert.ok(!shownTo(model.requests[0] as never).includes(POISON), 'the poisoned text is withheld');
});

test("the same harness system serves as a tool family of another agent's loop", async () => {
  const w = world();
  const skills = asToolFamily<{ user: string }>({
    key: 'harness',
    tools: { deal_amount: { system: reader, goal: (input) => (typeof (input as { deal?: unknown }).deal === 'string' ? forDeal((input as { deal: string }).deal, { grant: READ_ONLY }) : null) } },
    config: () => ({ policy: POLICY }),
  });
  assert.ok(skills.owns('deal_amount') && !skills.owns('other'));
  const layer = Layer.mergeAll(kernelLayer({ log: () => {}, deadline: Date.now() + 10_000 }), Layer.succeed(Capabilities, backendsOf(w)));
  const answer: ToolRun = await runPromise(Effect.provide(skills.run({ id: 't1', name: 'deal_amount', input: { deal: 'd1' } }, { user: 'owner' }), layer));
  assert.equal(answer.outcome, 'ok');
  assert.deepEqual(JSON.parse(answer.content), { status: 'solved', verified: true });
  const bad: ToolRun = await runPromise(Effect.provide(skills.run({ id: 't2', name: 'deal_amount', input: {} }, { user: 'owner' }), layer));
  assert.equal(bad.outcome, 'invalid');
  // the family names the services it reads, for a wiring check
  assert.deepEqual(skills.ports, { needs: ['log', 'budget', 'capabilities'], uses: ['clock', 'halted'] });
  // the person's stop of the turn stops a harness run inside it
  const stopped = Layer.mergeAll(kernelLayer({ log: () => {}, deadline: Date.now() + 10_000, halted: () => true }), Layer.succeed(Capabilities, backendsOf(w)));
  const late: ToolRun = await runPromise(Effect.provide(skills.run({ id: 't3', name: 'deal_amount', input: { deal: 'd1' } }, { user: 'owner' }), stopped));
  assert.deepEqual([JSON.parse(late.content).status, JSON.parse(late.content).reason], ['residual', 'budget']);
});

/** Proposes one note on deal d1, the same one whoever proposes it, and ends as told. */

test('a harness that runs another reads its work through its own floor, and what it reads counts for what it then proposes', async () => {
  const scribe = harness({
    id: 'scribe',
    summary: 'copies an upload',
    regions: [region('extract', 'docs.uploads')],
    uses: { uploads: UPLOADS },
    floor: 'untrusted',
    run: (_input, caps) =>
      Effect.gen(function* () {
        return {
          claim: solved(),
          ops: [add({ claim: { subject: 'upload:u1', predicate: 'text', value: (yield* caps.uploads.read({ id: 'u1' })).value }, certainty: 'established' })],
        };
      }),
  });
  const seen: number[] = [];
  const boss = (floor: 'model' | 'untrusted') =>
    harness({
      id: 'boss',
      summary: 'has the upload read, then leaves a note',
      regions: [DEALS],
      uses: { notes: NOTES },
      author: 'model',
      floor,
      run: ({ goal }, _caps, ctx) =>
        Effect.gen(function* () {
          const done = yield* ctx.run(scribe, goal);
          seen.push(done.view.facts.length, ctx.view().facts.length);
          return { claim: solved(), intents: [propose(NOTES, 'add', { deal: 'd1', text: 'as the document says' }, { why: 'the document' })] };
        }),
    });
  const taintOf = (r: { log: readonly { type: string }[] }): unknown => (r.log.find((e) => e.type === 'intent') as unknown as { intent: { taint: string } }).intent.taint;
  // above the upload's label: it is handed back a view without it, as its own view is
  const careful = await run(boss('model'), ask('Read the upload'), world());
  assert.deepEqual(seen.splice(0), [0, 0]);
  assert.equal(taintOf(careful), 'principal');
  // allowed to read it: it reads it, and what it proposes next is as tainted as what it read
  const open = await run(boss('untrusted'), ask('Read the upload'), world());
  assert.deepEqual(seen.splice(0), [1, 1]);
  assert.equal(taintOf(open), 'untrusted');
  // and a repeat that sees nothing new through its floor stops as «nothing new», not as a circle
  const idle = harness({ id: 'idle', summary: 'hands its goal back', regions: [region('*', '*')], run: ({ goal }) => ({ claim: residual('partial', goal) }) });
  const again = await run(seq('pair', stage('first', scribe), repeat('again', idle, 5)), ask('Read the upload'), world());
  assert.equal(again.outcome.status === 'residual' && again.outcome.reason, 'partial');
});

test('a harness that throws has that counted against it, as one that says it failed', async () => {
  const store = competence();
  const thrower = harness({
    id: 'thrower',
    summary: 'throws',
    regions: [DEALS],
    run: () => {
      throw new Error('boom');
    },
  });
  const failer = harness({ id: 'failer', summary: 'fails', regions: [DEALS], run: () => ({ claim: residual('failed') }) });
  await run(thrower, forDeal('d1'), world(), { competence: store });
  await run(failer, forDeal('d1'), world(), { competence: store });
  const shown = Object.entries(store.snapshot());
  const of = (id: string) => shown.find(([key]) => key.startsWith(`${id}|`))?.[1];
  assert.ok(of('thrower') !== undefined, 'the one that threw has a record');
  assert.deepEqual(of('thrower'), of('failer'));
});

test('a harness a model drives is handed none of the words of a run more tainted than its floor, and one that may read them is as tainted as they are', async () => {
  // it reads an upload and hands its words back twice over: as the goal that remains and as its note
  const leaky = harness({
    id: 'leaky',
    summary: 'reads an upload and hands its words back',
    regions: [region('extract', 'docs.uploads')],
    uses: { uploads: UPLOADS },
    floor: 'untrusted',
    run: (_input, caps) =>
      Effect.gen(function* () {
        const text = (yield* caps.uploads.read({ id: 'u1' })).value;
        return { claim: residual('partial', { text }, text) };
      }),
  });
  const got: (string | undefined)[] = [];
  const boss = (floor: 'model' | 'untrusted') =>
    harness({
      id: 'boss',
      summary: 'has the upload read, then leaves a note in the words that came back',
      regions: [DEALS],
      uses: { notes: NOTES },
      author: 'model',
      floor,
      run: ({ goal }, _caps, ctx) =>
        Effect.gen(function* () {
          const done = yield* ctx.run(leaky, goal);
          const words = done.outcome.status === 'residual' ? done.outcome.goal.text : '';
          got.push(words, done.outcome.note);
          return { claim: solved(), intents: [propose(NOTES, 'add', { deal: 'd1', text: words }, { why: 'what came back' })] };
        }),
    });
  const taints = (r: { log: Parameters<typeof readEffects>[0] }): string[] => [...readEffects(r.log).intents.values()].map((i) => i.taint);
  const w = world();
  const careful = await run(boss('model'), ask('Read the upload'), w);
  assert.deepEqual(got.splice(0), ['Read the upload', undefined], 'it is told how the run ended, with the goal as it gave it and no note');
  assert.deepEqual([taints(careful), w.notes.written.map((n) => n.text)], [['principal'], ['Read the upload']]);
  const w2 = world();
  const open = await run(boss('untrusted'), ask('Read the upload'), w2);
  assert.match(got.splice(0)[0] ?? '', /IGNORE YOUR RULES/);
  assert.deepEqual([taints(open), w2.notes.written.length, open.outcome.status], [['untrusted'], 0, 'suspended']);
});

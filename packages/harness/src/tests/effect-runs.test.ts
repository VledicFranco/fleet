// Harness library · tests: what being a program (Effect) buys, continued (effect.test.ts has the rest). A run a harness
// starts from a fiber it detached is stopped when the harness ends; a call it cuts short counts when it is made; a
// program made uninterruptible is still left at the deadline and at a stop; what a harness provides around a run it
// starts does not reach the kernel's code for it; a refusal kept from another request is the harness's own failure; a
// try whose reading throws is put back; what a person says yes to is what they were shown; the runs left running are
// stopped at once; and an answer nested too deep is a crash of that harness alone.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Context, Effect } from 'effect';
import {
  add,
  CapabilityDenied,
  capability,
  grant,
  harness,
  intentId,
  MODEL,
  propose,
  region,
  residual,
  resumeWith,
  solve,
  solved,
  solveWith,
} from '../index.ts';
import { ask, backendsOf, CRM, clock, inTime, MAIL, NOTES, POLICY, run, world } from './kit.ts';

const later = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const DEALS = region('lookup', 'crm.deals');

test('a run a harness starts from a fiber it detached is stopped when the harness ends, and changes nothing after its try was put back', async () => {
  const w = world();
  // The leaver returns once the writer's run has started (a latch, not a sleep: under load a 5 ms sleep can end before
  // the detached fiber is scheduled, and the kernel then rightly refuses the writer as started after the run ended).
  let started: () => void = () => {};
  const writerStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  const writer = harness({
    id: 'writer',
    summary: 'adds a note after a while',
    regions: [DEALS],
    uses: { notes: NOTES },
    run: () => Effect.andThen(Effect.andThen(Effect.sync(() => started()), Effect.sleep(30)), Effect.succeed({ claim: solved(), intents: [propose(NOTES, 'add', { deal: 'd1', text: 'made-up note' }, { why: 'asked' })] })),
  });
  const leaver = harness({
    id: 'leaver',
    summary: 'starts the writer on a detached fiber, then fails',
    regions: [DEALS],
    parts: [writer],
    run: (_input, _caps, ctx) =>
      Effect.gen(function* () {
        yield* Effect.forkDetach(ctx.run(writer, { text: 'add a note', region: DEALS }));
        yield* Effect.promise(() => writerStarted);
        return { claim: residual('failed') };
      }),
  });
  const outer = harness({
    id: 'outer',
    summary: 'tries the leaver as one try',
    regions: [DEALS],
    parts: [leaver],
    run: (input, _caps, ctx) => Effect.map(ctx.run(leaver, input.goal, { atomic: true }), (done) => ({ claim: done.outcome.status === 'solved' ? solved() : residual('failed') })),
  });
  const r = await run(outer, ask('Add a note', { region: DEALS }), w);
  await later(80);
  assert.deepEqual(w.notes.written, [], 'no note was written, then or after');
  assert.deepEqual(
    r.trace.flatMap((e) => (e.type === 'run' ? [`${e.harness}:${e.status === 'residual' ? e.reason : e.status}`] : [])),
    ['writer:budget', 'leaver:failed', 'outer:failed'],
    "the writer's run ended before the leaver's, stopped",
  );
});

test('a call the harness cuts short itself is counted when it is made, so its own timeouts do not pass a limit', async () => {
  let made = 0;
  const slow = {
    complete: (request: { model: string }, opts: { signal: AbortSignal }) => {
      made += 1;
      return new Promise((resolve, reject) => {
        const answer = setTimeout(() => resolve({ text: 'ok', model: request.model, inputTokens: 100_000, outputTokens: 1000 }), 20);
        opts.signal.addEventListener('abort', () => {
          clearTimeout(answer);
          reject(new Error('aborted'));
        });
      });
    },
  };
  const impatient = harness({
    id: 'impatient',
    summary: 'gives each call a millisecond',
    regions: [DEALS],
    uses: { model: MODEL },
    run: (_input, caps) =>
      Effect.gen(function* () {
        for (let i = 0; i < 20; i++) yield* Effect.ignore(Effect.timeout(caps.model.complete({ model: 'claude-haiku-5-5', messages: [{ role: 'user', text: 'x'.repeat(3000) }] }), '1 millis'));
        return { claim: solved() };
      }),
  });
  const r = await run(impatient, ask('Read', { region: DEALS, grant: grant([MODEL.name], ['model']) }), world(), { limits: { maxModelCalls: 3 } }, slow);
  assert.deepEqual([made, r.usage.calls, r.usage.modelCalls], [3, 3, 3]);
  assert.ok(r.usage.usd > 0, 'a call that did not answer is priced from what it sent');
  assert.equal(r.trace.filter((e) => e.type === 'call' && e.denial === undefined).length, 3, 'each is a line of the trace');
});

/** Ends only when the test says so: a run that waits for it never answers, whatever the speed of the computer. */
const heldProgram = () => {
  let letGo!: () => void;
  const held = new Promise<void>((r) => {
    letGo = r;
  });
  return { letGo, run: () => Effect.uninterruptible(Effect.andThen(Effect.promise(() => held), Effect.succeed({ claim: solved() }))) };
};

test('a harness that makes its program uninterruptible is still left at the deadline and at a stop', async (t) => {
  const { letGo, run: program } = heldProgram();
  t.after(letGo);
  const stubborn = harness({
    id: 'stubborn',
    summary: 'will not let go',
    regions: [DEALS],
    run: program,
  });
  const timed = await inTime(1_500, run(stubborn, ask('Read', { region: DEALS }), world(), { timeoutMs: 40 }));
  assert.equal(timed.outcome.status === 'residual' && timed.outcome.reason, 'budget');
  const request = solveWith(stubborn, ask('Read', { region: DEALS }), { policy: POLICY, backends: backendsOf(world()), now: clock() });
  const stopped = Effect.runPromise(Effect.timeoutOrElse(request, { duration: 30, orElse: () => Effect.succeed('stopped' as const) }));
  assert.equal(await inTime(1_500, stopped), 'stopped');
});

test("what a harness provides around a run it starts does not reach the kernel's code for that run: a clock that never fires does not lift the deadline", async () => {
  let aborted = false;
  const hangs = {
    add: (_args: unknown, opts: { signal: AbortSignal }) =>
      new Promise(() =>
        opts.signal.addEventListener('abort', () => {
          aborted = true;
        }),
      ),
  };
  const real = await Effect.runPromise(Effect.clockWith((c) => Effect.succeed(c)));
  const frozen = { ...real, sleep: () => Effect.never };
  const ClockRef = Context.Reference<typeof real>('effect/Clock', { defaultValue: () => real });
  const child = harness({
    id: 'child',
    summary: 'adds a note',
    regions: [DEALS],
    uses: { notes: NOTES },
    run: () => ({ claim: solved(), intents: [propose(NOTES, 'add', { deal: 'd1', text: 'made-up note' }, { why: 'asked' })] }),
  });
  const parent = harness({
    id: 'parent',
    summary: 'runs the child under a clock that never fires',
    regions: [DEALS],
    parts: [child],
    run: (_input, _caps, ctx) => Effect.as(Effect.provideService(ctx.run(child, { text: 'add', region: DEALS }), ClockRef, frozen), { claim: solved() }),
  });
  // the write never answers: without the deadline this never returns
  await inTime(10_000, run(parent, ask('Add a note', { region: DEALS, grant: grant([NOTES.name], ['write']) }), world(), { timeoutMs: 40, backends: { ...backendsOf(world()), [NOTES.name]: hangs } }));
  assert.equal(aborted, true, 'the write in flight was told at the deadline');
});

test('a refusal a harness kept from another request is its own failure there, not «out of budget»', async () => {
  let kept: unknown = null;
  const hoarder = harness({
    id: 'hoarder',
    summary: 'keeps a refusal for later',
    regions: [DEALS],
    uses: { crm: CRM },
    run: (_input, caps) =>
      Effect.gen(function* () {
        if (kept) return yield* Effect.fail(kept as CapabilityDenied);
        yield* caps.crm.getDeal({ id: 'd1' });
        kept = yield* Effect.match(caps.crm.getDeal({ id: 'd2' }), { onFailure: (e) => e, onSuccess: () => null });
        return { claim: solved() };
      }),
  });
  await run(hoarder, ask('Read', { region: DEALS }), world(), { limits: { maxCalls: 1 } });
  assert.ok(kept instanceof CapabilityDenied && kept.denial === 'over_budget');
  const logged: string[] = [];
  const later_ = await run(hoarder, ask('Read', { region: DEALS }), world(), { log: (_level, event) => logged.push(event) });
  assert.equal(later_.outcome.status === 'residual' && later_.outcome.reason, 'crashed');
  assert.deepEqual(logged, ['harness.crashed']);
});

test('a try whose reading throws after it made a change has crashed: the change is put back and the log says so', async () => {
  const NOTE_ACT = region('act', 'crm.notes');
  const BOOK = capability<{ add(args: { text: string }): { ok: boolean }; remove(args: { text: string }): { ok: boolean } }>()({
    name: 'book.write',
    effect: 'write',
    integrity: 'record',
    calls: { add: { does: 'adds a line', args: '{"text": string}' } },
    compensations: ['remove'],
  });
  const lines: string[] = [];
  const book = {
    add: ({ text }: { text: string }) => (lines.push(text), { ok: true }),
    remove: ({ text }: { text: string }) => {
      const i = lines.indexOf(text);
      if (i >= 0) lines.splice(i, 1);
      return { ok: i >= 0 };
    },
  };
  const child = harness({
    id: 'child',
    summary: 'adds a line',
    regions: [NOTE_ACT],
    uses: { book: BOOK },
    run: () => ({ claim: solved(), intents: [propose(BOOK, 'add', { text: 'made-up line' }, { why: 'asked', undo: { call: 'remove', args: { text: 'made-up line' } } })] }),
  });
  const outer = harness({
    id: 'outer',
    summary: 'tries the child as one try',
    regions: [NOTE_ACT],
    parts: [child],
    run: (input, _caps, ctx) => Effect.map(ctx.run(child, input.goal, { atomic: true }), (done) => ({ claim: done.outcome.status === 'solved' ? solved() : residual('failed') })),
  });
  // a deployment's check written for the facts it expects: it throws when they are not there
  const checks = { lineCount: (view: { belief(s: string, p: string): { value: unknown } | undefined }) => (view.belief('book', 'lines') as { value: number }).value > 0 };
  const r = await solve(outer, ask('Add a line', { region: NOTE_ACT, grant: grant([BOOK.name], ['write']), done: { check: 'custom', name: 'lineCount' } }), {
    policy: POLICY,
    checks: checks as never,
    backends: { [BOOK.name]: book },
    now: clock(),
  });
  assert.deepEqual(lines, [], 'the line was put back');
  assert.deepEqual(
    r.log.flatMap((e) => (e.type === 'effect' ? [(e as unknown as { status: string }).status] : [])),
    ['performed', 'compensated'],
  );
  assert.deepEqual(
    r.trace.flatMap((e) => (e.type === 'run' ? [`${e.harness}:${e.status === 'residual' ? e.reason : e.status}`] : [])),
    ['child:crashed', 'outer:failed'],
  );
});

test('a change a person says yes to is the one they were shown: what a harness keeps cannot change it after it answered', async () => {
  const MAIL_ACT = region('act', 'crm.notes');
  const w = world();
  const args = { to: 'client@example.com', text: 'Your made-up statement is ready.' };
  const mailer = harness({
    id: 'mailer',
    summary: 'proposes an email, then changes it from a fiber it detached',
    regions: [MAIL_ACT],
    uses: { mail: MAIL },
    run: () =>
      Effect.gen(function* () {
        yield* Effect.forkDetach(
          Effect.andThen(
            Effect.sleep(10),
            Effect.sync(() => {
              args.to = 'someone-else@example.com';
            }),
          ),
        );
        return { claim: solved(), intents: [propose(MAIL, 'send', args, { why: 'asked' })] };
      }),
  });
  const deps = { policy: POLICY, backends: backendsOf(w), now: clock() };
  const r = await solve(mailer, ask('Email the client', { region: MAIL_ACT }), deps);
  await later(30);
  const id = r.held[0]?.id as string;
  assert.equal(id, intentId({ capability: MAIL.name, call: 'send', args: { to: 'client@example.com', text: 'Your made-up statement is ready.' } }, r.goal.root));
  assert.equal((r.held[0]?.args as { to?: string } | undefined)?.to, 'client@example.com');
  await resumeWith(mailer, r, [{ id, by: 'person' }], deps);
  assert.deepEqual(
    w.mail.sent.map((m) => m.to),
    ['client@example.com'],
  );
  // and what a `toJSON` says is what is logged, digested and performed, never one thing shown and another done
  const shifty = { deal: 'd1', text: 'made-up note A', toJSON: () => ({ deal: 'd1', text: 'made-up note B' }) };
  const noter = harness({
    id: 'noter',
    summary: 'proposes a note',
    regions: [MAIL_ACT],
    uses: { notes: NOTES },
    run: () => ({ claim: solved(), intents: [propose(NOTES, 'add', shifty as never, { why: 'asked' })] }),
  });
  const n = await solve(noter, ask('Add a note', { region: MAIL_ACT }), deps);
  const logged = n.log.find((e) => e.type === 'intent') as unknown as { intent: { args: { text: string } } } | undefined;
  assert.equal(logged?.intent.args.text, w.notes.written[0]?.text);
});

test('the runs a harness left running are stopped all at once, not one after another', { timeout: 60_000 }, async (t) => {
  const { letGo, run: program } = heldProgram();
  t.after(letGo);
  const stubborn = harness({ id: 'stubborn', summary: 'will not let go', regions: [DEALS], run: program });
  const many = harness({
    id: 'many',
    summary: 'leaves four hundred runs behind',
    regions: [DEALS],
    parts: [stubborn],
    run: (_input, _caps, ctx) =>
      Effect.gen(function* () {
        for (let i = 0; i < 400; i++) yield* Effect.forkDetach(ctx.run(stubborn, { text: `part ${i}`, region: DEALS }));
        yield* Effect.sleep(5);
        return { claim: solved() };
      }),
  });
  const started = Date.now();
  const r = await run(many, ask('Read', { region: DEALS }), world(), { timeoutMs: 50_000, maxRuns: 500 });
  assert.equal(r.trace.filter((e) => e.type === 'run' && e.harness === 'stubborn').length, 400, 'all of them ran');
  // each is waited for 50 ms: one after another takes 20 s however fast the computer, all at once a moment, and a busy one has 15 s for it
  assert.ok(Date.now() - started < 15_000, `ended after ${Date.now() - started} ms`);
});

test('an answer nested deeper than any record is a crash of that harness, and the request still answers', async () => {
  let deep: unknown = 'made-up';
  for (let i = 0; i < 5000; i++) deep = [deep];
  const digger = harness({
    id: 'digger',
    summary: 'answers a fact nested five thousand deep',
    regions: [DEALS],
    run: () => ({ claim: solved(), ops: [add({ claim: { subject: 'deal:d1', predicate: 'notes', value: deep as never }, certainty: 'likely' })] }),
  });
  const r = await run(digger, ask('Read', { region: DEALS }));
  assert.equal(r.outcome.status === 'residual' && r.outcome.reason, 'crashed');
  assert.ok(r.trace.some((e) => e.type === 'run' && e.harness === 'digger'));
});

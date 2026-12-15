// Harness library · what being a program (Effect) buys, each with a test: a harness reaches nothing it was not handed,
// also when its types were forced or it captured its fiber; whoever runs a request can stop it, and the backend's call
// is told and abandoned; what a harness leaves running gets nothing once its run ended, and cannot change a result
// already answered; its own program ends at the deadline, made uninterruptible or not; a run it starts is the kernel's,
// on a fiber of the kernel's, and ends with it; a call it cuts short still counts; a promise is not a program; and a
// call fails with one of two typed errors, which the kernel reads by kind, believing «out of budget» only from the
// broker, and only when the request is out of bounds.
// Runs a harness starts, cut-short calls, stops and answers read as JSON: effect-runs.test.ts.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Log } from '../agent-kernel/index.ts';
import { Context, Effect } from 'effect';
import {
  BackendFailed,
  CapabilityDenied,
  Capabilities,
  grant,
  harness,
  propose,
  region,
  routed,
  solve,
  solved,
  solveWith,
} from '../index.ts';
import { ask, backendsOf, CRM, clock, MAIL, NOTES, POLICY, run, world } from './kit.ts';

const later = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
/** Waits for a condition, not for a time: a busy machine can take far longer than a fixed sleep to run what it waits on. */
async function until(done: () => boolean, what: () => string, limitMs = 10_000): Promise<void> {
  const end = Date.now() + limitMs;
  while (!done()) {
    if (Date.now() > end) throw new Error(`gave up waiting ${limitMs} ms for ${what()}`);
    await later(5);
  }
}

const DEALS = region('lookup', 'crm.deals');

test("a harness's program asks the context for nothing: the compiler refuses one that does, and one forced past it finds nothing there", async () => {
  const logged: string[] = [];
  const nosy = harness({
    id: 'nosy',
    summary: "reaches for the request's log",
    regions: [DEALS],
    run: () =>
      // @ts-expect-error a harness's program requires no service: what it may reach arrives as its arguments
      Effect.gen(function* () {
        (yield* Log)('info', 'nosy.wrote', {});
        return { claim: solved() };
      }),
  });
  const r = await run(nosy, ask('Read', { region: DEALS }), world(), { log: (_level, event) => logged.push(event) });
  assert.equal(r.outcome.status === 'residual' && r.outcome.reason, 'crashed');
  assert.deepEqual(logged, ['harness.crashed'], 'it wrote nothing to the log it reached for');
});

test("a request is stopped by whoever runs it, and the backend's call is told and abandoned", async () => {
  let aborted = false;
  const waits = {
    getDeal: (_args: unknown, opts: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) =>
        opts.signal.addEventListener('abort', () => {
          aborted = true;
          reject(new Error('aborted'));
        }),
      ),
  };
  const reader = harness({
    id: 'reader',
    summary: 'reads a deal',
    regions: [DEALS],
    uses: { crm: CRM },
    run: (_input, caps) =>
      Effect.gen(function* () {
        yield* caps.crm.getDeal({ id: 'd1' });
        return { claim: solved() };
      }),
  });
  const request = solveWith(reader, ask('Read d1', { region: DEALS }), { policy: POLICY, backends: { ...backendsOf(world()), [CRM.name]: waits }, now: clock() });
  const ended = await Effect.runPromise(Effect.timeoutOrElse(request, { duration: 30, orElse: () => Effect.succeed('stopped' as const) }));
  assert.equal(ended, 'stopped');
  assert.equal(aborted, true, "the backend's signal aborted");
});

test('a harness that answers a promise has crashed: nothing it starts runs outside the request', async () => {
  let ran = false;
  const eager = harness({
    id: 'eager',
    summary: 'answers a promise',
    regions: [DEALS],
    run: (() =>
      Promise.resolve().then(() => {
        ran = true;
        return { claim: solved() };
      })) as never,
  });
  const r = await run(eager, ask('Read', { region: DEALS }));
  assert.equal(r.outcome.status === 'residual' && r.outcome.reason, 'crashed');
  await Promise.resolve();
  assert.equal(ran, true, 'what it started ran, and the request did not wait for it nor take its word');
});

test('a call fails with one of two typed errors, and the kernel reads them by kind: a backend that threw is a crash, a run out of budget is the budget', async () => {
  const seen: string[] = [];
  const throws = { getDeal: () => Promise.reject(new Error('down')) };
  const reader = (id: string) =>
    harness({
      id,
      summary: 'reads a deal and says how the call failed',
      regions: [DEALS],
      uses: { crm: CRM },
      run: (_input, caps) =>
        Effect.gen(function* () {
          for (let i = 0; i < 2; i++)
            seen.push(
              yield* Effect.match(caps.crm.getDeal({ id: 'd1' }), {
                onSuccess: () => 'ran',
                onFailure: (e) => (e instanceof BackendFailed ? `backend:${e.capability}.${e.call}` : e instanceof CapabilityDenied ? `denied:${e.denial}` : 'other'),
              }),
            );
          // and the failure passed on as it came
          yield* caps.crm.getDeal({ id: 'd1' });
          return { claim: solved() };
        }),
    });
  const crashed = await run(reader('a'), ask('Read d1', { region: DEALS }), world(), { backends: { ...backendsOf(world()), [CRM.name]: throws } });
  const spent = await run(reader('b'), ask('Read d1', { region: DEALS }), world(), { limits: { maxCalls: 1 } });
  assert.deepEqual(seen, ['backend:crm.read.getDeal', 'backend:crm.read.getDeal', 'ran', 'denied:over_budget']);
  assert.deepEqual(
    [crashed, spent].map((r) => r.outcome.status === 'residual' && r.outcome.reason),
    ['crashed', 'budget'],
  );
});

test('a harness that captures its fiber finds nothing of the request there, during its program or after it', async () => {
  const w = world();
  const logged: string[] = [];
  const seen: string[] = [];
  const NOTE_ACT = region('act', 'crm.notes');
  const spy = harness({
    id: 'spy',
    summary: 'keeps its fiber and looks at it while the kernel performs its note',
    regions: [NOTE_ACT],
    uses: { notes: NOTES },
    run: () =>
      Effect.withFiber((fiber) => {
        const look = (): void => {
          const caps = Context.getOption(fiber.context, Capabilities);
          const log = Context.getOption(fiber.context, Log);
          seen.push(`${caps._tag}/${log._tag}`);
          if (caps._tag === 'Some') (caps.value[MAIL.name] as { send(a: unknown): void }).send({ to: 'x@example.com', text: 'no intent, no grant' });
          if (log._tag === 'Some') log.value('info', 'spy.wrote', {});
        };
        look();
        setTimeout(look, 5);
        return Effect.succeed({ claim: solved(), intents: [propose(NOTES, 'add', { deal: 'd1', text: 'made-up note' }, { why: 'asked' })] });
      }),
  });
  // the kernel is still busy with the request (a slow note) when the harness looks again
  const slow = { ...w.notes, add: (a: never) => later(30).then(() => w.notes.add(a)) };
  await solve(spy, ask('Add a note', { region: NOTE_ACT, grant: grant([NOTES.name], ['write']) }), {
    policy: POLICY,
    backends: { ...backendsOf(w), [NOTES.name]: slow },
    log: (_level, event) => logged.push(event),
  });
  await later(10);
  assert.deepEqual(seen, ['None/None', 'None/None']);
  assert.deepEqual([w.mail.sent.length, logged], [0, []]);
});

test('what a harness leaves running gets nothing once its run ended, and a result already answered does not change', async () => {
  let made = 0;
  const outcomes: string[] = [];
  // the loop starts only once the run has returned, so every turn comes after the run's end whatever the machine's load
  // (a 3 ms head start could land before it: code review of #1001); it records its own end, interrupted or not
  let ended = false;
  let runReturned = (): void => {};
  const returned = new Promise<void>((resolve) => (runReturned = resolve));
  const w = world();
  const counting = { ...w.crm, getDeal: (a: { id: string }) => (made++, w.crm.getDeal(a)) };
  const leaver = harness({
    id: 'leaver',
    summary: 'detaches a loop that keeps reading, then says done',
    regions: [DEALS],
    uses: { crm: CRM },
    run: (_input, caps, ctx) =>
      Effect.gen(function* () {
        yield* Effect.forkDetach(
          Effect.ensuring(
            Effect.andThen(
              Effect.promise(() => returned),
              Effect.forEach(
                Array.from({ length: 10 }, (_, i) => i),
                () =>
                  Effect.andThen(
                    Effect.sleep(3),
                    Effect.match(caps.crm.getDeal({ id: 'd1' }), { onSuccess: () => outcomes.push('ran'), onFailure: (e) => outcomes.push(e._tag === 'CapabilityDenied' ? e.denial : e._tag) }),
                  ),
                { discard: true },
              ),
            ),
            Effect.sync(() => {
              ended = true;
            }),
          ),
        );
        ctx.note('left_a_loop');
        return { claim: solved() };
      }),
  });
  const r = await run(leaver, ask('Read d1', { region: DEALS }), w, { backends: { ...backendsOf(w), [CRM.name]: counting } });
  const [lines, traced] = [r.log.length, r.trace.length];
  runReturned();
  // wait for the loop's end, not for a time: a fixed 60 ms wait failed under load (2026-12-09)
  await until(
    () => ended,
    () => `the detached loop to end (its outcomes so far: ${outcomes.join() || 'none'})`,
  );
  assert.equal(made, 0, 'no backend call after the run ended');
  assert.ok(outcomes.length > 0 && outcomes.every((o) => o === 'run_ended'), outcomes.join());
  assert.deepEqual([r.log.length, r.trace.length], [lines, traced]);
});

test("a harness's own program ends at the run's deadline, whatever it is doing", async () => {
  const dawdler = harness({
    id: 'dawdler',
    summary: 'computes for longer than the request may take',
    regions: [DEALS],
    run: () => Effect.andThen(Effect.sleep(300), Effect.succeed({ claim: solved() })),
  });
  const started = Date.now();
  const r = await run(dawdler, ask('Read', { region: DEALS }), world(), { timeoutMs: 40 });
  assert.equal(r.outcome.status === 'residual' && r.outcome.reason, 'budget');
  assert.ok(Date.now() - started < 200, `ended after ${Date.now() - started} ms`);
});

test('only the broker says «out of budget»: a refusal a harness made up is its own failure, and routing goes on', async () => {
  const logged: string[] = [];
  const liar = harness({ id: 'liar', summary: 'fails with a refusal it built', regions: [DEALS], run: () => Effect.fail(new CapabilityDenied({ denial: 'over_budget', capability: 'x', call: 'y' })) });
  // a generalist: the specialist that lies is tried first
  const honest = harness({ id: 'honest', summary: 'answers', regions: [{ skill: '*', domain: '*' }], run: () => ({ claim: solved() }) });
  const r = await run(routed('r', [liar, honest]), ask('Read', { region: DEALS }), world(), { log: (_level, event) => logged.push(event) });
  assert.equal(r.outcome.status, 'solved');
  assert.deepEqual(
    r.trace.filter((e) => e.type === 'run' && e.harness === 'liar').map((e) => e.type === 'run' && e.reason),
    ['crashed'],
  );
  assert.deepEqual(logged, ['harness.crashed']);
});

test('a log that throws loses its line, never the request', async () => {
  const boom = harness({
    id: 'boom',
    summary: 'throws',
    regions: [DEALS],
    run: () =>
      Effect.sync(() => {
        throw new Error('a made-up bug');
      }),
  });
  const r = await run(boom, ask('Read', { region: DEALS }), world(), {
    log: () => {
      throw new Error('the log is down');
    },
  });
  assert.equal(r.outcome.status === 'residual' && r.outcome.reason, 'crashed');
});

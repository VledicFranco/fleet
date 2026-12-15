// Agent kernel · its parts, each run alone with fakes: the model plane (retries inside the budget, one move to a second
// model), a family over the ports it names, the guards' table, a reply's stages and the door to promise code.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Context, Effect, Layer } from 'effect';
import {
  backendOf,
  Budget,
  Clock,
  type FallbackDecision,
  failed,
  family,
  familyFor,
  firstVerdict,
  guard,
  Halted,
  kernelLayer,
  Log,
  type ModelCall,
  ModelDown,
  type ModelFailure,
  modelBackend,
  modelPlane,
  ran,
  refused,
  reportStep,
  type RetryDecision,
  runPromise,
  runStages,
  stage,
  Steps,
  type ToolStep,
} from '../index.ts';

type Req = { model: string; text: string };
const Backend = modelBackend<Req, 'overloaded'>('test/Backend');
const http = (status: number): ModelFailure => ({ ok: false, error: 'http', status });

/** A scripted backend and a plane over it: each call takes the next answer; the clock moves only when the plane sleeps. */
function world(script: ModelCall[], opts: { deadline?: number; retries?: number; second?: string | null; halted?: boolean; bare?: boolean } = {}) {
  const calls: { model: string; timeoutMs: number; round: number; attempt: number; fallback?: string }[] = [];
  const heard: string[] = [];
  let t = 0;
  const backend = backendOf<Req, 'overloaded'>((req, timeoutMs, at) => {
    calls.push({ model: req.model, timeoutMs, ...at });
    const res: ModelCall = script.shift() ?? { ok: false, error: 'network' };
    // `bare`: a port written with no promise (a test double, a cache), which `await` took before the kernel
    return opts.bare ? (res as unknown as Promise<ModelCall>) : Promise.resolve(res);
  });
  const plane = modelPlane<Req, 'overloaded'>({
    backend: Backend,
    model: 'first',
    minCallMs: 5_000,
    retry: (failure, attempt, remainingMs): RetryDecision =>
      failure.status !== 529
        ? { retry: false, reason: 'not_retryable' }
        : attempt > (opts.retries ?? 2)
          ? { retry: false, reason: 'retries_spent' }
          : { retry: true, waitMs: 1_000, timeoutMs: remainingMs - 1_000 },
    fallback: (failure, c): FallbackDecision<'overloaded'> =>
      failure.status !== 529 || !opts.second || c.halted ? { fallback: false, why: 'off' } : { fallback: true, to: opts.second, reason: 'overloaded', timeoutMs: c.remainingMs },
    onFailure: (e) => heard.push(`failed:${e.attempt}:${e.decision.retry ? 'retry' : e.decision.reason}${e.second ? `:${e.second}` : ''}`),
    onRetry: () => heard.push('retry'),
    onMoving: (e) => heard.push(`moving:${e.from}>${e.to}`),
    onMoved: (e) => heard.push(`moved:${e.to}`),
  });
  const layer = Layer.mergeAll(
    Layer.succeed(Backend, backend),
    kernelLayer({
      log: () => {},
      deadline: opts.deadline ?? 60_000,
      now: () => t,
      sleep: (ms) => ((t += ms), opts.bare ? (undefined as unknown as Promise<void>) : Promise.resolve()),
      random: () => 0.5,
      ...(opts.halted ? { halted: () => true } : {}),
    }),
  );
  const call = (round = 1, timeoutMs = 45_000) => runPromise(Effect.provide(Effect.result(plane.call({ model: plane.model(), text: 'hola' }, round, timeoutMs)), layer));
  return { plane, calls, heard, call, now: () => t };
}

test('the model plane answers a first try with one call, on the plan’s model', async () => {
  const w = world([{ ok: true, answer: 'a' }]);
  const res = await w.call();
  assert.equal(res._tag, 'Success');
  assert.deepEqual(w.calls, [{ model: 'first', timeoutMs: 45_000, round: 1, attempt: 1 }]);
  assert.equal(w.plane.model(), 'first');
  assert.equal(w.plane.moved(), undefined);
});

test('a backend and a sleep that answer with no promise are taken as `await` takes them: the retry still waits and answers', async () => {
  const w = world([http(529), { ok: true, answer: 'a' }], { bare: true });
  const res = await w.call();
  assert.equal(res._tag, 'Success');
  assert.equal(w.calls.length, 2);
  assert.equal(w.now(), 1_000, 'the wait before the retry was slept');
});

test('a retryable failure is called again after the wait, with what is left of the budget, until the policy says stop', async () => {
  const w = world([http(529), http(529), { ok: true, answer: 'a' }]);
  const res = await w.call();
  assert.equal(res._tag, 'Success');
  assert.deepEqual(
    w.calls.map((c) => [c.attempt, c.timeoutMs]),
    [
      [1, 45_000],
      [2, 59_000],
      [3, 58_000],
    ],
    'each retry gets what the policy gave, never more than what is left after its wait',
  );
  assert.deepEqual(w.heard, ['failed:1:retry', 'retry', 'failed:2:retry', 'retry']);
  assert.equal(w.now(), 2_000, 'the plane waited through its clock, twice');
});

test('a failure the policy does not retry fails the call as it came, and the retries end where the policy ends them', async () => {
  const once = world([http(400)]);
  const res = await once.call();
  assert.ok(res._tag === 'Failure' && res.failure instanceof ModelDown);
  assert.deepEqual(res.failure.failure, http(400));
  assert.equal(once.calls.length, 1);
  const spent = world([http(529), http(529), http(529)]);
  const out = await spent.call();
  assert.equal(out._tag, 'Failure');
  assert.equal(spent.calls.length, 3, 'two retries, then the third failure is the answer');
  assert.deepEqual(spent.heard.at(-1), 'failed:3:retries_spent');
});

test('a wait that overruns the budget ends the retries without another call', async () => {
  // 5.5 s left: the policy grants a retry with 4.5 s, under the least a call may start with
  const w = world([http(529), { ok: true, answer: 'late' }], { deadline: 5_500 });
  const res = await w.call(1, 5_500);
  assert.equal(res._tag, 'Failure');
  assert.equal(w.calls.length, 1);
  assert.ok(!w.heard.includes('retry'));
});

test('out of capacity past its retries, the request goes once to the second model, which then answers the rest of the turn', async () => {
  const w = world([http(529), { ok: true, answer: 'b' }, { ok: true, answer: 'c' }], { retries: 0, second: 'second' });
  const res = await w.call();
  assert.ok(res._tag === 'Success' && res.success === 'b');
  assert.deepEqual(w.calls[1], { model: 'second', timeoutMs: 60_000, round: 1, attempt: 1, fallback: 'overloaded' });
  assert.deepEqual(w.heard, ['failed:1:retries_spent', 'moving:first>second', 'moved:second']);
  assert.equal(w.plane.model(), 'second');
  assert.equal(w.plane.moved(), 'overloaded');
  await w.call(2);
  assert.deepEqual(w.calls[2], { model: 'second', timeoutMs: 45_000, round: 2, attempt: 1, fallback: 'overloaded' }, 'later calls say why they go to the second model');
});

test('a second model that fails too leaves the first model’s failure as the answer, and the turn where it was', async () => {
  const w = world([http(529), http(500)], { retries: 0, second: 'second' });
  const res = await w.call();
  assert.ok(res._tag === 'Failure');
  assert.deepEqual(res.failure.failure, http(529));
  assert.equal(w.plane.model(), 'first');
  assert.deepEqual(w.heard.at(-1), 'failed:1:second_model:second');
});

test('a turn already on its second model never moves again, and a stopped turn never moves', async () => {
  const w = world([http(529), { ok: true, answer: 'b' }, http(529)], { retries: 0, second: 'second' });
  await w.call();
  const again = await w.call(2);
  assert.equal(again._tag, 'Failure');
  assert.equal(w.calls.length, 3, 'no fourth call: the second model has no second');
  const stopped = world([http(529), { ok: true, answer: 'never' }], { retries: 0, second: 'second', halted: true });
  assert.equal((await stopped.call())._tag, 'Failure');
  assert.equal(stopped.calls.length, 1);
});

const Mail = Context.Service<{ port: 'mail' }, { read(): string }>('test/Mail');
const Drive = Context.Service<{ port: 'drive' }, { list(): string[] }>('test/Drive');
type State = { seen: string[] };
const isMail = (name: string): name is 'leer' | 'buscar' => name === 'leer' || name === 'buscar';
const mail = family({
  key: 'mail',
  owns: isMail,
  needs: { log: Log },
  uses: { mail: Mail, drive: Drive },
  run(call, s: State, { log, mail, drive }) {
    if (!mail) return refused('no_conectado');
    s.seen.push(call.name);
    log('info', 'tool', { tool: call.name, drive: drive !== undefined });
    return ran(mail.read());
  },
});

test('a family gets the ports it names: the ones it needs from the context, the ones a channel lacks as undefined', async () => {
  const lines: unknown[] = [];
  const base = kernelLayer({ log: (_level, event, fields) => lines.push([event, fields]), deadline: 0 });
  const s: State = { seen: [] };
  const call = { id: 't1', name: 'leer', input: {} };
  assert.deepEqual(await runPromise(Effect.provide(mail.run(call, s), base)), refused('no_conectado'));
  const withMail = Layer.mergeAll(base, Layer.succeed(Mail, { read: () => 'un correo' }));
  assert.deepEqual(await runPromise(Effect.provide(mail.run(call, s), withMail)), ran('un correo'));
  assert.deepEqual(s.seen, ['leer']);
  assert.deepEqual(lines, [['tool', { tool: 'leer', drive: false }]]);
  assert.deepEqual(mail.ports, { needs: ['log'], uses: ['mail', 'drive'] }, 'the ports are data: a wiring check reads them');
});

test('the first family that owns a name runs it, and a family that throws is a defect the caller sees as thrown', async () => {
  const rest = family({ key: 'rest', owns: (name: string): name is string => true, run: () => failed('x') });
  assert.equal(familyFor([mail, rest], 'buscar')?.key, 'mail');
  assert.equal(familyFor([mail, rest], 'otra')?.key, 'rest');
  assert.equal(familyFor([mail], 'otra'), undefined);
  const boom = new TypeError('boom');
  const throwing = family({
    key: 'boom',
    owns: (name: string): name is string => true,
    run: () => {
      throw boom;
    },
  });
  await assert.rejects(runPromise(throwing.run({ id: 't', name: 'x', input: null }, {})), (e) => e === boom);
});

test('the guards are asked in order, the first verdict ends the call, and none means the family runs', async () => {
  const asked: string[] = [];
  const g = (key: string, stops: boolean) =>
    guard<{ tool: string }>(key, (c) => {
      asked.push(`${key}:${c.tool}`);
      return stops ? { run: refused(key), counted: false } : null;
    });
  const verdict = await runPromise(firstVerdict([g('a', false), g('b', true), g('c', true)], { tool: 't' }));
  assert.deepEqual(verdict, { run: refused('b'), counted: false, guard: 'b' });
  assert.deepEqual(asked, ['a:t', 'b:t'], 'no guard after the one that answered is asked');
  assert.equal(await runPromise(firstVerdict([g('a', false)], { tool: 't' })), null);
  assert.equal(await runPromise(firstVerdict([], { tool: 't' })), null);
});

test('a reply passes through its stages in the list’s order, each reading the turn’s context', () => {
  const stages = [
    stage<string, { suffix: string }>('trim', (d) => d.trim()),
    stage<string, { suffix: string }>('close', (d, c) => `${d}${c.suffix}`),
    stage<string, { suffix: string }>('upper', (d) => d.toUpperCase()),
  ];
  assert.equal(runStages(stages, '  hola ', { suffix: '.' }), 'HOLA.');
  assert.equal(runStages([], 'hola', { suffix: '.' }), 'hola');
});

test('the kernel’s services have defaults, and a listener that throws never breaks the turn', async () => {
  const read = Effect.gen(function* () {
    const clock = yield* Clock;
    const halted = yield* Halted;
    const steps = yield* Steps;
    const budget = yield* Budget;
    return { real: typeof clock.now() === 'number', halted: halted(), listener: steps !== null, deadline: budget.deadline };
  });
  assert.deepEqual(await runPromise(Effect.provide(read, kernelLayer({ log: () => {}, deadline: 7 }))), { real: true, halted: false, listener: false, deadline: 7 });
  const heard: ToolStep[] = [];
  const step: ToolStep = { n: 1, tool: 't', phase: 'start' };
  await runPromise(Effect.provide(reportStep(step), kernelLayer({ log: () => {}, deadline: 0, onStep: (s) => heard.push(s) })));
  assert.deepEqual(heard, [step]);
  const thrower = kernelLayer({
    log: () => {},
    deadline: 0,
    onStep: () => {
      throw new Error('listener');
    },
  });
  await runPromise(Effect.provide(reportStep(step), thrower));
  await runPromise(reportStep(step));
});

test('kernelLayer sets every key: a run inside another neither hears its listener nor stops on its stop check', async () => {
  const heard: ToolStep[] = [];
  const outer = kernelLayer({ log: () => {}, deadline: 0, halted: () => true, onStep: (s) => heard.push(s) });
  const inner = Effect.gen(function* () {
    yield* reportStep({ n: 1, tool: 't', phase: 'start' });
    return (yield* Halted)();
  });
  // the inner run's own layer gave no listener and no stop check: it has none, whatever the enclosing run has
  const stopped = await runPromise(Effect.provide(Effect.provide(inner, kernelLayer({ log: () => {}, deadline: 0 })), outer));
  assert.equal(stopped, false);
  assert.deepEqual(heard, []);
});

test('runPromise answers a program’s value, and rejects with the very exception a port threw', async () => {
  assert.equal(await runPromise(Effect.succeed(3)), 3);
  const thrown = new RangeError('a port threw');
  await assert.rejects(runPromise(Effect.promise(() => Promise.reject(thrown))), (e) => e === thrown);
  await assert.rejects(
    runPromise(
      Effect.sync(() => {
        throw thrown;
      }),
    ),
    (e) => e === thrown,
  );
});

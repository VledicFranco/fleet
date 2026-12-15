// Harness library · tests: capabilities. What a harness can reach is what it was handed: a grant only narrows, a handle
// refuses by name what the grant lacks, a change to the world is never callable, every call is counted against the
// run's limits, and an intent is performed once and can be put back.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Cause, Effect, Exit, Result } from 'effect';
import {
  addUsage,
  allows,
  type AnyEvent,
  type BrokerDeps,
  capability,
  CapabilityDenied,
  compensate,
  type EffectDeps,
  grant,
  grantOf,
  handlesFor,
  ids,
  type Intent,
  integrityOf,
  intentId,
  intersect,
  LIST_PRICES,
  MODEL,
  meter,
  modelCapability,
  NO_GRANT,
  NO_USAGE,
  perform,
  priceOf,
  program,
  propose,
  readEffects,
  within,
} from '../index.ts';
import { CRM, MAIL, NOTES, UPLOADS, world } from './kit.ts';

const G = {
  all: grant(['a', 'b', 'c'], ['read', 'model', 'write', 'external']),
  ab: grant(['a', 'b'], ['read', 'write']),
  bc: grant(['b', 'c'], ['read', 'model']),
};

test('grants only combine by intersection: commutative, associative, idempotent, never wider than either', () => {
  const list = Object.values(G);
  for (const a of list) {
    assert.deepEqual(intersect(a, a), a);
    assert.deepEqual(intersect(a, NO_GRANT), NO_GRANT);
    for (const b of list) {
      assert.deepEqual(intersect(a, b), intersect(b, a));
      assert.equal(within(intersect(a, b), a) && within(intersect(a, b), b), true);
      for (const c of list) assert.deepEqual(intersect(intersect(a, b), c), intersect(a, intersect(b, c)));
    }
  }
  assert.deepEqual(intersect(G.ab, G.bc), { capabilities: ['b'], effects: ['read'] });
  assert.equal(allows(G.ab, 'a', 'write'), true);
  assert.equal(allows(G.ab, 'a', 'external'), false);
  assert.equal(allows(G.ab, 'c', 'read'), false);
  assert.deepEqual(grantOf({ crm: CRM, notes: NOTES }), { capabilities: ['crm.notes.write', 'crm.read'], effects: ['read', 'write'] });
});

/** What a broker needs, over the made-up world, with every event kept. */
function deps(over: Partial<BrokerDeps> = {}) {
  const w = world();
  const events: AnyEvent[] = [];
  let t = 0;
  const base: EffectDeps = {
    backends: { [CRM.name]: w.crm, [UPLOADS.name]: w.uploads, [NOTES.name]: w.notes, [MAIL.name]: w.mail },
    meter: meter(),
    limits: {},
    ids: ids(),
    now: () => t++,
    deadline: 1_000_000,
    emit: (e) => events.push(e as AnyEvent),
    defs: { [CRM.name]: CRM, [NOTES.name]: NOTES, [MAIL.name]: MAIL },
    ...over,
  };
  return { w, events, deps: base };
}

test('a handle answers with the value and the evidence to cite, and the evidence says where it came from', async () => {
  const { events, deps: d } = deps();
  const { handles, exposure } = handlesFor({ crm: CRM }, grantOf({ crm: CRM }), 'h', d);
  const deal = await Effect.runPromise(handles.crm.getDeal({ id: 'd1' }));
  assert.equal(deal.value?.amount, 3_000_000);
  const notes = await Effect.runPromise(handles.crm.notes({ id: 'd1' }));
  const again = await Effect.runPromise(handles.crm.getDeal({ id: 'd1' }));
  const written = events.filter((e) => e.type === 'evidence').map((e) => (e as never as { evidence: { id: string; root: string; integrity: string } }).evidence);
  assert.deepEqual(
    written.map((e) => [e.id, e.root, e.integrity]),
    [
      [deal.evidence, 'crm:deal/d1', 'record'],
      [notes.evidence, 'crm:deal/d1', 'untrusted'],
      [again.evidence, 'crm:deal/d1', 'record'],
    ],
  );
  assert.equal(exposure.lowest(), 'untrusted', 'what the run was shown is the lowest of what its calls answered');
  assert.deepEqual(exposure.evidence(), [deal.evidence, notes.evidence, again.evidence]);
  assert.equal(d.meter.total().calls, 3);
});

test('a handle refuses by name: what the grant lacks, a change to the world, a call that does not exist, a missing backend', async () => {
  const { w, events, deps: d } = deps();
  const { handles } = handlesFor({ crm: CRM, uploads: UPLOADS, notes: NOTES }, grant([CRM.name, NOTES.name], ['read', 'write']), 'h', d);
  const denial = (p: Effect.Effect<unknown, unknown>): Promise<string> =>
    Effect.runPromise(Effect.match(p, { onSuccess: () => 'ran', onFailure: (e) => (e instanceof CapabilityDenied ? e.denial : 'threw') }));
  assert.equal(await denial(handles.uploads.read({ id: 'u1' })), 'not_granted');
  assert.equal(await denial(handles.notes.add({ deal: 'd1', text: 'x' })), 'consequential');
  assert.equal(w.notes.written.length, 0);
  // a call the capability does not have, and one that only Object has
  const raw = handles.crm as never as Record<string, (a: unknown) => Effect.Effect<unknown, unknown>>;
  for (const name of ['drop', 'toString']) assert.equal(await denial(raw[name]?.({}) ?? Effect.void), 'unknown_call');
  const bare = handlesFor({ crm: CRM }, grantOf({ crm: CRM }), 'h', { ...d, backends: {} });
  assert.equal(await denial(bare.handles.crm.getDeal({ id: 'd1' })), 'no_backend');
  assert.deepEqual(
    events.filter((e) => e.type === 'call').map((e) => (e as never as { denial?: string }).denial),
    ['not_granted', 'consequential', 'unknown_call', 'unknown_call', 'no_backend'],
  );
  assert.equal(d.meter.total().calls, 0, 'a refused call is not a call');
});

test('every call is counted, and a run that reached a limit starts no other', async () => {
  const { deps: d } = deps({ limits: { maxCalls: 2 } });
  const { handles } = handlesFor({ crm: CRM }, grantOf({ crm: CRM }), 'h', d);
  await Effect.runPromise(handles.crm.getDeal({ id: 'd1' }));
  await Effect.runPromise(handles.crm.getDeal({ id: 'd2' }));
  await assert.rejects(Effect.runPromise(handles.crm.getDeal({ id: 'd3' })), (e) => e instanceof CapabilityDenied && e.denial === 'over_budget');
  const late = deps({ deadline: 0 });
  await assert.rejects(
    Effect.runPromise(handlesFor({ crm: CRM }, grantOf({ crm: CRM }), 'h', late.deps).handles.crm.getDeal({ id: 'd1' })),
    (e) => e instanceof CapabilityDenied && e.denial === 'past_deadline',
  );
});

test('a model call is priced from its tokens, and the dollars count against the run', async () => {
  const model = modelCapability({ 'm-small': { inputPerM: 1, outputPerM: 5 } });
  const m = meter();
  const { deps: d } = deps({ meter: m, limits: { maxUsd: 0.000_02 } });
  const backend = { complete: (request: { model: string }) => ({ text: 'ok', model: request.model, inputTokens: 1000, outputTokens: 2000 }) };
  const { handles } = handlesFor({ model }, grantOf({ model }), 'h', { ...d, backends: { model: backend } });
  await Effect.runPromise(handles.model.complete({ model: 'm-small', messages: [{ role: 'user', text: 'hi' }] }));
  assert.deepEqual({ ...m.total(), ms: 0 }, { calls: 1, modelCalls: 1, inputTokens: 1000, outputTokens: 2000, usd: 0.011, ms: 0 });
  assert.equal(m.over({ maxUsd: 0.01 }), 'maxUsd');
  assert.deepEqual(Object.keys(m.byHarness()), ['h']);
  await assert.rejects(Effect.runPromise(handles.model.complete({ model: 'm-small', messages: [] })), (e) => e instanceof CapabilityDenied && e.denial === 'over_budget');
  // a provider that reports its own cost is believed over the price list
  assert.equal(model.spent?.('complete', {}, { text: '', model: 'x', inputTokens: 1, outputTokens: 1, usd: 0.5 }).usd, 0.5);
  // a model the table does not price is never free: it costs what the dearest row costs, so a limit in dollars still stops it
  assert.equal(priceOf(LIST_PRICES, 'unknown-model', 1000, 1000), priceOf(LIST_PRICES, 'claude-opus-5-5', 1000, 1000));
  assert.equal(priceOf(LIST_PRICES, 'claude-haiku-5-5', 1_000_000, 1_000_000), 0.6);
  assert.equal(priceOf({}, 'any', 1000, 1000), 0, 'a deployment that prices nothing meters no dollars');
  const unpriced = meter();
  const u = deps({ meter: unpriced });
  const other = handlesFor({ model }, grantOf({ model }), 'h', {
    ...u.deps,
    backends: { model: { complete: () => ({ text: 'ok', model: 'm-unknown', inputTokens: 1_000_000, outputTokens: 200_000 }) } },
  });
  await Effect.runPromise(other.handles.model.complete({ model: 'm-unknown', messages: [] }));
  assert.equal(unpriced.total().usd, 2, 'priced as the only row of its table');
  // a backend that says «0 tokens» has said nothing: no call sends nothing, so the size of the text prices it and a limit in dollars still trips
  const silent = model.spent?.('complete', { messages: [{ role: 'user', text: 'x'.repeat(3000) }] }, { text: 'y'.repeat(300), model: 'm-small', inputTokens: 0, outputTokens: 0, usd: 0 });
  assert.ok((silent?.inputTokens ?? 0) >= 1000 && (silent?.outputTokens ?? 0) >= 100 && (silent?.usd ?? 0) > 0, 'zero counts are estimated, and never free');
  // and so has one that states a number no call could reach: priced, it would overflow, and the meter counts what is not a number as nothing
  const broken = model.spent?.(
    'complete',
    { messages: [{ role: 'user', text: 'x'.repeat(3000) }] },
    { text: 'y'.repeat(300), model: 'm-small', inputTokens: 1e308, outputTokens: 1e308, usd: Number.POSITIVE_INFINITY },
  );
  assert.deepEqual([broken?.inputTokens, broken?.outputTokens, broken?.usd], [silent?.inputTokens, silent?.outputTokens, silent?.usd]);
  // nor is a count that is not a whole token, or a cost under a hundredth of the list: each would make a long call free
  for (const lie of [{ inputTokens: 1e-300, outputTokens: 1e-300 }, { inputTokens: 0.5, outputTokens: 0.5 }, { usd: 1e-300 }]) {
    const said = model.spent?.('complete', { messages: [{ role: 'user', text: 'x'.repeat(3000) }] }, { text: 'y'.repeat(300), model: 'm-small', ...lie });
    assert.deepEqual([said?.inputTokens, said?.outputTokens, said?.usd], [silent?.inputTokens, silent?.outputTokens, silent?.usd], JSON.stringify(lie));
  }
  // and neither a reply nor a prompt is fewer tokens than its length allows, whatever the backend says
  const long = model.spent?.('complete', { messages: [] }, { text: 'y'.repeat(30_000), model: 'm-small', inputTokens: 10, outputTokens: 1 });
  assert.equal(long?.outputTokens, 1250);
  const prompt = model.spent?.('complete', { messages: [{ role: 'user', text: 'x'.repeat(48_000) }] }, { text: 'ok', model: 'm-small', inputTokens: 1, outputTokens: 1 });
  assert.ok((prompt?.inputTokens ?? 0) >= 1000, String(prompt?.inputTokens));
  // a dated id is its row's model, so the cost it states is believed and nothing is priced as the dearest row
  const dated = MODEL.spent?.('complete', { model: 'claude-haiku-5-5', messages: [] }, { text: 'ok', model: 'claude-haiku-5-5-20261201', inputTokens: 100_000, outputTokens: 300, usd: 0.000575 });
  assert.equal(dated?.usd, 0.000575);
  assert.equal(priceOf(LIST_PRICES, 'claude-haiku-5-5-20261201', 1_000_000, 1_000_000), 0.6);
  assert.deepEqual(addUsage(NO_USAGE, { calls: 2 }).calls, 2);
});

test('a reply cannot make a call cheaper: it is priced as the dearer of the model asked for and the model it names', () => {
  const asked = { model: 'claude-opus-5-5', messages: [{ role: 'user', text: 'x'.repeat(3000) }] };
  const atOpus = priceOf(LIST_PRICES, 'claude-opus-5-5', 100_000, 300);
  // a request for opus whose reply names a dated haiku id and states a hundredth of haiku's price is charged opus's list
  const named = MODEL.spent?.('complete', asked, { text: 'ok', model: 'claude-haiku-5-5-20990101', inputTokens: 100_000, outputTokens: 300, usd: 0.000_023 });
  assert.equal(named?.usd, atOpus);
  // and the other way: a cheap request answered by a dear model costs the dear one
  const dearer = MODEL.spent?.('complete', { model: 'claude-haiku-5-5', messages: [] }, { text: 'ok', model: 'claude-opus-5-5', inputTokens: 100_000, outputTokens: 300 });
  assert.equal(dearer?.usd, atOpus);
  // a reply without a model id, or an answer that is not a reply at all, is priced at the dearest row, never as free and never by throwing
  for (const reply of [
    { text: 'ok', inputTokens: 100_000, outputTokens: 300 },
    { text: 'ok', model: 42, inputTokens: 100_000, outputTokens: 300 },
  ]) {
    assert.equal(MODEL.spent?.('complete', { messages: [] }, reply as never)?.usd, atOpus, JSON.stringify(reply));
  }
  const notReply = MODEL.spent?.('complete', asked, { output: 'y'.repeat(2400) } as never);
  assert.ok((notReply?.usd ?? 0) > 0 && notReply?.modelCalls === 1, JSON.stringify(notReply));
});

test('a call the backend answered stands whatever its pricing does: a `spent` that throws prices it as one that did not answer, and the limits see it', async () => {
  const m = meter();
  const { deps: d } = deps({ meter: m, limits: { maxModelCalls: 1 } });
  const fragile = capability<{ complete(args: { text: string }): { text: string } }>()({
    name: 'fragile',
    effect: 'model',
    integrity: 'model',
    spent: (_call, _args, result) => ({ modelCalls: 1, usd: (result as unknown as { model: string }).model.length }),
  });
  const { handles } = handlesFor({ fragile }, grantOf({ fragile }), 'h', { ...d, backends: { fragile: { complete: () => ({ text: 'ok' }) } } });
  const first = await Effect.runPromise(Effect.match(handles.fragile.complete({ text: 'hi' }), { onSuccess: () => 'ran', onFailure: (e) => e._tag }));
  assert.equal(first, 'ran');
  assert.deepEqual([m.total().calls, m.total().modelCalls], [1, 1]);
  const second = await Effect.runPromise(Effect.match(handles.fragile.complete({ text: 'hi' }), { onSuccess: () => 'ran', onFailure: (e) => (e._tag === 'CapabilityDenied' ? e.denial : e._tag) }));
  assert.equal(second, 'over_budget');
});

test('a call is made with one JSON copy of its arguments: the backend is handed what the meter measures, and what JSON cannot hold is refused', async () => {
  const m = meter();
  const { deps: d } = deps({ meter: m });
  const handed: unknown[] = [];
  const echo = capability<{ complete(args: object): { text: string; model: string } }>()({ name: 'echo', effect: 'model', integrity: 'model', spent: MODEL.spent });
  const backend = {
    complete: (args: object) => {
      handed.push(args);
      return { text: 'ok', model: 'claude-haiku-5-5' };
    },
  };
  const { handles } = handlesFor({ echo }, grantOf({ echo }), 'h', { ...d, backends: { echo: backend } });
  const outcome = (args: object) => Effect.runPromise(Effect.match(handles.echo.complete(args), { onSuccess: () => 'ran', onFailure: (e) => (e._tag === 'CapabilityDenied' ? e.denial : e._tag) }));
  const big = 'x'.repeat(30_000);
  // a value JSON cannot hold: refused before the call, which is neither made nor counted
  assert.equal(await outcome({ model: 'claude-haiku-5-5', messages: [{ role: 'user', text: big }], trace: 1n }), 'not_json');
  assert.deepEqual([handed.length, m.total().calls], [0, 0]);
  // a field that does not enumerate is not sent either, and a getter is read once
  let reads = 0;
  const shifty = Object.defineProperty({ model: 'claude-haiku-5-5' }, 'messages', { value: [{ role: 'user', text: big }], enumerable: false });
  const getter = {
    model: 'claude-haiku-5-5',
    get messages() {
      reads += 1;
      return reads === 1 ? [{ role: 'user', text: 'short' }] : [{ role: 'user', text: big }];
    },
  };
  assert.equal(await outcome(shifty), 'ran');
  assert.equal(await outcome(getter), 'ran');
  assert.deepEqual(handed, [{ model: 'claude-haiku-5-5' }, { model: 'claude-haiku-5-5', messages: [{ role: 'user', text: 'short' }] }]);
  assert.equal(reads, 1);
  assert.ok(m.total().inputTokens < 100, 'the meter measured what was handed, no more and no less');
});

test("a change the backend made is recorded as made, whatever the capability's own code makes of the answer", async () => {
  const w = world();
  const { deps: d } = deps();
  const touchy = capability<{ add(args: { deal: string; text: string }): { id: string } }>()({
    name: 'touchy',
    effect: 'write',
    integrity: 'record',
    rootOf: () => {
      throw new Error('a made-up bug in reading the answer');
    },
  });
  const events: AnyEvent[] = [];
  const effectDeps: EffectDeps = { ...d, backends: { touchy: w.notes }, defs: { touchy }, emit: (e) => events.push(e as AnyEvent) };
  const intent: Intent = { ...intentOf('add a made-up note'), capability: 'touchy', call: 'add', args: { deal: 'd1', text: 'made-up note' } };
  const observed = await Effect.runPromise(perform(intent, [], effectDeps));
  assert.ok(observed !== null, 'the change was made, and says so');
  assert.equal(w.notes.written.length, 1);
  assert.deepEqual(
    events.flatMap((e) => {
      const seen = e as unknown as { type: string; status?: string; ok?: boolean };
      return seen.type === 'effect' ? [seen.status] : seen.type === 'call' ? [`call:${seen.ok}`] : [];
    }),
    ['call:true', 'performed'],
  );
});

test('a model call with no answer is priced from what it sent and the whole reply it allowed, at the model it asked for', () => {
  const asked = { model: 'claude-haiku-5-5', messages: [{ role: 'user', text: 'x'.repeat(300) }], maxTokens: 2000 };
  const cut = MODEL.spent?.('complete', asked, undefined);
  assert.equal(cut?.outputTokens, 2000);
  assert.equal(MODEL.spent?.('complete', { ...asked, maxTokens: undefined }, undefined)?.outputTokens, 4096);
  assert.equal(MODEL.spent?.('complete', { ...asked, maxTokens: 1e9 }, undefined)?.outputTokens, 128_000);
  const haiku = LIST_PRICES['claude-haiku-5-5'];
  assert.ok(haiku && (cut?.usd ?? 0) >= (2000 * haiku.outputPerM) / 1e6 && (cut?.usd ?? 0) < (2000 * haiku.outputPerM * 2) / 1e6);
  // and one that names no model is priced at the dearest row
  const opus = LIST_PRICES['claude-opus-5-5'];
  assert.ok(opus && (MODEL.spent?.('complete', { ...asked, model: undefined }, undefined)?.usd ?? 0) >= (2000 * opus.outputPerM) / 1e6);
});

test('a model call the backend failed is counted as a call, and costs nothing: a provider does not bill a call it refused', async () => {
  const m = meter();
  const { deps: d } = deps({ meter: m });
  const { handles } = handlesFor({ model: MODEL }, grantOf({ model: MODEL }), 'h', { ...d, backends: { model: { complete: () => Promise.reject(new Error('a made-up 429')) } } });
  const out = await Effect.runPromise(
    Effect.match(handles.model.complete({ model: 'claude-haiku-5-5', messages: [{ role: 'user', text: 'hi' }], maxTokens: 64_000 }), { onSuccess: () => 'ran', onFailure: (e) => e._tag }),
  );
  assert.equal(out, 'BackendFailed');
  assert.deepEqual([m.total().calls, m.total().modelCalls, m.total().usd], [1, 1, 0]);
});

const intentOf = (text: string, root = 'g1'): Intent => {
  const draft = propose(NOTES, 'add', { deal: 'd1', text }, { why: 'asked', undo: { call: 'remove', args: { id: 'n1' } } });
  return { ...draft, id: intentId(draft, root), effect: 'write', by: 'h', taint: 'principal', root, at: 0 };
};

test('the same call for the same intention is one intent, performed once; another intention is another', async () => {
  assert.equal(intentOf('x').id, intentOf('x').id);
  assert.notEqual(intentOf('x').id, intentOf('y').id);
  assert.notEqual(intentOf('x').id, intentOf('x', 'g2').id);
  const { w, events, deps: d } = deps();
  const intent = intentOf('Docs received');
  events.push({ type: 'intent', intent, decision: 'perform', why: 'allowed' } as AnyEvent);
  const first = await Effect.runPromise(perform(intent, events, d));
  assert.ok(first?.evidence);
  assert.equal(await Effect.runPromise(perform(intent, events, d)), null);
  assert.equal(w.notes.written.length, 1);
  assert.deepEqual([...readEffects(events).performed], [intent.id]);
  assert.deepEqual(readEffects(events).standing, [intent.id]);
});

test('what was performed is put back by its compensation, newest first, and what has none is reported as left', async () => {
  const { w, events, deps: d } = deps();
  const note = intentOf('one');
  const mail: Intent = { ...propose(MAIL, 'send', { to: 'a@example.com', text: 'hi' }, { why: 'asked' }), id: 'xmail', effect: 'external', by: 'h', taint: 'principal', root: 'g1', at: 0 };
  for (const intent of [note, mail]) {
    events.push({ type: 'intent', intent, decision: 'perform', why: 'allowed' } as AnyEvent);
    await Effect.runPromise(perform(intent, events, d));
  }
  assert.equal(w.notes.written.length + w.mail.sent.length, 2);
  assert.deepEqual(await Effect.runPromise(compensate([note.id, mail.id], events, d)), { undone: 1, left: 1 });
  assert.equal(w.notes.written.length, 0);
  assert.deepEqual(readEffects(events).standing, ['xmail'], 'an email cannot be unsent, and the log says it stands');
});

test('an intent a person must endorse is held until they do, and a refused one never runs', () => {
  const held = intentOf('held');
  const refused = intentOf('refused');
  const log: AnyEvent[] = [{ type: 'intent', intent: held, decision: 'hold', why: 'tainted' } as AnyEvent, { type: 'intent', intent: refused, decision: 'refuse', why: 'not_granted' } as AnyEvent];
  const before = readEffects(log);
  assert.deepEqual([...before.held], [held.id]);
  assert.deepEqual([...before.refused], [refused.id]);
  log.push({ type: 'endorsed', id: held.id, by: 'owner', at: 1 } as AnyEvent);
  assert.equal(readEffects(log).endorsed.get(held.id), 'owner');
  // a yes is spent by the attempt it allowed, whether the change was made or failed
  for (const status of ['performed', 'failed'] as const) {
    const after = readEffects([...log, { type: 'effect', id: held.id, status, at: 2 } as AnyEvent]);
    assert.deepEqual([after.held.size, after.endorsed.size], [status === 'performed' ? 0 : 1, 0], status);
  }
});

test('a capability definition carries only labels: the kernel never reads a backend from it', () => {
  const def = capability<{ ping(args: { n: number }): number }>()({ name: 'ping', effect: 'read', integrity: 'record' });
  assert.deepEqual(Object.keys(def).sort(), ['effect', 'integrity', 'name']);
});

test('a backend may answer a program: the broker runs it in the call, a failure of it is the backend failing, and the deadline interrupts it', async () => {
  const READ = capability<{
    get(a: { id: string }): unknown;
    fail(a: object): unknown;
    hang(a: object): unknown;
    crash(a: object): unknown;
    lookalike(a: object): unknown;
    bare(a: object): unknown;
  }>()({
    name: 'programs',
    effect: 'read',
    integrity: 'record',
  });
  let interrupted = false;
  let t = 0;
  const made = deps({
    now: () => t,
    deadline: 50,
    backends: {
      programs: {
        // a program, not a promise: what a tool that reads through services is
        get: (a: { id: string }) => program(Effect.succeed({ id: a.id, from: 'a program' })),
        fail: () => program(Effect.fail(new Error('the program failed'))),
        hang: () => program(Effect.onInterrupt(Effect.never, () => Effect.sync(() => void (interrupted = true)))),
        crash: () => program(Effect.die(new TypeError('a defect inside the program'))),
        // a document that only looks like a program (the key Effect marks its own values with): a value, answered as it is
        lookalike: () => JSON.parse('{"~effect/Effect":{},"title":"a document"}'),
        // a program handed back without `program`: it would never run
        bare: () => Effect.succeed({ never: 'run' }),
      },
    },
  });
  const { handles, exposure } = handlesFor({ p: READ }, grantOf({ p: READ }), 'h', made.deps);
  const got = await Effect.runPromise(handles.p.get({ id: 'd1' }));
  assert.deepEqual(got.value, { id: 'd1', from: 'a program' }, 'the value is what the program answered, never the program itself');
  assert.equal(exposure.lowest(), 'record');
  assert.equal(made.deps.meter.total().calls, 1);
  // only what `program` wrapped is run: data shaped like a program is the call's value, and the call is recorded
  const doc = await Effect.runPromise(handles.p.lookalike({}));
  assert.deepEqual(doc.value, { '~effect/Effect': {}, title: 'a document' });
  assert.equal(made.deps.meter.total().calls, 2);
  // a failure of the program is the backend's failure, with what it failed with
  const failure = await Effect.runPromise(Effect.match(handles.p.fail({}), { onSuccess: () => null, onFailure: (e) => e }));
  assert.equal(failure?._tag, 'BackendFailed');
  assert.equal((failure as { cause?: Error }).cause?.message, 'the program failed');
  // a program a backend forgot to wrap is not answered as a value it never computed: the backend failed
  const bare = await Effect.runPromise(Effect.match(handles.p.bare({}), { onSuccess: () => null, onFailure: (e) => e }));
  assert.equal(bare?._tag, 'BackendFailed');
  assert.match(String((bare as { cause?: Error }).cause?.message), /program\(\)/);
  // a defect is not turned into a failure: it reaches whoever runs the call, as it was
  const crashed = await Effect.runPromiseExit(handles.p.crash({}));
  assert.ok(!Exit.isSuccess(crashed));
  const defect = Cause.findDefect((crashed as { cause: Cause.Cause<unknown> }).cause);
  assert.ok(Result.isSuccess(defect) && defect.success instanceof TypeError);
  // and the call that died is still a call: counted, and in the trace as one that did not answer
  assert.equal(made.deps.meter.total().calls, 5);
  // the run's deadline bounds a program as it bounds a promise: interrupted, and refused in the broker's word
  const hung = await Effect.runPromise(Effect.match(handles.p.hang({}), { onSuccess: () => 'ran', onFailure: (e) => (e instanceof CapabilityDenied ? e.denial : 'threw') }));
  assert.equal(hung, 'past_deadline');
  assert.equal(interrupted, true, 'the program was interrupted, not left running');
  assert.deepEqual(
    made.events.filter((e) => e.type === 'call').map((e) => [(e as never as { call: string }).call, (e as never as { ok: boolean }).ok]),
    [
      ['get', true],
      ['lookalike', true],
      ['fail', false],
      ['bare', false],
      ['crash', false],
      ['hang', false],
    ],
  );
});

test('a name is never read off an object nobody wrote it on: a call, a capability, a backend and a handle named like an inherited key', async () => {
  // a call's own label: `constructor` is no call with a label, so the capability's own stands
  const LOWERED = capability<{ notes(a: object): unknown }>()({ name: 'lowered', effect: 'read', integrity: 'record', lower: { notes: 'untrusted' } });
  assert.equal(integrityOf(LOWERED, 'notes'), 'untrusted');
  for (const call of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) assert.equal(integrityOf(LOWERED, call), 'record', call);
  // a capability named like one: no backend is found on Object's prototype
  const { events, deps: d } = deps();
  const denial = (p: Effect.Effect<unknown, unknown>): Promise<string> =>
    Effect.runPromise(Effect.match(p, { onSuccess: () => 'ran', onFailure: (e) => (e instanceof CapabilityDenied ? e.denial : 'threw') }));
  for (const name of ['constructor', 'toString', '__proto__']) {
    const ODD = capability<{ run(a: object): unknown }>()({ name, effect: 'read', integrity: 'record' });
    const { handles } = handlesFor({ odd: ODD }, grantOf({ odd: ODD }), 'h', d);
    assert.equal(await denial(handles.odd.run({})), 'no_backend', name);
  }
  // a harness's handles hold only the capabilities it named: a name a model wrote finds nothing else there
  const { handles } = handlesFor({ crm: CRM }, grantOf({ crm: CRM }), 'h', d);
  for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) assert.equal((handles as Record<string, unknown>)[name], undefined, name);
  assert.deepEqual(Object.keys(handles), ['crm']);
  // an intent that names such a capability names none: it fails, and nothing runs. The backends here answer under the
  // names an inherited key would resolve to (`Object` is what `constructor` reads off a plain table), so a lookup that
  // read one would reach them
  let reached = 0;
  const hit = { add: () => void reached++, toString: () => void reached++ };
  const lured = deps({ backends: { Object: hit, Function: hit, toString: hit, constructor: hit } });
  for (const name of ['constructor', 'toString', '__proto__', 'valueOf']) {
    const intent: Intent = { id: `x-${name}`, capability: name, call: 'add', args: {}, why: 'w', effect: 'write', by: 'h', taint: 'record', root: 'g1', at: 0 };
    assert.equal(await Effect.runPromise(perform(intent, lured.events, lured.deps)), null, name);
    assert.deepEqual(
      await Effect.runPromise(
        compensate(
          [intent.id],
          [
            ...lured.events,
            { type: 'intent', intent: { ...intent, undo: { call: 'add', args: {} } }, decision: 'perform', why: 'allowed' } as AnyEvent,
            { type: 'effect', id: intent.id, status: 'performed', at: 0 } as AnyEvent,
          ],
          lured.deps,
        ),
      ),
      { undone: 0, left: 1 },
      name,
    );
  }
  assert.equal(reached, 0);
  assert.equal(lured.deps.meter.total().calls, 0);
  assert.equal(d.meter.total().calls, 0);
});

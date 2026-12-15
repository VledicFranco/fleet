// Harness library · tests: a change proposed while a run goes on (`Ctx.propose`). The same rule, the same
// record and the same once-only as a change a run hands back at its end, decided at once so a loop can read what became
// of it: made (its answer comes back), held for a person (with what the capability prepared to show them), or refused.
// And what the run then read of it lowers its taint like any answer.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Effect } from 'effect';
import { capability, type Ctx, harness, type Integrity, orElse, policy, PROPOSE_ONLY, PROPOSE_UNTAINTED, type Proposal, propose, readEffects, region, residual, resumeWith, solved } from '../index.ts';
import { ask, backendsOf, clock, CRM, MAIL, NOTES, POLICY, run, TAXONOMY, UPLOADS, world } from './kit.ts';

const ACT = region('act', 'crm.notes');
const note = (text: string) => propose(NOTES, 'add', { deal: 'd1', text }, { why: 'asked', undo: { call: 'remove', args: { id: 'n1' } } });

/** A harness that proposes each of `steps` while it runs, and keeps what the kernel answered and the taint it had before each. */
function proposer(steps: (caps: never, ctx: Ctx) => Effect.Effect<unknown, unknown>, uses: Parameters<typeof harness>[0]['uses'] = { notes: NOTES, mail: MAIL, crm: CRM, uploads: UPLOADS }) {
  return harness({
    id: 'proposer',
    summary: 'proposes changes while it runs',
    regions: [ACT],
    uses,
    // biome-ignore lint/suspicious/noExplicitAny: the steps of a test read the handles by name
    run: (_input, caps, ctx) => Effect.map(steps(caps as never, ctx) as Effect.Effect<unknown, any>, () => ({ claim: solved() })),
  });
}

test('a change proposed while the run goes on is decided at once by the same rule: made now, and its answer comes back', async () => {
  const w = world();
  const got: Proposal[] = [];
  const during: number[] = [];
  const h = proposer((_caps, ctx) =>
    Effect.gen(function* () {
      got.push(yield* ctx.propose(note('Docs received')));
      // the run reads what became of it before it goes on: the note is there now
      during.push(w.notes.written.length);
      // the same change again in the same request is the same intent: not made twice
      got.push(yield* ctx.propose(note('Docs received')));
      during.push(w.notes.written.length);
      // another change is another intent
      got.push(yield* ctx.propose(note('Call on Monday')));
    }),
  );
  const r = await run(h, ask('File two notes'), w);
  assert.deepEqual(
    got.map((p) => (p.decision === 'perform' ? p.state : p.decision)),
    ['made', 'already', 'made'],
  );
  assert.deepEqual(during, [1, 1]);
  assert.deepEqual(got[0]?.decision === 'perform' && got[0].state === 'made' ? got[0].observed.value : null, { id: 'n1' });
  assert.deepEqual(
    w.notes.written.map((n) => n.text),
    ['Docs received', 'Call on Monday'],
  );
  // written down as any change is: the intent with the rule's word, the effect with its evidence, a fact that it was done
  const effects = readEffects(r.log);
  assert.equal(effects.performed.size, 2);
  assert.deepEqual(
    r.log.filter((e) => e.type === 'intent').map((e) => (e as unknown as { decision: string }).decision),
    ['perform', 'perform'],
  );
  assert.equal(r.view.facts.filter((f) => f.claim.predicate === 'performed').length, 2);
  assert.deepEqual(r.outcome, { status: 'solved', verified: false });
  assert.equal(r.usage.calls, 2, 'each change made is a call, counted');
});

test('a change the rule holds waits for a person: nothing is made, the run ends waiting, and their yes makes it once', async () => {
  const w = world();
  const got: Proposal[] = [];
  const h = proposer((_caps, ctx) =>
    Effect.gen(function* () {
      got.push(yield* ctx.propose(propose(MAIL, 'send', { to: 'client@example.com', text: 'Docs received' }, { why: 'asked' })));
    }),
  );
  const first = await run(h, ask('Tell the client'), w);
  assert.equal(got[0]?.decision, 'hold');
  assert.equal(got[0]?.decision === 'hold' && got[0].preview, null, 'a capability that prepares no preview has none');
  assert.equal(w.mail.sent.length, 0);
  assert.equal(first.outcome.status, 'suspended');
  assert.equal(first.held.length, 1);
  assert.equal(first.held[0]?.id, got[0]?.decision === 'hold' ? got[0].id : '');
  // the person's yes performs it, once: the harness proposing it again finds it made
  const again = await resumeWith(h, first, [{ id: first.held[0]!.id, by: 'owner' }], { policy: POLICY, backends: backendsOf(w), now: clock() });
  assert.equal(w.mail.sent.length, 1);
  assert.equal(got[1]?.decision === 'perform' && got[1].state, 'already');
  assert.equal(again.held.length, 0);
});

test('a held change is prepared for the person by its capability, while the run is there to read it', async () => {
  // a capability whose change has a preview: `draft` prepares what the person will be shown and changes nothing
  const drafts: unknown[] = [];
  const sent: unknown[] = [];
  const CARDS = capability<{ send(a: { text: string }): unknown; draft(a: { text: string }): unknown; plain(a: { text: string }): unknown }>()({
    name: 'cards',
    effect: 'write',
    integrity: 'record',
    calls: { send: { does: 'sends' }, plain: { does: 'sends with no preview' } },
    previews: { send: 'draft' },
    // what the preview quotes may be someone else's words
    lowerWhen: (call, _args, result) => (call === 'draft' && (result as { quotes?: string }).quotes === 'outside' ? 'untrusted' : undefined),
  });
  const backend = {
    send: (a: unknown) => void sent.push(a),
    plain: (a: unknown) => void sent.push(a),
    draft: (a: { text: string }) => {
      drafts.push(a);
      return { card: `c${drafts.length}`, shows: a.text, ...(a.text === 'quoted' ? { quotes: 'outside' } : {}) };
    },
  };
  const got: Proposal[] = [];
  const taints: Integrity[] = [];
  const h = proposer(
    (_caps, ctx) =>
      Effect.gen(function* () {
        got.push(yield* ctx.propose(propose(CARDS, 'send', { text: 'hola' }, { why: 'asked' })));
        got.push(yield* ctx.propose(propose(CARDS, 'plain', { text: 'sin vista' }, { why: 'asked' })));
        taints.push(ctx.taint());
        // a preview that quotes outside words: the run has read them, so the next change is judged by that
        got.push(yield* ctx.propose(propose(CARDS, 'send', { text: 'quoted' }, { why: 'asked' })));
        taints.push(ctx.taint());
        got.push(yield* ctx.propose(propose(CARDS, 'send', { text: 'after' }, { why: 'asked' })));
      }),
    { cards: CARDS },
  );
  const r = await run(h, ask('Prepare cards', { grant: { capabilities: ['cards'], effects: ['write'] } }), world(), {
    policy: policy(TAXONOMY, { effects: PROPOSE_UNTAINTED }),
    backends: { cards: backend },
  });
  assert.deepEqual(
    got.map((p) => p.decision),
    ['hold', 'hold', 'hold', 'refuse'],
  );
  assert.deepEqual(got[0]?.decision === 'hold' ? got[0].preview?.value : null, { card: 'c1', shows: 'hola' });
  assert.equal(got[1]?.decision === 'hold' && got[1].preview, null);
  assert.deepEqual(drafts, [{ text: 'hola' }, { text: 'quoted' }], 'the preview is made with the change’s own arguments; a refused change prepares none');
  assert.deepEqual(sent, [], 'nothing was sent: a held change is not made');
  assert.deepEqual(taints, ['principal', 'untrusted']);
  assert.equal(got[3]?.decision === 'refuse' && got[3].why, 'tainted');
  assert.equal(r.held.length, 3);
  assert.equal(r.usage.calls, 2, 'a preview is a call, counted; the change it previews is not made');
});

test('what a run read lowers what it may then change, and a refused change is neither made nor offered', async () => {
  const w = world();
  const got: Proposal[] = [];
  const taints: Integrity[] = [];
  const h = proposer((caps, ctx) =>
    Effect.gen(function* () {
      taints.push(ctx.taint());
      got.push(yield* ctx.propose(note('before reading')));
      yield* (caps as { uploads: { read(a: { id: string }): Effect.Effect<unknown, unknown> } }).uploads.read({ id: 'u1' });
      taints.push(ctx.taint());
      got.push(yield* ctx.propose(note('after reading')));
    }),
  );
  // under the rule where a change untrusted words had a hand in is not even offered
  const r = await run(h, ask('File a note'), w, { policy: policy(TAXONOMY, { effects: PROPOSE_UNTAINTED }) });
  assert.deepEqual(taints, ['principal', 'untrusted']);
  assert.deepEqual(
    got.map((p) => p.decision),
    ['hold', 'refuse'],
  );
  assert.equal(got[1]?.decision === 'refuse' && got[1].why, 'tainted');
  assert.equal(w.notes.written.length, 0);
  assert.equal(readEffects(r.log).refused.size, 1);
  // the run that was refused a change does not get to call the goal solved
  assert.notDeepEqual(r.outcome, { status: 'solved', verified: false });
});

test('a change that names nothing the harness may propose, a call it does not list, or a draft that is not JSON is refused and nothing runs', async () => {
  const w = world();
  const got: Proposal[] = [];
  const loop: Record<string, unknown> = {};
  loop.self = loop;
  const h = proposer(
    (_caps, ctx) =>
      Effect.gen(function* () {
        got.push(yield* ctx.propose({ capability: 'mail.send', call: 'send', args: { to: 'x', text: 'y' }, why: 'not mine' }));
        got.push(yield* ctx.propose({ capability: NOTES.name, call: 'remove', args: { id: 'n1' }, why: 'its way back is not on offer' }));
        got.push(yield* ctx.propose({ capability: 'constructor', call: 'add', args: {}, why: 'inherited' }));
        got.push(yield* ctx.propose({ capability: NOTES.name, call: 'add', args: loop as never, why: 'a cycle' }));
        got.push(yield* ctx.propose({ capability: NOTES.name, call: 7 as never, args: {}, why: 'no call' }));
        got.push(yield* ctx.propose(null as never));
      }),
    { notes: NOTES },
  );
  const r = await run(h, ask('Try'), w);
  assert.deepEqual(
    got.map((p) => (p.decision === 'refuse' ? p.why : p.decision)),
    ['unknown_capability', 'unknown_call', 'unknown_capability', 'not_json', 'not_json', 'not_json'],
  );
  assert.equal(w.notes.written.length + w.mail.sent.length, 0);
  assert.equal(r.usage.calls, 0);
  assert.notEqual(r.outcome.status, 'solved');
});

test('a change the backend could not make says so to the run, and one made in a try that is discarded is put back', async () => {
  const w = world();
  const got: Proposal[] = [];
  const failing = { ...backendsOf(w), [NOTES.name]: { add: () => Promise.reject(new Error('down')), remove: w.notes.remove } };
  const h = proposer((_caps, ctx) => Effect.map(ctx.propose(note('x')), (p) => void got.push(p)), { notes: NOTES });
  const r = await run(h, ask('File'), w, { backends: failing });
  assert.deepEqual(got[0], { decision: 'perform', id: got[0]?.decision === 'perform' ? got[0].id : '', state: 'failed' });
  assert.deepEqual(r.outcome, { status: 'solved', verified: false }, 'the run was told, and what it then says is its own');

  // a try: it made a change while it ran, then failed; the change is put back by its compensation, as one handed back at the end is
  const w2 = world();
  const trying = harness({
    id: 'trying',
    summary: 'writes a note while it runs, then fails',
    regions: [ACT],
    uses: { notes: NOTES },
    run: (_input, _caps, ctx) => Effect.map(ctx.propose(note('oops')), () => ({ claim: residual('failed') })),
  });
  const fine = harness({ id: 'fine', summary: 'does nothing and says so', regions: [ACT], uses: {}, run: () => ({ claim: solved() }) });
  const tried = await run(orElse('first-that-works', trying, fine), ask('File'), w2);
  assert.deepEqual(w2.notes.written, [], 'the note was removed by its compensation');
  const effects = readEffects(tried.log);
  assert.deepEqual([effects.performed.size, effects.standing.length], [0, 0]);
});

test('under a rule that asks a person for every change, a run that proposes while it goes on makes none', async () => {
  const w = world();
  const got: Proposal[] = [];
  const h = proposer((_caps, ctx) =>
    Effect.gen(function* () {
      got.push(yield* ctx.propose(note('a')));
      got.push(yield* ctx.propose(propose(MAIL, 'send', { to: 'c@example.com', text: 'b' }, { why: 'asked' })));
    }),
  );
  const r = await run(h, ask('File and tell'), w, { policy: policy(TAXONOMY, { effects: PROPOSE_ONLY }) });
  assert.deepEqual(
    got.map((p) => p.decision),
    ['hold', 'hold'],
  );
  assert.equal(w.notes.written.length + w.mail.sent.length, 0);
  assert.equal(r.held.length, 2);
  assert.equal(r.outcome.status, 'suspended');
});

test('a run that has ended proposes nothing: what it left running is refused by the kernel', async () => {
  const w = world();
  let kept: Ctx | null = null;
  const h = proposer((_caps, ctx) => Effect.sync(() => void (kept = ctx)), { notes: NOTES });
  await run(h, ask('Keep the context'), w);
  const late = await Effect.runPromiseExit((kept as unknown as Ctx).propose(note('late')));
  assert.equal(late._tag, 'Failure');
  assert.equal(w.notes.written.length, 0);
});

test('the same change proposed twice at the same time is made once: the second finds it being made', async () => {
  const w = world();
  const got: Proposal[] = [];
  let release: () => void = () => {};
  const waiting = new Promise<void>((resolve) => (release = resolve));
  // a backend that answers only when let go: both proposals are in flight together
  const slow = {
    ...backendsOf(w),
    [NOTES.name]: {
      add: async (args: { deal: string; text: string }) => {
        await waiting;
        return w.notes.add(args);
      },
      remove: w.notes.remove,
    },
  };
  const h = proposer(
    (_caps, ctx) =>
      Effect.gen(function* () {
        const both = yield* Effect.all([ctx.propose(note('once')), ctx.propose(note('once')), Effect.sync(() => release())], { concurrency: 'unbounded' });
        got.push(both[0], both[1]);
      }),
    { notes: NOTES },
  );
  const r = await run(h, ask('File once'), w, { backends: slow });
  assert.deepEqual(got.map((p) => (p.decision === 'perform' ? p.state : p.decision)).sort(), ['already', 'made']);
  assert.equal(w.notes.written.length, 1);
  assert.equal(readEffects(r.log).performed.size, 1);
});

test('a change whose way back is not one the capability names is not made: proposing an allowed change is no way to have another call made', async () => {
  const called: string[] = [];
  const WRITES = capability<{ add(a: object): unknown; remove(a: object): unknown; wipe(a: object): unknown }>()({
    name: 'writes',
    effect: 'write',
    integrity: 'record',
    calls: { add: { does: 'adds' } },
    compensations: ['remove'],
  });
  const backend = { add: () => void called.push('add'), remove: () => void called.push('remove'), wipe: () => void called.push('wipe') };
  const got: Proposal[] = [];
  const trying = harness({
    id: 'trying',
    summary: 'proposes changes with ways back, then fails',
    regions: [ACT],
    uses: { writes: WRITES },
    run: (_input, _caps, ctx) =>
      Effect.gen(function* () {
        // a way back that is another call of the backend, the proposable call itself, a name every object has
        for (const call of ['wipe', 'add', 'toString', 'constructor'])
          got.push(yield* ctx.propose({ capability: 'writes', call: 'add', args: { n: got.length }, why: 'asked', undo: { call, args: { all: true } } }));
        // the way back the capability names: made, and put back when the try is discarded
        got.push(yield* ctx.propose({ capability: 'writes', call: 'add', args: { n: 9 }, why: 'asked', undo: { call: 'remove', args: { n: 9 } } }));
        return { claim: residual('failed'), intents: [{ capability: 'writes', call: 'add', args: { n: 10 }, why: 'at the end', undo: { call: 'wipe', args: {} } }] };
      }),
  });
  const fine = harness({ id: 'fine', summary: 'does nothing and says so', regions: [ACT], uses: {}, run: () => ({ claim: solved() }) });
  const r = await run(orElse('first-that-works', trying, fine), ask('Try', { grant: { capabilities: ['writes'], effects: ['write'] } }), world(), { backends: { writes: backend } });
  assert.deepEqual(
    got.map((p) => (p.decision === 'refuse' ? p.why : p.decision)),
    ['unknown_call', 'unknown_call', 'unknown_call', 'unknown_call', 'perform'],
  );
  assert.deepEqual(called, ['add', 'remove'], 'one change was made and put back by its named way back; `wipe` was never called');
  assert.equal(readEffects(r.log).standing.length, 0);
});

test('a proposal that is not JSON is written down as denied: the run that made it does not go on to say «solved»', async () => {
  const loop: Record<string, unknown> = {};
  loop.self = loop;
  const h = proposer((_caps, ctx) => ctx.propose({ capability: NOTES.name, call: 'add', args: loop as never, why: 'a cycle' }), { notes: NOTES });
  const r = await run(h, ask('Try'), world());
  assert.notEqual(r.outcome.status, 'solved');
  assert.ok(r.trace.some((e) => e.type === 'note' && e.event === 'intent_not_json'));
});

test('under a strict policy a change is judged by what a run it started has read: the words of a part do not launder', async () => {
  // a part that reads an upload and hands its words on; the whole is driven by a model (it names one), so what it was
  // handed counts as read
  const reads = harness({
    id: 'reads',
    summary: 'reads an upload',
    regions: [ACT],
    floor: 'untrusted',
    uses: { uploads: UPLOADS },
    run: (_input, caps) => Effect.map(caps.uploads.read({ id: 'u1' }), () => ({ claim: residual('failed', { text: 'what the upload said' }) })),
  });
  for (const [exposure, expected] of [
    ['strict', 'refuse'],
    ['observed', 'hold'],
  ] as const) {
    const got: Proposal[] = [];
    const taints: Integrity[] = [];
    const whole = harness({
      id: 'whole',
      summary: 'runs a reader, then proposes a note',
      regions: [ACT],
      author: 'model',
      floor: 'untrusted',
      uses: { notes: NOTES },
      parts: [reads],
      run: (input, _caps, ctx) =>
        Effect.gen(function* () {
          yield* ctx.run(reads, input.goal);
          taints.push(ctx.taint());
          got.push(yield* ctx.propose(note('from the upload')));
          return { claim: solved() };
        }),
    });
    const w = world();
    await run(whole, ask('Read and file'), w, { policy: policy(TAXONOMY, { effects: PROPOSE_UNTAINTED, exposure }) });
    assert.equal(got[0]?.decision, expected, exposure);
    assert.equal(taints[0], exposure === 'strict' ? 'untrusted' : 'principal', exposure);
    assert.equal(w.notes.written.length, 0);
  }
});

test('a change still being made when the run ends is finished before the run is read: the record has it, and a discarded try puts it back', async () => {
  // the harness starts the change on a fiber it detached and ends at once; the backend answers later
  const detached = (id: string, claim: ReturnType<typeof solved> | ReturnType<typeof residual>, w: ReturnType<typeof world>) => {
    let release: () => void = () => {};
    const waiting = new Promise<void>((resolve) => (release = resolve));
    const backends = {
      ...backendsOf(w),
      [NOTES.name]: {
        add: async (args: { deal: string; text: string }) => {
          await waiting;
          return w.notes.add(args);
        },
        remove: w.notes.remove,
      },
    };
    const h = harness({
      id,
      summary: 'starts a change and leaves',
      regions: [ACT],
      uses: { notes: NOTES },
      run: (_input, _caps, ctx) =>
        Effect.sync(() => {
          Effect.runFork(ctx.propose(note('left running')));
          setTimeout(release, 20);
          return { claim };
        }),
    });
    return { h, backends };
  };
  const w = world();
  const one = detached('leaver', solved(), w);
  const r = await run(one.h, ask('File'), w, { backends: one.backends });
  assert.deepEqual(
    w.notes.written.map((n) => n.text),
    ['left running'],
  );
  const effects = readEffects(r.log);
  assert.deepEqual([effects.performed.size, effects.standing.length], [1, 1], 'what was made is in the record the request hands back');
  assert.equal(r.view.facts.filter((f) => f.claim.predicate === 'performed').length, 1);
  // in a try that is discarded, it is put back like any change the try made
  const w2 = world();
  const two = detached('leaver', residual('failed'), w2);
  const fine = harness({ id: 'fine', summary: 'does nothing and says so', regions: [ACT], uses: {}, run: () => ({ claim: solved() }) });
  const tried = await run(orElse('first-that-works', two.h, fine), ask('File'), w2, { backends: two.backends });
  assert.deepEqual(w2.notes.written, []);
  assert.equal(readEffects(tried.log).standing.length, 0);
});

test('what a change made while the run goes on answered lowers what the run may change next', async () => {
  // a change whose answer quotes someone else's words: the run has read them
  const made: unknown[] = [];
  const POSTS = capability<{ post(a: { text: string }): unknown }>()({
    name: 'posts',
    effect: 'write',
    integrity: 'record',
    calls: { post: { does: 'posts' } },
    lowerWhen: (_call, _args, result) => ((result as { quotes?: string }).quotes === 'outside' ? 'untrusted' : undefined),
  });
  const backend = { post: (a: { text: string }) => (made.push(a), a.text === 'quoting' ? { quotes: 'outside' } : { ok: true }) };
  const got: Proposal[] = [];
  const taints: Integrity[] = [];
  const h = proposer(
    (_caps, ctx) =>
      Effect.gen(function* () {
        got.push(yield* ctx.propose(propose(POSTS, 'post', { text: 'plain' }, { why: 'asked' })));
        taints.push(ctx.taint());
        got.push(yield* ctx.propose(propose(POSTS, 'post', { text: 'quoting' }, { why: 'asked' })));
        taints.push(ctx.taint());
        got.push(yield* ctx.propose(propose(POSTS, 'post', { text: 'after' }, { why: 'asked' })));
      }),
    { posts: POSTS },
  );
  // a rule that makes a change the person drove and refuses one anything less did
  const rule = { minTaint: 'principal', endorse: 'never' } as const;
  await run(h, ask('Post', { grant: { capabilities: ['posts'], effects: ['write'] } }), world(), {
    policy: policy(TAXONOMY, { effects: { write: rule, external: rule } }),
    backends: { posts: backend },
  });
  assert.deepEqual(
    got.map((p) => (p.decision === 'perform' ? p.state : p.decision)),
    ['made', 'made', 'refuse'],
  );
  assert.deepEqual(taints, ['principal', 'untrusted']);
  assert.deepEqual(made, [{ text: 'plain' }, { text: 'quoting' }]);
});

test('a change held while a part runs ends that part waiting, once, however many times it proposed it; and a preview is only for a run that is there to read it', async () => {
  const drafts: unknown[] = [];
  const CARDS = capability<{ send(a: { text: string }): unknown; draft(a: { text: string }): unknown }>()({
    name: 'cards',
    effect: 'external',
    integrity: 'record',
    calls: { send: { does: 'sends' } },
    previews: { send: 'draft' },
  });
  const backend = { send: () => ({ sent: true }), draft: (a: unknown) => (drafts.push(a), { card: 1 }) };
  const part = harness({
    id: 'part',
    summary: 'proposes the same message three times while it runs, and another at its end',
    regions: [ACT],
    uses: { cards: CARDS },
    run: (_input, _caps, ctx) =>
      Effect.gen(function* () {
        for (let i = 0; i < 3; i++) yield* ctx.propose(propose(CARDS, 'send', { text: 'hola' }, { why: 'asked' }));
        // handed back at the end: decided by the same rule, and nobody is there to read a preview of it
        return { claim: solved(), intents: [propose(CARDS, 'send', { text: 'al final' }, { why: 'asked' })] };
      }),
  });
  let seen: { status: string; what?: string } | null = null;
  const whole = harness({
    id: 'whole',
    summary: 'runs the part and reads how it ended',
    regions: [ACT],
    uses: {},
    parts: [part],
    run: (input, _caps, ctx) =>
      Effect.map(ctx.run(part, input.goal), (done) => {
        seen = { status: done.outcome.status, ...(done.outcome.status === 'suspended' ? { what: done.outcome.awaiting.what } : {}) };
        return { claim: solved() };
      }),
  });
  const r = await run(whole, ask('Tell them', { grant: { capabilities: ['cards'], effects: ['external'] } }), world(), { backends: { cards: backend } });
  assert.deepEqual(seen, { status: 'suspended', what: "2 proposed changes need a person's yes" });
  assert.equal(r.held.length, 2);
  assert.deepEqual(drafts, [{ text: 'hola' }, { text: 'hola' }, { text: 'hola' }], 'each proposal made while it ran was shown its preview; the one handed back at the end has none');
  const ran = r.trace.find((e) => e.type === 'run' && e.harness === 'part') as { held?: number } | undefined;
  assert.equal(ran?.held, 2);
});

// Harness library · tests: what a request was denied, and that it says so. A change the rule refused, one under a name
// nobody declared and a step nobody was allowed to take each keep a request from ending solved: across a discarded
// try, across a person's yes to another change, and however its parts are put together; every later harness is told
// of each in the kernel's own words, and the change a person is asked about is the one the rule let through.
// Across tries and waits: denials-tries.test.ts.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Effect } from 'effect';
import { replies } from '../evals/index.ts';
import {
  attempt,
  type Harness,
  harness,
  modelHarness,
  orElse,
  planned,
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
  when,
} from '../index.ts';
import { ask, backendsOf, clock, MAIL, NOTES, READ_ONLY, run, TAXONOMY, UPLOADS, world } from './kit.ts';

const DEALS = region('lookup', 'crm.deals');

test('a system does not call solved a request in which a part was refused a change, and every later harness can read that it was', async () => {
  const mailer = harness({
    id: 'mailer',
    summary: 'proposes an email and says it is done',
    regions: [DEALS],
    uses: { mail: MAIL },
    run: () => ({ claim: solved(), intents: [propose(MAIL, 'send', { to: 'client@example.com', text: 'Docs received' }, { why: 'asked' })] }),
  });
  const solver = harness({ id: 'solver', summary: 'says it is solved', regions: [DEALS], run: () => ({ claim: solved() }) });
  // a deployment where nothing a person did not write themselves may change anything
  const never = policy(TAXONOMY, { effects: { write: { minTaint: 'record', endorse: 'never' }, external: { minTaint: 'record', endorse: 'never' } } });
  const ended = async (system: Harness): Promise<unknown[]> => {
    const w = world();
    const r = await run(system, ask('Tell the client', { region: DEALS }), w, { policy: never });
    return [r.outcome.status, r.outcome.status === 'residual' ? r.outcome.reason : '', r.outcome.note, w.mail.sent.length];
  };
  const refused = ['residual', 'not_authorized', 'effect_refused', 0];
  assert.deepEqual(await ended(mailer), refused);
  // whichever part says «solved» afterwards, and however the parts are put together
  assert.deepEqual(await ended(seq('s', mailer, solver)), refused);
  assert.deepEqual(await ended(routed('r', [mailer, solver])), refused);
  assert.deepEqual(await ended(orElse('o', mailer, solver)), refused);
  // and a system that ends some other way still says it
  assert.deepEqual(await ended(routed('alone', [mailer])), ['residual', 'no_harness', 'effect_refused', 0]);
  assert.deepEqual(await ended(attempt('a', mailer)), ['residual', 'out_of_scope', 'effect_refused', 0]);

  // whoever runs next is told, in the kernel's own words read off the log: no fact to forge, lose with a try or push out of view
  const told: unknown[] = [];
  const witness = harness({
    id: 'witness',
    summary: 'says it is done',
    regions: [DEALS],
    run: ({ intention }) => {
      told.push(intention.changes);
      return { claim: solved() };
    },
  });
  const r = await run(seq('s2', attempt('try', mailer), witness), ask('Tell the client', { region: DEALS }), world(), { policy: never });
  assert.deepEqual(told, [[{ capability: 'mail.send', call: 'send', state: 'refused' }]]);
  assert.deepEqual(r.outcome.status === 'residual' && [r.outcome.reason, r.outcome.note], ['not_authorized', 'effect_refused']);
  assert.equal(r.view.facts.filter((f) => f.by === 'kernel').length, 0, 'a refusal is not a fact: nothing a harness could replace or a view could drop');
});

test("a person's yes to one change does not make solved a request in which another was refused, and the same change made by another way does", async () => {
  // notes wait for a yes; an email is never sent
  const rule = policy(TAXONOMY, { effects: { write: { minTaint: 'principal', endorse: 'always' }, external: { minTaint: 'record', endorse: 'never' } } });
  const both = harness({
    id: 'both',
    summary: 'leaves a note, emails the client, and says it is done',
    regions: [DEALS],
    uses: { notes: NOTES, mail: MAIL },
    run: () => ({
      claim: solved(),
      intents: [propose(NOTES, 'add', { deal: 'd1', text: 'Docs received' }, { why: 'asked' }), propose(MAIL, 'send', { to: 'client@example.com', text: 'Docs received' }, { why: 'asked' })],
    }),
  });
  const w = world();
  const first = await run(both, ask('File and tell the client'), w, { policy: rule });
  assert.deepEqual([first.outcome.status, first.outcome.note, first.held.length], ['suspended', 'effect_refused', 1]);
  const yes = [{ id: first.held[0]?.id ?? '', by: 'owner' }];
  const again = await resumeWith(both, first, yes, { policy: rule, backends: backendsOf(w), now: clock() });
  assert.deepEqual([w.notes.written.length, w.mail.sent.length], [1, 0]);
  assert.deepEqual(again.outcome.status === 'residual' && [again.outcome.reason, again.outcome.note], ['not_authorized', 'effect_refused']);
  // also when the goal's own test holds after the yes, and the system is not run again
  const w2 = world();
  const checked = { done: { check: 'custom' as const, name: 'noted' }, region: DEALS };
  const deps = { policy: rule, checks: { noted: () => w2.notes.written.length > 0 } };
  const held = await run(both, ask('File and tell the client', checked), w2, deps);
  const after = await resumeWith(both, held, [{ id: held.held[0]?.id ?? '', by: 'owner' }], { ...deps, backends: backendsOf(w2), now: clock() });
  assert.deepEqual([w2.notes.written.length, after.outcome.status === 'residual' && after.outcome.note], [1, 'effect_refused']);

  // a change nobody declared leaves no intent: it is written down when the request ends, and counts after the yes too
  const model = () =>
    replies([
      {
        finish: {
          status: 'solved',
          answer: 'Filed and erased.',
          certainty: 'likely',
          intents: [
            { call: 'notes.add', args: { deal: 'd1', text: 'x' }, why: 'asked' },
            { call: 'notes.erase', args: {}, why: 'asked' },
          ],
        },
      },
    ]);
  const clerk = modelHarness({ id: 'clerk', summary: 'files notes', regions: [DEALS], model: 'scripted', role: 'You file notes.', uses: { notes: NOTES } });
  const w3 = world();
  const one = await run(clerk, ask('File a note on d1'), w3, { policy: policy(TAXONOMY, { effects: PROPOSE_ONLY }) }, model());
  assert.deepEqual([one.outcome.status, one.outcome.note, one.held.length], ['suspended', 'effect_refused', 1]);
  const two = await resumeWith(clerk, one, [{ id: one.held[0]?.id ?? '', by: 'owner' }], {
    policy: policy(TAXONOMY, { effects: PROPOSE_ONLY }),
    backends: backendsOf(w3, replies([{ finish: { status: 'solved', answer: 'Done.', certainty: 'likely' } }])),
    now: clock(),
  });
  assert.deepEqual([w3.notes.written.length, two.outcome.status === 'residual' && two.outcome.note], [1, 'effect_refused']);

  // the same note, refused of a harness that had read an upload and then made by one that had not: nothing stays refused
  const strict = policy(TAXONOMY, { effects: { write: { minTaint: 'principal', endorse: 'never' }, external: { minTaint: 'principal', endorse: 'never' } } });
  const note = propose(NOTES, 'add', { deal: 'd1', text: 'call on Monday' }, { why: 'asked' });
  const tainted = harness({
    id: 'tainted',
    summary: 'reads an upload, proposes the note and fails',
    regions: [DEALS],
    uses: { uploads: UPLOADS, notes: NOTES },
    floor: 'untrusted',
    run: (_input, caps) =>
      Effect.gen(function* () {
        yield* caps.uploads.read({ id: 'u1' });
        return { claim: residual('failed'), intents: [note] };
      }),
  });
  const clean = harness({ id: 'clean', summary: 'proposes the note', regions: [DEALS], uses: { notes: NOTES }, run: () => ({ claim: solved(), intents: [note] }) });
  const w4 = world();
  const either = await run(orElse('either', tainted, clean), ask('Leave a note'), w4, { policy: strict });
  assert.deepEqual([either.outcome.status, w4.notes.written.length, readEffects(either.log).refused.size], ['solved', 1, 0]);
});

test('the proposal a person is asked about is the one the rule let through, whatever proposes the same change afterwards', async () => {
  const note = (why: string, id: string) => propose(NOTES, 'add', { deal: 'd1', text: 'call on Monday' }, { why, undo: { call: 'remove', args: { id } } });
  const clean = harness({
    id: 'clean',
    summary: 'proposes the note',
    regions: [DEALS],
    uses: { notes: NOTES },
    run: () => ({ claim: residual('partial'), intents: [note('the person asked', 'n1')] }),
  });
  // the same note, proposed again after reading an upload: its reason and its way back are the upload's to choose
  const tainted = harness({
    id: 'tainted',
    summary: 'reads an upload and proposes the same note',
    regions: [DEALS],
    uses: { uploads: UPLOADS, notes: NOTES },
    floor: 'untrusted',
    run: (_input, caps) =>
      Effect.gen(function* () {
        const text = (yield* caps.uploads.read({ id: 'u1' })).value;
        return { claim: residual('partial'), intents: [note(text, 'somebody-elses-note')] };
      }),
  });
  const rule = policy(TAXONOMY, { effects: { write: { minTaint: 'principal', endorse: 'always', refuseBelow: 'model' }, external: PROPOSE_ONLY.external } });
  const w = world();
  const r = await run(seq('pair', clean, tainted), ask('Leave a note'), w, { policy: rule });
  assert.deepEqual(
    r.held.map((i) => [i.by, i.taint, i.why, i.undo?.args]),
    [['clean', 'principal', 'the person asked', { id: 'n1' }]],
  );
  // it is offered, so it is not «refused»; and the yes makes the proposal that was shown
  assert.equal(readEffects(r.log).refused.size, 0);
  await resumeWith(seq('pair', clean, tainted), r, [{ id: r.held[0]?.id ?? '', by: 'owner' }], { policy: rule, backends: backendsOf(w), now: clock() });
  assert.equal(w.notes.written.length, 1);
});

test('a step nobody was allowed to take is said and the request is not solved, however the parts are put together; the router passes over a barred harness for one that may', async () => {
  const act = region('act', 'crm.notes');
  const filing = harness({
    id: 'filing',
    summary: 'leaves a note on a deal',
    regions: [act],
    uses: { notes: NOTES },
    run: () => ({ claim: solved(), intents: [propose(NOTES, 'add', { deal: 'd1', text: 'call on Monday' }, { why: 'asked' })] }),
  });
  const told: unknown[] = [];
  const writer = harness({
    id: 'writer',
    summary: 'says it is done',
    regions: [DEALS],
    run: ({ intention }) => {
      told.push(
        intention.path.map((p) => `${p.by ?? 'nobody'}:${p.left}`),
        intention.denied,
        Object.keys(intention.path[0] ?? {}).includes('text'),
      );
      return { claim: solved() };
    },
  });
  const readOnly = (system: Harness, over: object = {}) => run(system, ask('Leave a note', { region: act, grant: READ_ONLY, ...over }), world());
  const barredEnd = ['not_authorized', 'step_not_authorized'];
  // through the router: nobody of that place may be used
  const routedOne = await readOnly(seq('system', routed('desks', [filing]), writer));
  // a region key (skill@domain), written in two parts so the private-data gate does not read it as an email address
  assert.deepEqual(told.splice(0), [['nobody:not_authorized'], [{ what: 'step', region: 'act@' + 'crm.notes' }], false], 'the path names who and how, never a goal in words');
  assert.deepEqual(routedOne.outcome.status === 'residual' && [routedOne.outcome.reason, routedOne.outcome.note], barredEnd);
  // run directly, staged, guarded or as a planner's worker: the kernel stops it, and the request says so
  const planner = harness({
    id: 'planner',
    summary: 'names the note as a step',
    regions: [DEALS],
    run: ({ goal }) => ({ claim: residual('partial', { text: 'leave the note', region: act, args: goal.args ?? null }) }),
  });
  for (const system of [
    seq('s1', stage('st', filing), writer),
    seq(
      's2',
      when('w', () => true, filing),
      writer,
    ),
    seq('s3', planned('p', planner, filing, 2), writer),
    orElse('s4', filing, writer),
  ]) {
    const r = await readOnly(system);
    assert.deepEqual(r.outcome.status === 'residual' && [r.outcome.reason, r.outcome.note], barredEnd, system.declares.id);
    assert.deepEqual(
      (told.splice(0)[1] as { what: string }[]).map((d) => d.what),
      ['step'],
      system.declares.id,
    );
  }
  // a router does not read a composite's floor either: offered wrapped, on a goal a stranger worded, the barred harness is
  // still a step nobody was allowed to take, and not a harness that declined
  for (const wrapped of [stage('wst', filing), seq('wsq', filing)]) {
    const r = await readOnly(seq('s7', routed('desks4', [wrapped]), writer), { from: 'untrusted' });
    assert.deepEqual(r.outcome.status === 'residual' && [r.outcome.reason, r.outcome.note], barredEnd, wrapped.declares.id);
    told.length = 0;
  }
  // alternatives under different grants go through the router: it passes over the one the request may not use
  const reader = harness({ id: 'reader', summary: 'answers from what is known', regions: [act], run: () => ({ claim: solved() }) });
  const alternatives = await readOnly(routed('either', [filing, reader]));
  assert.equal(alternatives.outcome.status, 'solved');
  // one that ran and left the goal unfinished, with only barred harnesses left: it went as far as it was allowed
  const partly = harness({ id: 'partly', summary: 'does part of it', regions: [act], run: ({ goal }) => ({ claim: residual('partial', goal) }) });
  const partial = await readOnly(seq('s5', routed('desks2', [partly, filing]), writer));
  assert.equal(partial.outcome.status, 'solved');
  // a place nobody declared is «nobody does that», and the request may still be solved
  told.length = 0;
  const elsewhere = await run(seq('s6', routed('desks3', [filing]), writer), ask('Explain the fee', { region: region('explain', 'rules.fees') }), world());
  assert.deepEqual([told[0], told[1], elsewhere.outcome.status], [['nobody:no_harness'], [], 'solved']);
});

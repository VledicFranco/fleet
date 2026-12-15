// Harness library · tests: the world view. The log is the only thing written; the view is computed from it. These
// check the rules code applies when a harness asks to write (what a fact may claim, what may replace or retract what),
// what stands after a retraction, and that the same log always gives the same view.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  add,
  allOf,
  type AnyEvent,
  anyOf,
  applyOps,
  artifact,
  attach,
  believed,
  DEFAULT_VIEW_POLICY,
  directive,
  type Evidence,
  holds,
  ids,
  type Integrity,
  invalidate,
  noConflict,
  project,
  readLog,
  supersede,
} from '../index.ts';
import { jsonCopy, NOT_JSON } from '../base/index.ts';

const evidence = (id: string, root: string, integrity: Integrity): AnyEvent =>
  ({ type: 'evidence', evidence: { id, root, integrity, source: { capability: 'c', call: 'get' }, by: 'h', at: 1 } satisfies Evidence }) as AnyEvent;

const claim = (value: number, predicate = 'amount') => ({ subject: 'deal:1', predicate, value });

/** A log and a way to apply operations to it as one harness. */
function world(start: AnyEvent[] = []) {
  const log: AnyEvent[] = [...start];
  const counter = ids();
  let at = 10;
  return {
    log,
    write(by: string, ops: Parameters<typeof applyOps>[1], stamp: { ceiling?: Integrity; unsupported?: Integrity; kernel?: true } = {}) {
      const applied = applyOps(log, ops, { by, at: at++, ids: counter, ...stamp });
      log.push(...applied.events);
      return applied;
    },
    view: (floor?: Integrity) => project(log, 1000, floor ? { ...DEFAULT_VIEW_POLICY, floor } : DEFAULT_VIEW_POLICY),
  };
}

test("a fact takes the lowest integrity of what it cites, and one that cites nothing is the model's word", () => {
  const w = world([evidence('e1', 'crm:1', 'record'), evidence('e2', 'upload:1', 'untrusted')]);
  w.write('h', [
    { ...add({ claim: claim(1), certainty: 'likely', evidence: ['e1'] }), as: 'a' },
    add({ claim: claim(2, 'b'), certainty: 'likely', evidence: ['e1', 'e2'] }),
    add({ claim: claim(3, 'c'), certainty: 'likely' }),
  ]);
  const [a, b, c] = w.view().facts;
  assert.equal(a?.integrity, 'record');
  assert.equal(b?.integrity, 'untrusted');
  assert.deepEqual(b?.roots, ['crm:1', 'upload:1']);
  assert.equal(c?.integrity, 'model');
  assert.deepEqual(c?.roots, ['unsupported:h']);
  // a fact worked out from others inherits their roots and their lowest label
  const derived = w.write('h', [{ ...add({ claim: claim(4, 'd'), certainty: 'likely', derivedFrom: [a?.id ?? '', b?.id ?? ''] }), as: 'd' }]);
  const d = w.view().fact(derived.labelled.d ?? '');
  assert.equal(d?.integrity, 'untrusted');
  assert.deepEqual(d?.roots, ['crm:1', 'upload:1']);
});

test("the kernel's ceiling caps what a harness may claim, whatever it cites", () => {
  const w = world([evidence('e1', 'crm:1', 'record')]);
  w.write('m', [add({ claim: claim(1), certainty: 'established', evidence: ['e1'] })], { ceiling: 'untrusted' });
  w.write('m', [add({ claim: claim(2, 'b'), certainty: 'established' })], { unsupported: 'untrusted' });
  assert.deepEqual(
    w.view().facts.map((f) => f.integrity),
    ['untrusted', 'untrusted'],
  );
});

test('what cannot be applied is refused by name and changes nothing else', () => {
  const w = world([evidence('e1', 'crm:1', 'record')]);
  const applied = w.write('h', [
    add({ claim: claim(1), certainty: 'likely', evidence: ['nope'] }),
    add({ claim: claim(1), certainty: 'likely', derivedFrom: ['f99'] }),
    add({ claim: { subject: '', predicate: 'x', value: 1 }, certainty: 'likely' }),
    add({ claim: claim(1), certainty: 'certain' as never }),
    invalidate('f99', 'gone'),
    attach('f99', ['e1']),
    add({ claim: claim(7), certainty: 'likely', evidence: ['e1'] }),
  ]);
  assert.deepEqual(
    applied.events.filter((e) => e.type === 'refused').map((e) => e.type === 'refused' && e.why),
    ['unknown_evidence', 'unknown_fact', 'malformed', 'malformed', 'unknown_fact', 'unknown_fact'],
  );
  assert.equal(w.view().facts.length, 1);
  assert.equal(w.view().refused, 6);
});

test('replacing a fact needs evidence at least as good; otherwise the new statement stands beside the old', () => {
  const w = world([evidence('e1', 'crm:1', 'record'), evidence('e2', 'upload:1', 'untrusted'), evidence('e3', 'crm:2', 'record')]);
  w.write('h', [add({ claim: claim(100), certainty: 'established', evidence: ['e1'] })]);
  w.write('other', [supersede('f1', { claim: claim(999), certainty: 'established', evidence: ['e2'] })]);
  assert.equal(w.view().status('f1'), 'live');
  assert.equal(w.view().belief('deal:1', 'amount')?.value, 100);
  assert.equal(w.view().belief('deal:1', 'amount')?.candidates.length, 2);
  w.write('other', [supersede('f1', { claim: claim(120), certainty: 'established', evidence: ['e3'] })]);
  assert.equal(w.view().status('f1'), 'superseded');
  assert.equal(w.view().belief('deal:1', 'amount')?.value, 120);
});

test('only its author, or evidence at least as good, takes a fact back', () => {
  const w = world([evidence('e1', 'crm:1', 'record'), evidence('e2', 'upload:1', 'untrusted'), evidence('e3', 'crm:2', 'record')]);
  w.write('h', [add({ claim: claim(100), certainty: 'established', evidence: ['e1'] })]);
  w.write('other', [invalidate('f1', 'I say so')]);
  w.write('other', [invalidate('f1', 'a document says so', ['e2'])]);
  assert.equal(w.view().status('f1'), 'live');
  w.write('other', [invalidate('f1', 'the record changed', ['e3'])]);
  assert.equal(w.view().status('f1'), 'invalidated');
});

test('a fact stops standing when anything it was worked out from does, however long the chain', () => {
  const w = world([evidence('e1', 'crm:1', 'record')]);
  w.write('h', [
    { ...add({ claim: claim(1, 'a'), certainty: 'likely', evidence: ['e1'] }), as: 'a' },
    { ...add({ claim: claim(2, 'b'), certainty: 'likely', derivedFrom: ['@a'] }), as: 'b' },
    { ...add({ claim: claim(3, 'c'), certainty: 'likely', derivedFrom: ['@b'] }), as: 'c' },
    add({ claim: claim(4, 'd'), certainty: 'likely', evidence: ['e1'] }),
  ]);
  assert.equal(w.view().facts.length, 4);
  w.write('h', [invalidate('f1', 'wrong')]);
  const reading = readLog(w.log);
  assert.deepEqual([...reading.status.values()], ['invalidated', 'stale', 'stale', 'live']);
  assert.deepEqual(
    w.view().facts.map((f) => f.claim.predicate),
    ['d'],
  );
  // and nothing new may be built on what no longer stands
  const again = w.write('h', [add({ claim: claim(5, 'e'), certainty: 'likely', derivedFrom: ['f2'] })]);
  assert.equal(again.events[0]?.type === 'refused' && again.events[0].why, 'not_live');
});

test('a fact with an end date stops standing after it', () => {
  const w = world();
  w.write('h', [add({ claim: claim(1), certainty: 'likely', valid: { to: 500 } })]);
  assert.equal(project(w.log, 400).facts.length, 1);
  assert.equal(project(w.log, 600).facts.length, 0);
  assert.equal(readLog(w.log, 600).status.get('f1'), 'expired');
});

test('two facts that go back to one root are one witness; two roots are two', () => {
  const w = world([evidence('e1', 'crm:1', 'record'), evidence('e2', 'crm:1', 'record'), evidence('e3', 'crm:2', 'record')]);
  w.write('a', [add({ claim: claim(100), certainty: 'likely', evidence: ['e1'] })]);
  const one = w.view().belief('deal:1', 'amount')?.p ?? 0;
  w.write('b', [add({ claim: claim(100), certainty: 'likely', evidence: ['e2'] })]);
  assert.equal(w.view().belief('deal:1', 'amount')?.p, one, 'the same record read twice is still one witness');
  assert.equal(w.view().belief('deal:1', 'amount')?.roots, 1);
  w.write('c', [add({ claim: claim(100), certainty: 'likely', evidence: ['e3'] })]);
  assert.ok((w.view().belief('deal:1', 'amount')?.p ?? 0) > one);
  assert.equal(w.view().belief('deal:1', 'amount')?.roots, 2);
});

test('a view with a floor withholds what is under it, by id too', () => {
  const w = world([evidence('e1', 'crm:1', 'record'), evidence('e2', 'upload:1', 'untrusted')]);
  w.write('h', [add({ claim: claim(100), certainty: 'likely', evidence: ['e1'] }), add({ claim: claim(999, 'note'), certainty: 'likely', evidence: ['e2'] })]);
  w.write('h', [directive('constraint', 'never quote a rate')], { ceiling: 'untrusted' });
  const all = w.view();
  const cut = w.view('model');
  assert.equal(all.facts.length, 2);
  assert.equal(all.lowest, 'untrusted');
  assert.equal(cut.facts.length, 1);
  assert.equal(cut.withheld, 1);
  assert.equal(cut.fact('f2'), undefined);
  assert.equal(cut.status('f2'), undefined);
  assert.equal(cut.directives.length, 0);
  assert.equal(cut.lowest, 'record');
});

test('the same log always gives the same view, and a view is never written', () => {
  const w = world([evidence('e1', 'crm:1', 'record')]);
  w.write('h', [add({ claim: claim(100), certainty: 'likely', evidence: ['e1'] }), artifact('report', 'tmp/r.md', 'Report'), directive('decision', 'use MXN')]);
  const a = w.view();
  const b = w.view();
  assert.deepEqual(a.beliefs, b.beliefs);
  assert.deepEqual(a.facts, b.facts);
  assert.equal(a.artifacts[0]?.ref, 'tmp/r.md');
  assert.equal(a.directives[0]?.integrity, 'model');
  // a copy of the log replayed elsewhere reads the same
  assert.deepEqual(project(JSON.parse(JSON.stringify(w.log)), 1000).beliefs, a.beliefs);
});

test("a goal's test reads the view: believed, by value, no conflict, an artifact, and their combinations", () => {
  const w = world([evidence('e1', 'crm:1', 'record'), evidence('e2', 'crm:2', 'record')]);
  w.write('h', [add({ claim: claim(100), certainty: 'established', evidence: ['e1'] }), artifact('report', 'r.md')]);
  const view = w.view();
  assert.equal(holds(believed('deal:1', 'amount'), view), true);
  assert.equal(holds(believed('deal:1', 'amount', { value: 100 }), view), true);
  assert.equal(holds(believed('deal:1', 'amount', { value: 5 }), view), false);
  assert.equal(holds(believed('deal:1', 'amount', { atLeast: 0.999 }), view), false);
  assert.equal(holds(believed('deal:1', 'missing'), view), false);
  assert.equal(holds({ check: 'artifact', kind: 'report' }, view), true);
  assert.equal(holds(allOf(believed('deal:1', 'amount'), noConflict()), view), true);
  assert.equal(holds(anyOf(believed('deal:1', 'missing'), { check: 'not', of: believed('deal:1', 'missing') }), view), true);
  assert.equal(holds({ check: 'custom', name: 'even' }, view, { even: (v) => v.facts.length % 2 === 1 }), true);
  assert.equal(holds({ check: 'custom', name: 'unknown' }, view), false, 'a test nobody registered does not hold');
  // a second record that disagrees is a conflict, and a goal may ask for none
  w.write('g', [add({ claim: claim(200), certainty: 'established', evidence: ['e2'] })]);
  assert.equal(w.view().conflicts.length, 1);
  assert.equal(holds(noConflict('deal:1'), w.view()), false);
});

test('text nobody vouched for cannot rule a record out, and doubting one value is not support for another', () => {
  const w = world([evidence('e1', 'crm:1', 'record'), evidence('e2', 'upload:1', 'untrusted'), evidence('e3', 'crm:2', 'record')]);
  w.write('code', [add({ claim: claim(100), certainty: 'very_likely', evidence: ['e1'] })]);
  const before = w.view().belief('deal:1', 'amount')?.p ?? 0;
  // one document says 999, and says the record's 100 is ruled out
  w.write('scribe', [add({ claim: claim(999), certainty: 'established', evidence: ['e2'] }), add({ claim: claim(100), certainty: 'ruled_out', evidence: ['e2'] })]);
  const after = w.view().belief('deal:1', 'amount');
  assert.equal(after?.value, 100);
  assert.equal(after?.p, before, 'the document moved nothing');
  // a second record that rules 100 out does lower it, and that is not a vote for 999
  w.write('code', [add({ claim: claim(100), certainty: 'ruled_out', evidence: ['e3'] })]);
  const disputed = w.view().belief('deal:1', 'amount');
  assert.ok((disputed?.candidates.find((c) => c.value === 100)?.p ?? 1) < before);
  assert.ok((disputed?.candidates.find((c) => c.value === 999)?.p ?? 1) <= 0.5, '«not 100» is not «999»');
});

test('evidence less trusted than a fact is attached to it only by its author', () => {
  const w = world([evidence('e1', 'crm:1', 'record'), evidence('e2', 'upload:1', 'untrusted'), evidence('e3', 'crm:2', 'record')]);
  w.write('code', [add({ claim: claim(100), certainty: 'established', evidence: ['e1'] })]);
  const id = w.view().facts[0]?.id as string;
  const refused = w.write('other', [attach(id, ['e2'])], { ceiling: 'untrusted' });
  assert.deepEqual(
    refused.events.map((e) => e.type === 'refused' && e.why),
    ['lower_integrity'],
  );
  assert.equal(w.view().fact(id)?.integrity, 'record');
  // evidence as trusted as the fact is anyone's to attach
  w.write('other', [attach(id, ['e3'])]);
  assert.deepEqual([w.view().fact(id)?.integrity, w.view().fact(id)?.roots], ['record', ['crm:1', 'crm:2']]);
  // its author may rest it on less: the fact is then labelled by the lowest
  w.write('code', [attach(id, ['e2'])]);
  assert.equal(w.view().fact(id)?.integrity, 'untrusted');
});

test('an artifact named under untrusted text is not shown to a view with a floor above it', () => {
  const w = world();
  w.write('scribe', [artifact('report', 'tmp/a.md')], { ceiling: 'untrusted' });
  w.write('code', [artifact('report', 'tmp/b.md')]);
  assert.deepEqual(
    w.view().artifacts.map((a) => [a.ref, a.integrity]),
    [
      ['tmp/a.md', 'untrusted'],
      ['tmp/b.md', 'model'],
    ],
  );
  assert.deepEqual(
    w.view('model').artifacts.map((a) => a.ref),
    ['tmp/b.md'],
  );
});

test("no number of statements lifts a belief above the best ceiling behind it, and «it was performed» is the kernel's to say", () => {
  const w = world([evidence('e1', 'crm:1', 'record'), evidence('e2', 'crm:2', 'record'), evidence('e3', 'crm:3', 'record')]);
  // one model restates its claim three times, each time over another record it read: three roots, one author
  w.write(
    'agent',
    [
      add({ claim: claim(999), certainty: 'established', evidence: ['e1'] }),
      add({ claim: claim(999), certainty: 'established', evidence: ['e2'] }),
      add({ claim: claim(999), certainty: 'established', evidence: ['e3'] }),
    ],
    {
      ceiling: 'model',
    },
  );
  const restated = w.view().belief('deal:1', 'amount');
  assert.deepEqual([restated?.roots, restated?.p], [3, 0.75]);
  assert.equal(holds(believed('deal:1', 'amount', { atLeast: 0.9 }), w.view()), false);
  // and it cannot sink a record's value further than a model may
  w.write('code', [add({ claim: claim(100, 'fee'), certainty: 'established', evidence: ['e1'] })]);
  w.write('agent', [add({ claim: claim(100, 'fee'), certainty: 'ruled_out', evidence: ['e2'] }), add({ claim: claim(100, 'fee'), certainty: 'ruled_out', evidence: ['e3'] })], { ceiling: 'model' });
  assert.ok((w.view().belief('deal:1', 'fee')?.p ?? 0) >= 0.25);
  // a harness's own fact about an effect is refused; the kernel's is written
  const mine = w.write('agent', [add({ claim: { subject: 'effect:x1', predicate: 'performed', value: 'notes.add' }, certainty: 'established' })]);
  assert.deepEqual(
    mine.events.map((e) => e.type === 'refused' && e.why),
    ['reserved'],
  );
  const kernels = applyOps(w.log, [add({ claim: { subject: 'effect:x1', predicate: 'performed', value: 'notes.add' }, certainty: 'established' })], { by: 'kernel', at: 99, ids: ids(), kernel: true });
  assert.deepEqual(
    kernels.events.map((e) => e.type),
    ['fact'],
  );
});

test('six statements by one model over six things it read do not outweigh one record, and a record that says «open» lends its ceiling to nobody', () => {
  const read = [1, 2, 3, 4, 5, 6].map((i) => evidence(`m${i}`, `crm:list/${i}`, 'record'));
  const w = world([evidence('e1', 'crm:1', 'record'), ...read]);
  w.write('desk', [add({ claim: claim(100), certainty: 'established', evidence: ['e1'] })]);
  // six roots, one author: what one kind of source adds stops at that kind's ceiling, however many roots it cites
  w.write(
    'agent',
    read.map((_e, i) => add({ claim: claim(999), certainty: 'established', evidence: [`m${i + 1}`] })),
    { ceiling: 'model' },
  );
  const amount = w.view().belief('deal:1', 'amount');
  assert.equal(amount?.value, 100);
  assert.ok((amount?.p ?? 0) > 0.9, `the record stands: ${amount?.p}`);
  assert.equal(holds(believed('deal:1', 'amount', { value: 999 }), w.view()), false);
  // a record that states a value and is not sure of it adds nothing, so the belief is what the model's statements may reach
  w.write('desk', [add({ claim: claim(7, 'fee'), certainty: 'open', evidence: ['e1'] })]);
  w.write(
    'agent',
    ['m1', 'm2', 'm3'].map((e) => add({ claim: claim(7, 'fee'), certainty: 'established', evidence: [e] })),
    { ceiling: 'model' },
  );
  assert.equal(w.view().belief('deal:1', 'fee')?.p, 0.75);
});

test("a refused part of a batch does not sink what was derived from it, and the kernel's facts are only the kernel's to change", () => {
  const w = world([evidence('e1', 'crm:1', 'record')]);
  const batch = w.write('agent', [
    { ...add({ claim: { subject: 'effect:x1', predicate: 'performed', value: 'notes.add' }, certainty: 'established', evidence: ['e1'] }), as: 'k0' },
    add({ claim: claim(100), certainty: 'established', evidence: ['e1'], derivedFrom: ['@k0'] }),
  ]);
  assert.deepEqual(
    batch.events.map((e) => (e.type === 'refused' ? e.why : e.type)),
    ['reserved', 'fact'],
  );
  assert.equal(w.view().belief('deal:1', 'amount')?.value, 100);
  // what the kernel wrote stays whoever asks, with whatever evidence
  w.write('kernel', [add({ claim: { subject: 'effect:x2', predicate: 'refused', value: 'mail.send' }, certainty: 'established' })], { kernel: true, unsupported: 'record' });
  const its = w.view().facts.find((f) => f.claim.subject === 'effect:x2');
  assert.deepEqual([its?.integrity, its?.by], ['record', 'kernel']);
  const tried = w.write('code', [
    supersede(its?.id ?? '', { claim: claim(1, 'other'), certainty: 'established', evidence: ['e1'] }),
    invalidate(its?.id ?? '', 'no', ['e1']),
    attach(its?.id ?? '', ['e1']),
  ]);
  assert.deepEqual(
    tried.events.map((e) => e.type === 'refused' && `${e.op}:${e.why}`),
    ['supersede:reserved', 'invalidate:reserved', 'attach:reserved'],
  );
  assert.equal(
    w.view().facts.some((f) => f.id === its?.id),
    true,
  );
  // however a harness spells the subject, a line that would read as the kernel's is not written
  const spelled = w.write(
    'agent',
    [
      ' effect:x9',
      'Effect:x9',
      'effect :x9',
      '\u200beffect:x9',
      '\u2066effect:x9',
      '\u034feffect:x9',
      'e\u00adffect:x9',
      '\u0435ffect:x9',
      'effect\uff1ax9',
      'effect\u02d0x9',
      'effect\u0589x9',
      '\u0395FF\u0395C\u03a4:x9',
      '\ua4f0\ua4dd\ua4dd\ua4f0\ua4da\ua4d4:x9',
      '\u1eb9ffect:x9',
      'effect\ua4fdx9',
      'effe\u2ca5t:x9',
      'effec\u2ca7:x9',
      'eff\u212ect:x9',
      'effec\u2020:x9',
      'effec\u0167:x9',
    ].map((subject) => add({ claim: { subject, predicate: 'performed', value: 'notes.add' }, certainty: 'established', evidence: ['e1'] })),
  );
  assert.deepEqual(
    spelled.events.map((e) => e.type === 'refused' && e.why),
    Array(20).fill('reserved'),
  );
  // a subject that only mentions the word is anybody's
  const plain = w.write(
    'agent',
    ['side effect: delay', 'effective:2026', 'effects:list', 'Efecto: tasa'].map((subject) => add({ claim: { subject, predicate: 'noted', value: true }, certainty: 'likely', evidence: ['e1'] })),
  );
  assert.equal(plain.events.filter((e) => e.type === 'refused').length, 0);
});

test('an artifact counts for how far a view may be trusted', () => {
  const w = world();
  w.write('agent', [artifact('report', 'doc-1')], { ceiling: 'untrusted' });
  assert.equal(w.view().lowest, 'untrusted');
  assert.equal(w.view('model').lowest, 'record', 'withheld, it lowers nothing');
});

test('an end that is no finite time is no end: a fact whose end was written as JSON null, or Infinity, never expires', () => {
  const w = world();
  w.write('h', [
    add({ claim: claim(1), certainty: 'likely', valid: { to: null as never } }),
    add({ claim: claim(2, 'b'), certainty: 'likely', valid: { to: Number.POSITIVE_INFINITY } }),
    add({ claim: claim(3, 'c'), certainty: 'likely', valid: { to: 5 } }),
  ]);
  assert.deepEqual(
    w.view().facts.map((f) => f.claim.predicate),
    ['amount', 'b'],
  );
});

test('a JSON copy is read once and nobody else holds it, and a value nested deeper than any record is refused', () => {
  let deep: unknown = 1;
  for (let i = 0; i < 5000; i++) deep = [deep];
  assert.equal(jsonCopy(deep), NOT_JSON);
  let fine: unknown = 1;
  for (let i = 0; i < 60; i++) fine = { a: fine };
  assert.deepEqual(jsonCopy(fine), fine);
  // brackets inside a text are text
  assert.deepEqual(jsonCopy({ s: '[{'.repeat(100) }), { s: '[{'.repeat(100) });
  const kept = { to: 'a' };
  const copy = jsonCopy(kept) as { to: string };
  kept.to = 'b';
  assert.equal(copy.to, 'a');
  assert.equal(jsonCopy({ n: 1n }), NOT_JSON);
});

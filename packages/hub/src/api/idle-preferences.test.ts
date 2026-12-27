// How the owner wants workers managed (ADR-038 B): what counts, what only waits for their tap, and what Fleet proposes from their decisions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '@fleet/memory';
import { WORKER_PREFERENCES, type SessionInfo, type WorkerStep } from '@fleet/protocol';
import { SECOND, world, type World } from './idle.testkit.ts';
import { WorkerPreferences } from '../idle/index.ts';

const DAY = 24 * 3600 * SECOND;
const on = (run: (w: World, p: WorkerPreferences, store: MemoryStore) => void) => () => {
  const w = world(), store = new MemoryStore(':memory:');
  try { w.desk.runs.read(); run(w, new WorkerPreferences(w.hub, store, w.desk.runs), store); } finally { store.close(); w.done(); }
};
/** One of Lysica's, as her tool keeps it once the route let it through. */
const proposes = (p: WorkerPreferences, store: MemoryStore, text: string, replaces: number | null = null) => {
  const checked = p.check({ kind: 'preference', text, author: 'lysica', owners: true, quote: 'so I said', replaces });
  // Straight to the table's own writer: whether Fleet recorded the words is the store's test (api/idle.test.ts asks it).
  (store as unknown as { said: () => string }).said = () => '2027-01-01T00:00:00Z';
  const { fact } = store.remember({ kind: 'preference', subject: 'workers', text, author: 'lysica', source: { kind: 'owner' }, quote: 'so I said', replaces: checked.replaces, taint: 'untrusted' });
  checked.noted(fact.id);
  return fact.id;
};
const texts = (p: WorkerPreferences) => p.standing().map((x) => x.text);

test('one the owner writes counts at once; one of hers counts for nothing until their tap, then as theirs with their words behind it', on((_w, p, store) => {
  p.write('Always review before a PR.');
  const id = proposes(p, store, 'End workers that are done.');
  assert.deepEqual([texts(p), p.offers().map((o) => [o.text, o.from, o.quote])], [['Always review before a PR.'], [['End workers that are done.', 'words', 'so I said']]]);
  p.confirm(String(id));
  assert.deepEqual([p.standing().map((x) => [x.text, x.quote]), p.offers()], [[['End workers that are done.', 'so I said'], ['Always review before a PR.', undefined]], []]);
  assert.equal(store.facts({ subject: 'workers' }).every((f) => f.author === 'owner' && f.integrity === 'principal'), true);
  assert.throws(() => p.confirm(String(id)), /no such preference/, 'the same tap again');
}));

test('hers in the place of one of theirs leaves that one standing until the tap, and turned down it is gone', on((_w, p, store) => {
  const old = p.write('Ask me before you end a worker.').id;
  const first = proposes(p, store, 'End those that are done yourself.', old), second = proposes(p, store, 'End those that are done, and say so.', first);
  assert.deepEqual(p.offers().map((o) => [o.id, o.instead]), [[String(second), 'Ask me before you end a worker.']], 'said anew, it still stands for the owner\'s');
  p.decline(String(second));
  const id = proposes(p, store, 'End them yourself.', old);
  assert.deepEqual([texts(p), p.offers()[0].instead], [['Ask me before you end a worker.'], 'Ask me before you end a worker.']);
  p.decline(String(id));
  assert.deepEqual([texts(p), p.offers()], [['Ask me before you end a worker.'], []]);
  p.confirm(String(proposes(p, store, 'End them yourself.', old)));
  assert.deepEqual(texts(p), ['End them yourself.']);
}));

test('one changed takes the place of the old, one taken back is gone, and the very words she proposed count when they write them', on((_w, p, store) => {
  const a = p.write('Wait for me on Fridays.');
  const b = p.write('Wait for me at weekends.', a.id);
  assert.deepEqual(texts(p), ['Wait for me at weekends.']);
  p.takeBack(b.id);
  assert.deepEqual(texts(p), []);
  assert.throws(() => p.takeBack(b.id), /no such preference/);
  const hers = proposes(p, store, 'Keep the tests green.');
  assert.throws(() => p.takeBack(hers), /no such preference/, 'a proposal is none that counts');
  const old = p.write('Tests may wait.');
  p.write('Keep the tests green.', old.id);
  assert.deepEqual([texts(p), p.offers()], [['Keep the tests green.'], []], 'and the one they changed for them is gone');
}));

test('what is no preference, too long, one too many, or without a quote of theirs is refused', on((_w, p, store) => {
  const check = (over: object) => () => p.check({ kind: 'preference', text: 'x', author: 'lysica', owners: true, quote: 'q', replaces: null, ...over });
  assert.throws(check({ kind: 'note' }), /only preferences/);
  assert.throws(check({ text: 'x'.repeat(WORKER_PREFERENCES.chars + 1) }), /at most 200/);
  assert.throws(check({ owners: false }), /quote the words/);
  assert.throws(check({ quote: null }), /quote the words/);
  for (let i = 0; i < WORKER_PREFERENCES.proposed; i++) proposes(p, store, `proposal number ${i}`);
  assert.throws(check({}), /wait for the owner already/);
  for (let i = 0; i < WORKER_PREFERENCES.standing; i++) p.write(`preference number ${i}`);
  assert.throws(() => p.write('one too many'), /take one back first/);
  p.write('in its place', p.standing()[0].id);
  assert.equal(p.standing().length, WORKER_PREFERENCES.standing);
}));

/** A card of hers about a worker, and the owner's answer to it. */
function decides(w: World, step: WorkerStep, yes: boolean, session = 'w1') {
  w.clock.t += SECOND;
  const card = w.cards.askAsLysica({ what: `Q ${w.clock.t}?`, why: 'PLANTED', options: [{ id: 'yes', label: 'Do it', cost: 'n' }, { id: 'no', label: 'Leave', cost: 'n' }], recommend: 'yes', undo: 'u', worker: { session, step, option: 'yes' } });
  w.answer(card.id, yes ? 'yes' : 'no');
  w.desk.runs.read();
}

test('three decisions the same way running about one step in one domain are proposed in Fleet\'s words, and count only once confirmed', on((w, p) => {
  w.stops('w1');
  decides(w, 'end', true);
  decides(w, 'end', false);
  decides(w, 'end', true);
  decides(w, 'end', true);
  assert.deepEqual(p.offers(), [], 'two running');
  w.hub.domains.brief = () => [{ id: 'bakery', name: 'The bakery' }];
  w.stops('other', { domain: 'bakery' } as Partial<SessionInfo>);
  decides(w, 'end', true, 'other');
  decides(w, 'go-on', true);
  assert.deepEqual(p.offers(), [], 'another domain, and another step');
  decides(w, 'end', true);
  assert.deepEqual([p.offers().map((o) => [o.text, o.from]), texts(p)], [[['Workers in no domain: end one that is done without asking me first, where you may.', 'decisions']], []]);
  p.confirm(p.offers()[0].id);
  assert.deepEqual([texts(p).length, p.offers()], [1, []]);
  for (let i = 0; i < 3; i++) decides(w, 'end', false);
  assert.equal(p.offers()[0].instead, texts(p)[0], 'they decide otherwise now');
  p.confirm(p.offers()[0].id);
  assert.deepEqual(texts(p), ['Workers in no domain: ask me before you end one.']);
  for (let i = 0; i < 2; i++) decides(w, 'end', true, 'other');
  assert.deepEqual(p.offers().map((o) => o.text), ['Workers in The bakery: end one that is done without asking me first, where you may.']);
  w.hub.domains.brief = () => [];
  assert.deepEqual(p.offers(), [], 'a domain the owner has no more: what they decided there is said of no other');
}));

test('«Not now» holds for thirty days', on((w, p) => {
  w.stops('w1');
  for (let i = 0; i < 3; i++) decides(w, 'leave', true);
  p.decline(p.offers()[0].id);
  for (let i = 0; i < 4; i++) decides(w, 'leave', true);
  assert.deepEqual(p.offers(), []);
  w.clock.t += 31 * DAY;
  assert.equal(p.offers().length, 1);
  p.decline(p.offers()[0].id);
  decides(w, 'leave', false);
  for (let i = 0; i < 3; i++) decides(w, 'leave', true);
  assert.deepEqual(p.offers(), [], 'nor after they once decided otherwise');
}));

test('suggestions they accept or dismiss count for having one go on, and starting again one she ended for ending; what a worker says never does', on((w, p) => {
  w.stops('w1');
  const said = (kind: string, actor: 'human' | 'supervisor') => { w.log(kind, 'w1', actor); w.desk.runs.read(); };
  for (let i = 0; i < 3; i++) said('audit.suggestion.accept', 'human');
  assert.deepEqual(p.offers().map((o) => o.text), ['Workers: have one that stands still go on without asking me first.']);
  for (let i = 0; i < 3; i++) said('audit.suggestion.dismiss', 'human');
  assert.deepEqual(p.offers().map((o) => o.text), ['Workers: ask me before you have one that stands still go on.']);
  for (let i = 0; i < 3; i++) { said('audit.kill', 'supervisor'); said('audit.start-again', 'human'); }
  assert.ok(p.offers().some((o) => o.text === 'Workers: ask me before you end one.'));
  for (let i = 0; i < 3; i++) { said('audit.kill', 'human'); said('audit.start-again', 'human'); }
  assert.equal(p.offers().length, 2, 'one they ended themselves says nothing');
}));

test('a preference changed to the words Lysica proposed for it is kept, in its place, once', on((_w, p, store) => {
  const old = p.write('Ask me first.').id;
  proposes(p, store, 'End them yourself.', old);
  p.write('End them yourself.', old);
  assert.deepEqual([texts(p), p.offers()], [['End them yourself.'], []]);
  const again = p.standing()[0].id, hers = proposes(p, store, 'End those that are done.', again);
  p.write('Ask me before you end one of mine.', again);
  assert.equal(p.offers()[0].instead, 'Ask me before you end one of mine.', 'said anew by the owner, it is what the proposal would replace');
  p.confirm(String(hers));
  assert.deepEqual(texts(p), ['End those that are done.']);
}));

test('the same words kept from before this list, as a note, become a preference that counts', on((_w, p, store) => {
  store.remember({ kind: 'note', subject: 'workers', text: 'Keep the tests green.', author: 'owner', source: 'page' });
  const old = p.write('Tests may wait.').id;
  p.write('Keep the tests green.', old);
  assert.deepEqual(texts(p), ['Keep the tests green.']);
}));

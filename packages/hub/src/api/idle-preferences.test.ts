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
/** The owner's tap on one, as their page has it drawn now. */
const read = (p: WorkerPreferences, id: string | number) => p.offers().find((o) => o.id === String(id)) ?? {};
const takes = (p: WorkerPreferences, id: string | number) => p.confirm(String(id), read(p, id));
const declines = (p: WorkerPreferences, id: string | number) => p.decline(String(id), read(p, id));

test('one the owner writes counts at once; one of hers counts for nothing until their tap, then as theirs with their words behind it', on((_w, p, store) => {
  p.write('Always review before a PR.');
  const id = proposes(p, store, 'End workers that are done.');
  assert.deepEqual([texts(p), p.offers().map((o) => [o.text, o.from, o.quote])], [['Always review before a PR.'], [['End workers that are done.', 'words', 'so I said']]]);
  takes(p, id);
  assert.deepEqual([p.standing().map((x) => [x.text, x.quote]), p.offers()], [[['End workers that are done.', 'so I said'], ['Always review before a PR.', undefined]], []]);
  assert.equal(store.facts({ subject: 'workers' }).every((f) => f.author === 'owner' && f.integrity === 'principal'), true);
  assert.throws(() => takes(p, id), /no such preference/, 'the same tap again');
}));

test('hers in the place of one of theirs leaves that one standing until the tap, and turned down it is gone', on((_w, p, store) => {
  const old = p.write('Ask me before you end a worker.').fact.id;
  const first = proposes(p, store, 'End those that are done yourself.', old), second = proposes(p, store, 'End those that are done, and say so.', first);
  assert.deepEqual(p.offers().map((o) => [o.id, o.instead]), [[String(second), 'Ask me before you end a worker.']], 'said anew, it still stands for the owner\'s');
  declines(p, second);
  const id = proposes(p, store, 'End them yourself.', old);
  assert.deepEqual([texts(p), p.offers()[0].instead], [['Ask me before you end a worker.'], 'Ask me before you end a worker.']);
  declines(p, id);
  assert.deepEqual([texts(p), p.offers()], [['Ask me before you end a worker.'], []]);
  assert.equal(takes(p, proposes(p, store, 'End them yourself.', old)).gone, old);
  assert.deepEqual(texts(p), ['End them yourself.']);
}));

test('one changed takes the place of the old, one taken back is gone, and the very words she proposed count when they write them', on((_w, p, store) => {
  const a = p.write('Wait for me on Fridays.').fact, { fact: b, gone } = p.write('Wait for me at weekends.', a.id);
  assert.deepEqual([texts(p), gone], [['Wait for me at weekends.'], a.id]);
  p.takeBack(b.id);
  assert.deepEqual(texts(p), []);
  assert.throws(() => p.takeBack(b.id), /no such preference/);
  const hers = proposes(p, store, 'Keep the tests green.');
  assert.throws(() => p.takeBack(hers), /no such preference/, 'a proposal is none that counts');
  const old = p.write('Tests may wait.').fact;
  assert.equal(p.write('Keep the tests green.', old.id).gone, old.id);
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

/** One of hers: started with her credential. */
const hers = (w: World, id: string, over: Partial<SessionInfo> = {}) => { w.log('audit.spawn', id, 'supervisor'); return w.stops(id, over); };
const STILL_ASKS = 'still ask me for money, messages, logins and what cannot be undone';
/** A card of hers about a worker, and the owner's answer to it. */
function decides(w: World, step: WorkerStep, yes: boolean, session = 'w1', guarded = false) {
  w.clock.t += SECOND;
  const card = w.cards.askAsLysica({ what: `Q ${w.clock.t}?`, why: 'PLANTED', options: [{ id: 'yes', label: 'Do it', cost: 'n' }, { id: 'no', label: 'Leave', cost: 'n' }], recommend: 'yes', undo: 'u', worker: { session, step, option: 'yes' } }, guarded);
  w.answer(card.id, yes ? 'yes' : 'no');
  w.desk.runs.read();
}

test('three decisions the same way running about one step in one domain are proposed in Fleet\'s words, and count only once confirmed', on((w, p) => {
  hers(w, 'w1');
  decides(w, 'end', true);
  decides(w, 'end', false);
  decides(w, 'end', true);
  decides(w, 'end', true);
  assert.deepEqual(p.offers(), [], 'two running');
  w.hub.domains.brief = () => [{ id: 'bakery', name: 'The bakery' }];
  hers(w, 'other', { domain: 'bakery' } as Partial<SessionInfo>);
  decides(w, 'end', true, 'other');
  decides(w, 'go-on', true);
  assert.deepEqual(p.offers(), [], 'another domain, and another step');
  decides(w, 'end', true);
  assert.deepEqual([p.offers().map((o) => [o.text, o.from]), texts(p)], [[['Workers in no domain: end one you started once it is done, without asking me first; any other takes my yes on a card, or a rule.', 'decisions']], []]);
  takes(p, p.offers()[0].id);
  assert.deepEqual([texts(p).length, p.offers()], [1, []]);
  for (let i = 0; i < 3; i++) decides(w, 'end', false);
  assert.equal(p.offers()[0].instead, texts(p)[0], 'they decide otherwise now');
  takes(p, p.offers()[0].id);
  assert.deepEqual(texts(p), ['Workers in no domain: ask me before you end one.']);
  for (let i = 0; i < 2; i++) decides(w, 'end', true, 'other');
  assert.deepEqual(p.offers().map((o) => o.text), ['Workers in The bakery: end one you started once it is done, without asking me first; any other takes my yes on a card, or a rule.']);
  w.hub.domains.brief = () => [];
  assert.deepEqual(p.offers(), [], 'a domain the owner has no more: what they decided there is said of no other');
}));

test('«Not now» holds for thirty days', on((w, p) => {
  w.stops('w1');
  for (let i = 0; i < 3; i++) decides(w, 'leave', true);
  declines(p, p.offers()[0].id);
  for (let i = 0; i < 4; i++) decides(w, 'leave', true);
  assert.deepEqual(p.offers(), []);
  w.clock.t += 31 * DAY;
  assert.equal(p.offers().length, 1);
  declines(p, p.offers()[0].id);
  decides(w, 'leave', false);
  for (let i = 0; i < 3; i++) decides(w, 'leave', true);
  assert.deepEqual(p.offers(), [], 'nor after they once decided otherwise');
}));

test('suggestions they accept or dismiss count for having one go on, and starting again one she ended for ending; what a worker says never does', on((w, p) => {
  w.stops('w1');
  const said = (kind: string, actor: 'human' | 'supervisor' | 'system') => { w.log(kind, 'w1', actor); w.desk.runs.read(); };
  // One that did not reach its worker waits for the same tap again: only what did is a decision.
  for (let i = 0; i < 3; i++) { said('audit.suggestion.accept', 'human'); said('audit.suggestion.undelivered', 'system'); }
  assert.deepEqual(p.offers(), []);
  for (let i = 0; i < 3; i++) { said('audit.suggestion.accept', 'human'); said('audit.suggestion.delivered', 'system'); }
  assert.deepEqual(p.offers().map((o) => o.text), [`Workers: have one go on with its task without asking me first; ${STILL_ASKS}.`]);
  for (let i = 0; i < 3; i++) said('audit.suggestion.dismiss', 'human');
  assert.deepEqual(p.offers().map((o) => o.text), ['Workers: ask me before you have one that stands still go on.']);
  for (let i = 0; i < 3; i++) { said('audit.kill', 'supervisor'); said('audit.start-again', 'human'); }
  assert.ok(p.offers().some((o) => o.text === 'Workers: ask me before you end one.'));
  for (let i = 0; i < 3; i++) { said('audit.kill', 'human'); said('audit.start-again', 'human'); }
  assert.equal(p.offers().length, 2, 'one they ended themselves says nothing');
}));

test('a preference changed to the words Lysica proposed for it is kept, in its place, once', on((_w, p, store) => {
  const old = p.write('Ask me first.').fact.id;
  proposes(p, store, 'End them yourself.', old);
  p.write('End them yourself.', old);
  assert.deepEqual([texts(p), p.offers()], [['End them yourself.'], []]);
  const again = p.standing()[0].id, other = proposes(p, store, 'End those that are done.', again);
  p.write('Ask me before you end one of mine.', again);
  assert.equal(p.offers()[0].instead, 'Ask me before you end one of mine.', 'said anew by the owner, it is what the proposal would replace');
  takes(p, other);
  assert.deepEqual(texts(p), ['End those that are done.']);
}));

test('the same words kept from before this list, as a note, become a preference that counts', on((_w, p, store) => {
  store.remember({ kind: 'note', subject: 'workers', text: 'Keep the tests green.', author: 'owner', source: 'page' });
  const old = p.write('Tests may wait.').fact.id;
  p.write('Keep the tests green.', old);
  assert.deepEqual(texts(p), ['Keep the tests green.']);
}));

test('a tap counts for what the owner read: where the offer would take another of theirs away by now, or says something else, it is refused and nothing changes', on((w, p, store) => {
  const [a, b] = ['Ask me before you end a worker.', 'Never work at night.'].map((t) => p.write(t).fact.id);
  const id = proposes(p, store, 'End those that are done yourself.', a), drawn = read(p, id);
  assert.equal(proposes(p, store, 'End those that are done yourself.', b), id, 'the same proposal, for another of theirs');
  assert.throws(() => p.confirm(String(id), drawn), /reads otherwise now/);
  assert.throws(() => p.decline(String(id), drawn), /reads otherwise now/);
  assert.throws(() => p.confirm(String(id), {}), /reads otherwise now/, 'and one that says not what was read');
  assert.deepEqual([texts(p).length, p.offers()[0].instead], [2, 'Never work at night.']);
  assert.equal(takes(p, id).gone, b);
  assert.deepEqual(texts(p), ['End those that are done yourself.', 'Ask me before you end a worker.']);
  // What Fleet proposes from their decisions turns with them, under the same id.
  w.stops('w1');
  for (let i = 0; i < 3; i++) decides(w, 'leave', true);
  const was = p.offers()[0];
  for (let i = 0; i < 3; i++) decides(w, 'leave', false);
  assert.equal(p.offers()[0].id, was.id);
  assert.throws(() => p.confirm(was.id, was), /reads otherwise now/);
}));

test('the words she proposed, written by the owner themselves, take away none of theirs they did not name', on((_w, p, store) => {
  const old = p.write('Ask me before you end a worker.').fact.id;
  proposes(p, store, 'Never work at night.', old);
  assert.equal(p.write('Never work at night.').gone, null);
  assert.deepEqual([texts(p), p.offers()], [['Never work at night.', 'Ask me before you end a worker.'], []]);
}));

test('a yes to what no rule may cover counts towards no preference, whichever step its card names, and ends a run of noes', on((w, p) => {
  hers(w, 'w1');
  for (const step of ['answer', 'go-on', 'end', 'handoff'] as const) for (let i = 0; i < 4; i++) decides(w, step, true, 'w1', true);
  assert.deepEqual(p.offers(), []);
  for (let i = 0; i < 2; i++) decides(w, 'answer', false);
  decides(w, 'answer', true, 'w1', true);
  decides(w, 'answer', false);
  assert.deepEqual(p.offers(), [], 'they said yes in between');
}));

test('a yes to a permission question counts for nothing, also on a card that names no act; each no counts, also to what no rule may cover', on((w, p) => {
  hers(w, 'w1');
  for (let i = 0; i < 6; i++) decides(w, 'answer', true);
  assert.deepEqual([p.offers(), w.hub.db.state('idle.decided', (v) => v as { times: number }).get('answer.default')?.times], [[], 0]);
  for (let i = 0; i < 3; i++) decides(w, 'answer', false, 'w1', i > 0);
  assert.deepEqual(p.offers().map((o) => o.text), ['Workers: ask me before you answer a permission question.']);
}));

test('a card for another step that names no act counts, whatever was asked on it, and so the words proposed say what still takes the owner', on((w, p) => {
  hers(w, 'w1');
  for (let i = 0; i < 3; i++) decides(w, 'go-on', true);
  assert.deepEqual(p.offers().map((o) => o.text), [`Workers: have one go on with its task without asking me first; ${STILL_ASKS}.`]);
}));

/** As a release before this wrote it: it says nothing of the act. */
const older = (w: World, id: string): string => { w.hub.db.state('cards', (v) => v as { card: { guarded?: boolean } }).update(id, (k) => { if (!k) return k; const { guarded: _none, ...card } = k.card; return { ...k, card }; }); return id; };

test('the count began anew with this release: nothing the first one counted is proposed, nor does a yes to a card of that one count, also where Fleet went back to it for a while', () => {
  const w = world(), store = new MemoryStore(':memory:');
  try {
    hers(w, 'w1');
    // As 47c6d92c wrote it after three yeses.
    w.hub.db.state('idle.decisions', (v) => v).set('go-on.default', { step: 'go-on', domain: 'default', yes: true, times: 3 });
    w.hub.db.setSetting('idle.decisionsSeen', '0');
    const p = new WorkerPreferences(w.hub, store, w.desk.runs);
    const asks = (n: number) => w.cards.askAsLysica({ what: `Q ${n}?`, why: 'w', options: [{ id: 'yes', label: 'Do it', cost: 'n' }, { id: 'no', label: 'Leave', cost: 'n' }], recommend: 'yes', undo: 'u', worker: { session: 'w1', step: 'go-on', option: 'yes' } }).id;
    const before = [1, 2, 3].map((n) => older(w, asks(n)));
    w.clock.t += SECOND;
    w.desk.runs.read();
    for (const id of before) w.answer(id, 'yes');
    w.desk.runs.read();
    assert.deepEqual(p.offers(), []);
    w.clock.t += SECOND;
    for (const id of [4, 5, 6].map((n) => older(w, asks(n)))) w.answer(id, 'yes');
    w.desk.runs.read();
    assert.deepEqual(p.offers(), [], 'made after the count began');
    for (let i = 0; i < 3; i++) decides(w, 'go-on', true);
    assert.equal(p.offers().length, 1);
  } finally { store.close(); w.done(); }
});

test('a yes to ending a worker she did not start counts towards no preference: it takes the owner\'s yes each time, or a rule with its limits', on((w, p) => {
  w.stops('tasks');
  w.log('audit.spawn', 'mine', 'human');
  w.stops('mine');
  for (let i = 0; i < 3; i++) { decides(w, 'end', true, 'tasks'); decides(w, 'end', true, 'mine'); }
  assert.deepEqual(p.offers(), []);
  for (let i = 0; i < 3; i++) decides(w, 'end', false, 'mine');
  assert.deepEqual(p.offers().map((o) => o.text), ['Workers: ask me before you end one.']);
}));

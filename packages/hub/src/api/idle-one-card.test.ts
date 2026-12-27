// One question about one worker (ADR-042): while a card of Lysica's that names a worker waits, the hub asks no question of its own about that worker, and takes one
// back that it had asked. On a real hub's file with a clock of the test's own, through the ports as the hub binds them (rule-ports.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpError } from '../errors.ts';
import { cardOf, HOUR, MIN, on, SECOND, spent, world, type World } from './idle.testkit.ts';
import { until } from './world.testkit.ts';

const DAY = 24 * HOUR;
const askedOf = (w: World) => w.events('idle.asked').length;
const record = (w: World, id: string) => w.hub.db.state('idle.workers', (v) => v as { card?: { id: string } }).get(id);
const card = (what: string, days = 20, w?: World) => ({
  what, why: 'w', options: [{ id: 'end', label: 'End it', cost: 'n' }, { id: 'keep', label: 'Keep it', cost: 'n' }], recommend: 'end', undo: 'u',
  ...(w ? { until: new Date(w.clock.t + days * DAY).toISOString() } : {}),
});
/** A card of hers about what becomes of one worker, as her tool hands it in. */
const hers = (w: World, session: string, days = 20) => w.cards.askAsLysica({ ...card(`End «${session}» for good?`, days, w), worker: { session, step: 'end', option: 'end' } });
/** What a page is sent of the hub's question `fleets` and of any other card, in the order it is sent. */
const pages = (w: World, fleets: string): string[] => {
  const sent: string[] = [], broadcast = w.hub['broadcast'].bind(w.hub);
  w.hub.browserChannel(() => ({ t: 'cards', cards: [] }));
  w.hub['broadcast'] = ((m: { t: string; card?: { id: string; state: string } }) => { if (m.t === 'card') sent.push(`${m.card!.id === fleets ? 'the hub\'s' : 'hers'} ${m.card!.state}`); broadcast(m as never); }) as never;
  return sent;
};
/** She has heard how her card ended, as her computer would tell her. */
const heard = (w: World, id: string) => w.hub.db.state('cards', (v) => v as { card: { told?: string } }).update(id, (k) => k && { ...k, card: { ...k.card, told: 'told' } });

test('ADR-042: while a card of hers that names a worker waits, however long, the owner is asked no second question about it; she is told of it again after a day, as before', on(async (w) => {
  w.stops('a');
  hers(w, 'a');
  await w.pass(DAY - HOUR, 5 * MIN);
  assert.equal(w.notes.length, 0, 'for a day she is not told of it');
  await w.pass(3 * DAY, 5 * MIN);
  assert.ok(w.notes.length >= 2, 'then she is, twice, and nothing came of it');
  assert.deepEqual([w.asked().length, askedOf(w), w.desk.list()[0].quiet], [0, 0, 'card'], 'which is when the hub would ask: her card is that question');
}));

test('ADR-042: that silence ends with her card: answered, the owner\'s answer is their word there, and where the worker still stands still after it the hub asks as it always did', on(async (w) => {
  w.stops('a');
  const asked = hers(w, 'a');
  await w.pass(2 * DAY, 5 * MIN);
  assert.equal(w.asked().length, 0);
  w.answer(asked.id, 'keep');
  heard(w, asked.id);
  await w.pass(20 * MIN);
  assert.equal(w.asked().length, 0, 'not right after their answer');
  await w.pass(2 * HOUR);
  assert.ok(cardOf(w, 'a'), 'after its usual wait');
}));

test('ADR-042: a card of hers that nobody answered in time hushes nothing more, also where the hub was replaced meanwhile and she has not heard of its end: the worker that still stands still is asked about', on(async (w) => {
  w.stops('a');
  const asked = hers(w, 'a', 3);
  await w.pass(2 * DAY, 5 * MIN);
  assert.deepEqual([w.asked().length, askedOf(w)], [0, 0]);
  const b = w.restart();
  try {
    await b.pass(12 * HOUR, 5 * MIN);
    assert.deepEqual([b.asked().length, b.cards.find(asked.id)?.state], [0, 'open'], 'the hub that took over keeps to it');
    b.clock.t += 13 * HOUR;
    b.note = async () => ({ accepted: false }); // her computer takes no note now: she is not told that it ended
    b.cards.tick();
    await b.pass(MIN);
    assert.deepEqual([b.cards.find(asked.id)?.state, b.cards.find(asked.id)?.told], ['expired', 'waiting']);
    assert.ok(cardOf(b, 'a'), 'at the next look');
  } finally { b.close(); }
}));

test('ADR-042: where the hub asked first and she then asks about that worker, the hub takes its own question back in that step and asks none while hers waits; once hers is answered it asks as it always did', on(async (w) => {
  await spent(w, 'a');
  const fleets = cardOf(w, 'a').id, before = askedOf(w), sent = pages(w, fleets);
  const asked = hers(w, 'a');
  // No look by the clock in between: a page is sent the end of the one before it is sent the other, and never holds both.
  assert.deepEqual(sent, ['the hub\'s withdrawn', 'hers open']);
  assert.deepEqual([w.cards.find(fleets)?.withdrawn?.why, w.cards.find(asked.id)?.state, record(w, 'a')?.card], ['another card asks you about it', 'open', undefined]);
  assert.throws(() => w.answer(fleets, 'end'), (e) => e instanceof HttpError && e.status === 409, 'a tap that was on its way to the hub\'s is refused: nothing is ended by it');
  await w.pass(3 * DAY, 5 * MIN);
  assert.deepEqual([w.asked().length, askedOf(w) - before, w.stopped], [0, 0, []]);
  // As with any question that was taken back, new work of hers since it was asked is news to her again: she is told of its next stop.
  const told = w.notes.length;
  w.log('audit.prompt', 'a', 'supervisor');
  w.clock.t += SECOND;
  w.stops('a');
  await w.pass(5 * MIN);
  assert.equal(w.notes.length - told, 1);
  w.answer(asked.id, 'keep');
  await w.pass(3 * HOUR);
  assert.notEqual(cardOf(w, 'a')?.id ?? fleets, fleets, 'a new question of the hub\'s, after its usual wait');
}));

test('ADR-042: a question of the hub\'s that the owner answered is theirs: a card of hers about that worker takes nothing of their «End it» back', on(async (w) => {
  await spent(w, 'a');
  const fleets = cardOf(w, 'a').id;
  w.works('a');
  w.answer(fleets, 'end');
  await w.pass(MIN);
  assert.deepEqual([w.stopped, record(w, 'a')?.card?.id], [[], fleets], 'it is at work by itself: its end waits');
  hers(w, 'a');
  assert.equal(record(w, 'a')?.card?.id, fleets);
  w.session({ ...w.hub.sessions.get('a')!, state: 'idle' });
  await w.pass(MIN);
  assert.deepEqual(w.stopped, ['a']);
}));

test('ADR-042: her card is made while a look is under way, her computer still typing a note: the hub takes its own question back in that very step all the same, before a page is sent hers', on(async (w) => {
  await spent(w, 'a');
  const fleets = cardOf(w, 'a').id, sent = pages(w, fleets), note = w.note;
  w.stops('b');
  await w.pass(5 * SECOND);
  let typed = () => {};
  w.note = (text) => new Promise((done) => { typed = () => { void note(text).then(done); }; });
  w.clock.t += 2 * MIN;
  const notes = w.notes.length, look = w.desk.tick();
  await until('her computer to be typing a note about the other', () => w.notes.length > notes);
  const asked = hers(w, 'a');
  assert.deepEqual([sent, w.cards.find(fleets)?.state, w.cards.find(asked.id)?.state, record(w, 'a')?.card], [['the hub\'s withdrawn', 'hers open'], 'withdrawn', 'open', undefined]);
  typed();
  await look;
  assert.deepEqual([record(w, 'a')?.card, w.asked().length], [undefined, 0], 'and the look that was under way puts nothing back');
}));

test('ADR-042: what goes wrong as the hub takes its own question back never fails her card: she has asked, and the next look takes the hub\'s back', async (t) => {
  const w = world();
  try {
    await spent(w, 'a');
    const fleets = cardOf(w, 'a').id, takeBack = w.cards.takeBack.bind(w.cards), logged = t.mock.method(console, 'error', () => {});
    w.cards.takeBack = () => { throw new Error('the file is busy'); };
    const asked = hers(w, 'a');
    assert.deepEqual([w.cards.find(asked.id)?.state, w.cards.find(fleets)?.state, logged.mock.callCount()], ['open', 'open', 1]);
    w.cards.takeBack = takeBack;
    await w.pass(5 * SECOND);
    assert.deepEqual([w.cards.find(fleets)?.withdrawn?.why, record(w, 'a')?.card], ['another card asks you about it', undefined]);
  } finally { w.done(); }
});

test('ADR-042: only a card made with her credential that names the worker in `worker` stands for the hub\'s question: one about another worker, one that names none, and one the owner\'s credential made leave it standing', on(async (w) => {
  await spent(w, 'a');
  w.stops('b');
  const fleets = cardOf(w, 'a').id;
  hers(w, 'b');
  w.cards.askAsLysica(card('What of «a», in words alone?', 20, w));
  w.cards.ask({ ...card('May «b» go on with «a»?', 20, w), worker: { session: 'a', step: 'end', option: 'end' } }, 'human', 'b');
  await w.pass(10 * MIN);
  assert.deepEqual([w.cards.find(fleets)?.state, record(w, 'a')?.card?.id], ['open', fleets]);
}));

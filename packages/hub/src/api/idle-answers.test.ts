// What becomes of the owner's answer about a worker that stands still (ADR-038): «Leave it there» and «End it», on a real hub's file with a clock of the test's own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOUR, MIN, on, SECOND, type World } from './idle.testkit.ts';

const answered = async (w: World, id: string, option: string) => { w.stops(id); await w.pass(25 * MIN); w.answer(w.asked().find((c) => c.what.includes(`«${id}»`))!.id, option); };

test('one that was left is told of at none of its later stops, whatever ends its turns', on(async (w) => {
  await answered(w, 'a', 'leave');
  await w.pass(10 * SECOND);
  const told = w.notes.length;
  for (let i = 0; i < 3; i++) { w.stops('a'); await w.pass(30 * MIN); }
  assert.deepEqual([w.notes.length - told, w.asked().length, w.desk.staysPut('a')], [0, 0, true]);
}));

test('what the owner types right after «Leave it there» takes it back, also where they had typed just before it', on(async (w) => {
  w.stops('a');
  await w.pass(25 * MIN);
  w.hub.bus.emit('typed', 'a', 'x');
  w.clock.t += 5 * SECOND;
  w.answer(w.asked()[0].id, 'leave');
  await w.pass(5 * SECOND);
  w.hub.bus.emit('typed', 'a', 'go on');
  const told = w.notes.length;
  w.stops('a');
  await w.pass(40 * MIN);
  assert.deepEqual([w.desk.staysPut('a'), w.notes.length > told], [false, true]);
}));

test('an «End it» that could not be done takes an earlier «Leave it there» with it, and no stop is written that was not sent', on(async (w) => {
  await answered(w, 'a', 'leave');
  await w.pass(10 * SECOND);
  // An older answer still on the record as the next is given.
  const kept = w.hub.db.state('idle.workers', (v) => v as { stays?: true; card?: object });
  assert.equal(kept.get('a')?.stays, true);
  const card = w.cards.ask({ what: 'q', why: 'w', options: [{ id: 'end', label: 'E', cost: 'n' }, { id: 'leave', label: 'L', cost: 'n' }], recommend: 'end', undo: 'u' }, 'system');
  kept.update('a', (k) => k && { ...k, card: { id: card.id, stop: (k as { silent?: string }).silent } });
  w.answer(card.id, 'end');
  w.session({ ...w.hub.sessions.get('a')!, state: 'limited' });
  await w.pass(10 * SECOND);
  assert.deepEqual([kept.get('a')?.stays, w.events('audit.kill').length, w.events('idle.not-ended').length, w.stopped], [undefined, 0, 1, []]);
}));

test('one on its way to another account by hand is not ended meanwhile, and not at all where the owner moved it after their answer', on(async (w) => {
  await answered(w, 'a', 'end');
  w.log('audit.handoff', 'a', 'supervisor');
  await w.pass(MIN);
  assert.deepEqual(w.stopped, []);
  await w.pass(2 * MIN);
  assert.deepEqual(w.stopped, ['a']);
  await answered(w, 'b', 'end');
  w.clock.t += SECOND;
  w.log('audit.handoff', 'b', 'human');
  await w.pass(15 * MIN);
  assert.deepEqual(w.stopped, ['a']);
}));

test('a hub that died before the outcome of an «End it» was known has the next one do it', on(async (w) => {
  await answered(w, 'a', 'end');
  const rpc = w.hub['links'].rpc;
  let sent = 0;
  w.hub['links'].rpc = (async (...a: Parameters<typeof rpc>) => { if (a[1] === 'session.kill') { sent++; return new Promise(() => {}); } return rpc.apply(w.hub['links'], a); }) as never;
  void w.desk.tick();
  await new Promise((r) => { setImmediate(r); });
  const kept = w.hub.db.state('idle.workers', (v) => v as { card?: object });
  assert.deepEqual([sent, !!kept.get('a')?.card], [1, true]);
}));

test('one the owner interrupted is theirs for half an hour, and a prompt of hers that was refused is no word there', on(async (w) => {
  w.stops('a');
  w.log('audit.prompt', 'a', 'supervisor');
  w.clock.t += SECOND;
  w.log('audit.interrupt', 'a', 'human');
  w.stops('b');
  w.log('audit.prompt', 'b', 'human');
  w.clock.t += SECOND;
  w.log('audit.prompt', 'b', 'supervisor', { refused: 'somebody else\'s words stand there' });
  await w.pass(28 * MIN);
  assert.equal(w.notes.length, 0);
  await w.pass(4 * MIN);
  assert.ok(w.notes.length > 0);
}));

test('one that was left and then given new work by Lysica is told of again; no rule ends it all the same', on(async (w) => {
  await answered(w, 'a', 'leave');
  await w.pass(HOUR);
  const told = w.notes.length;
  w.log('audit.prompt', 'a', 'supervisor');
  w.stops('a');
  await w.pass(5 * MIN);
  assert.deepEqual([w.notes.length - told, w.desk.staysPut('a')], [1, true]);
  await w.pass(HOUR);
  assert.deepEqual([w.notes.length - told <= 2, w.asked().length], [true, 1], 'and the owner is asked again, once');
}));

test('one that was left, had new work of hers and whose question nobody answers is asked about once, not each time that ends', on(async (w) => {
  await answered(w, 'a', 'leave');
  await w.pass(HOUR);
  w.log('audit.prompt', 'a', 'supervisor');
  w.stops('a');
  const told = w.notes.length, asked = () => w.events('idle.asked').length;
  for (let i = 0; i < 30 * 24; i++) { await w.pass(HOUR, 10 * MIN); w.cards.tick(); }
  assert.deepEqual([asked(), w.asked().length, w.notes.length - told <= 2, w.desk.staysPut('a')], [2, 0, true, true]);
}));

test('a first note of it that she never took is told again before the owner is asked', on(async (w) => {
  await answered(w, 'a', 'leave');
  const kept = w.hub.db.state('idle.workers', (v) => v as { rounds: number });
  await w.pass(10 * SECOND);
  kept.update('a', (k) => k && { ...k, rounds: 5 });
  w.log('audit.prompt', 'a', 'supervisor');
  w.stops('a');
  const note = w.note, told = w.notes.length;
  w.note = async () => ({ accepted: true });
  await w.pass(3 * MIN);
  assert.equal(w.asked().length, 0);
  w.note = note;
  await w.pass(20 * MIN);
  assert.ok(w.notes.length - told >= 2);
}));

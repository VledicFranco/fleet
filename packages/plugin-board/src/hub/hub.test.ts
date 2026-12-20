// The board against the kit's stand-in for the hub: what Lysica pins, replaces and takes off, and the suite every plugin
// passes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertCards, fakeHost, pluginSuite } from '@fleet/plugin-kit/testing';
import { waiting } from '@fleet/plugin-kit';
import board from './index.ts';

type Data = NonNullable<Parameters<typeof board.cards>[0][number]['data']>;
const host = () => fakeHost<object, Data>({ config: {}, hosts: [], instance: 'board', title: 'Board' });
const draw = (h: ReturnType<typeof host>) => assertCards(board, board.cards([h.ctx], { now: h.ctx.now(), zone: 'UTC' }), ['board']);
const pin = (h: ReturnType<typeof host>, input: Record<string, unknown>) => board.tools!.pin.run([h.ctx], board.tools!.pin.input.parse(input));

pluginSuite({
  plugin: board, config: {}, secrets: {}, outside: [], sample: { cards: [] },
  toolInputs: { pin: { id: 'trip', title: 'Trip', items: [{ title: 'Book the train' }] }, unpin: { id: 'trip' } },
});

test('a card she pins is drawn, replaced under the same id and taken off', async () => {
  const h = host();
  await board.refresh!(h.ctx);
  assert.deepEqual(draw(h), []);
  pin(h, { id: 'trip', title: 'The trip', text: 'Two nights.', stats: [{ label: 'Cost', value: 420 }], progress: { label: 'Booked', percent: 50 }, state: 'working' });
  assert.equal(draw(h)[0].tone, 'working');
  h.clock.now = new Date('2026-12-19T11:00:00Z');
  const again = await pin(h, { id: 'trip', title: 'The trip, again' });
  assert.deepEqual(again.facts, { pinned: true, id: 'trip', replaced: true, until: null });
  const [card, ...more] = draw(h);
  assert.equal(more.length, 0);
  assert.equal(card.title, 'The trip, again');
  assert.equal(card.at, '2026-12-19T11:00:00.000Z', 'as old as her last word, not as the last refresh');
  assert.deepEqual((await board.tools!.unpin.run([h.ctx], { id: 'trip' })).facts, { removed: true });
  assert.deepEqual(draw(h), []);
});

test('what waits for the owner is a line of the card, and the card says so', () => {
  const h = host();
  pin(h, { id: 'trip', title: 'The trip', items: [{ title: 'Choose a hotel', needsOwner: true, link: 'https://hotels.example/a' }, { title: 'Train booked' }] });
  const [card] = draw(h);
  assert.equal(card.tone, 'needs-you');
  assert.deepEqual(waiting(card).map((i) => i.title), ['Choose a hotel']);
});

test('what does not fit is cut or left out, never the card', () => {
  const h = host();
  pin(h, { id: 'long', title: 'x'.repeat(5000), text: 'y'.repeat(9000), icon: 'Not An Icon', items: [{ title: 'same' }, { title: 'same', at: 'soon' }] });
  const [card] = draw(h);
  assert.equal(card.title.length, 120);
  assert.equal(card.icon, 'pin');
});

test('a card with days takes itself off, and the owner can do it sooner', async () => {
  const h = host();
  pin(h, { id: 'a', title: 'A', days: 1 });
  pin(h, { id: 'b', title: 'B' });
  h.clock.now = new Date('2026-12-21T10:00:00Z');
  assert.deepEqual(draw(h).map((c) => c.id), ['b'], 'gone from the canvas on time');
  await board.refresh!(h.ctx);
  assert.deepEqual([...h.states.get('cards')!.keys()], ['b'], 'and from what is kept');
  await board.actions!.unpin.run(h.ctx, { card: 'b', item: null, at: null });
  assert.deepEqual(draw(h), []);
});

test('a card whose days ran out is gone for Lysica too, before anything is read again', async () => {
  const h = host(), list = async () => ((await board.tools!.list.run([h.ctx], {})).facts as Array<{ id: string }>).map((c) => c.id);
  pin(h, { id: 'short', title: 'Short', days: 1 });
  for (let i = 0; i < 29; i++) pin(h, { id: `c${i}`, title: `${i}` });
  h.clock.now = new Date('2026-12-20T10:20:00Z');
  assert.equal((await list()).length, 29);
  assert.deepEqual((await board.tools!.unpin.run([h.ctx], { id: 'short' })).facts, { removed: false });
  assert.deepEqual((await pin(h, { id: 'one-more', title: 'x' })).facts, { pinned: true, id: 'one-more', replaced: false, until: null });
  assert.equal((await list()).length, 30);
});

test('a link nobody could press is left out, and Lysica is told which', async () => {
  const h = host(), items = ['http://192.168.1.1/', 'https://hotels.example/a', 'javascript:alert(1)', undefined, `https://long.example/${'x'.repeat(3000)}`]
    .map((link, i) => ({ title: `Line ${i + 1}`, link }));
  const said = await pin(h, { id: 'links', title: 'Links', items });
  assert.deepEqual(said.facts, { pinned: true, id: 'links', replaced: false, until: null, linksLeftOut: [1, 3, 5] });
  const [block] = draw(h)[0].blocks;
  assert.deepEqual(block.type === 'list' && block.items.map((i) => i.href), [undefined, 'https://hotels.example/a', undefined, undefined, undefined]);
});

test('the board has room for thirty cards', async () => {
  const h = host();
  for (let i = 0; i < 30; i++) pin(h, { id: `c${i}`, title: `${i}` });
  assert.deepEqual((await pin(h, { id: 'one-more', title: 'x' })).facts, { pinned: false, why: 'board-full', cards: 30 });
  assert.deepEqual(((await pin(h, { id: 'c3', title: 'x' })).facts as { pinned: boolean }).pinned, true, 'replacing one is always possible');
});

// «End it» on the hub's own question about a worker (ADR-038), where something keeps it from being done at once: it is neither lost nor done under the
// owner's hand, and where it was not done in time Lysica hears that they chose it, for as long as it is their last word there. On a real hub's file, a clock of its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpError } from '../errors.ts';
import { cardOf, chosen, chosenInVain, elsewhere, HOUR, MIN, on, SECOND, spent, type World } from './idle.testkit.ts';

const DAY = 24 * HOUR;
const notEnded = (w: World) => w.events('idle.not-ended').map((d) => d.why);
/** Its computer refuses to stop anything. */
const refuses = (w: World) => {
  const rpc = w.hub['links'].rpc;
  w.hub['links'].rpc = (async (...x: Parameters<typeof rpc>) => { if (x[1] === 'session.kill') throw new HttpError(409, 'not now', true); return rpc.apply(w.hub['links'], x); }) as never;
  return () => { w.hub['links'].rpc = rpc; };
};
/** So many other cards end that the desk of cards forgets every one that ended before. */
const forgets = (w: World, card: string) => {
  for (let i = 0; i < 205; i++) {
    w.clock.t += SECOND;
    w.answer(w.cards.ask({ what: `Which of ${i}?`, why: 'w', options: [{ id: 'x', label: 'X', cost: 'n' }, { id: 'y', label: 'Y', cost: 'n' }], recommend: 'x', undo: 'u' }, 'human').id, 'x');
  }
  w.cards.tick();
  assert.throws(() => w.cards.get(card), /no such card/, 'the desk of cards forgot it');
};
/** Lysica asks on a card of her own whether to end it, and the owner answers that. */
const answersHer = (w: World, id: string, option: 'end' | 'leave') => {
  w.clock.t += SECOND;
  const card = w.cards.askAsLysica({ what: `End «${id}»?`, why: 'w', options: [{ id: 'end', label: 'End it', cost: 'n' }, { id: 'leave', label: 'Leave it as it is', cost: 'n' }], recommend: 'leave', undo: 'u', worker: { session: id, step: 'end', option: 'end' } }).id;
  w.clock.t += SECOND;
  w.answer(card, option);
  return card;
};
const toGate = (w: World, id: string) => { w.session({ ...w.hub.sessions.get(id)!, state: 'gate', gate: 'login' }); };
const holds = (w: World, id: string, held: boolean) => { w.session({ ...w.hub.sessions.get(id)!, browser: { profile: null }, browsing: { site: 'bank.example', held } }); };

test('«End it» for one whose computer is away is done once that is back, however many other cards ended meanwhile', on(async (w) => {
  elsewhere(w);
  w.stops('a', { nodeId: 'n2' });
  await w.pass(25 * MIN);
  const { id } = cardOf(w, 'a');
  w.hub.reported.delete('n2');
  w.answer(id, 'end');
  await w.pass(10 * SECOND);
  forgets(w, id);
  await w.pass(HOUR);
  w.hub.reported.add('n2');
  await w.pass(10 * SECOND);
  assert.deepEqual([w.stopped, notEnded(w)], [['a'], []]);
}));

for (const whose of ['its own', 'one that joined it', 'the one it joined'] as const) {
  test(`«End it» waits for as long as the owner holds the browser the worker works in (held in ${whose}), and is done once they hand it back`, on(async (w) => {
    await spent(w, 'a');
    const browser = { profile: null }, open = (held: boolean) => ({ site: 'bank.example', held });
    const holds = (held: boolean) => {
      w.session({ ...w.hub.sessions.get('a')!, browser: whose === 'the one it joined' ? { ...browser, join: 'b' } : browser, ...(whose === 'its own' ? { browsing: open(held) } : {}) });
      if (whose !== 'its own') w.session({ id: 'b', role: 'worker', name: 'b', state: 'busy', browser: whose === 'one that joined it' ? { ...browser, join: 'a' } : browser, browsing: open(held) });
    };
    holds(true);
    w.answer(cardOf(w, 'a').id, 'end');
    await w.pass(HOUR);
    assert.deepEqual([w.stopped, notEnded(w)], [[], []]);
    holds(false);
    await w.pass(10 * SECOND);
    assert.deepEqual([w.stopped, notEnded(w)], [['a'], []]);
  }));
}

test('one that comes to a gate after «End it» was not done in time is ended there: of a gate Lysica is never told', on(async (w) => {
  await chosenInVain(w, 'a');
  w.session({ ...w.hub.sessions.get('a')!, state: 'gate', gate: 'login' });
  await w.pass(10 * SECOND);
  assert.deepEqual([w.stopped, notEnded(w), w.events('audit.kill').length], [['a'], ['it is at work by itself'], 1]);
}));

for (const [what, comes] of [
  ['the owner wrote there since', (w: World) => w.log('audit.prompt', 'a', 'human')],
  ['Lysica had it go on since', (w: World) => w.log('audit.prompt', 'a', 'supervisor')],
] as const) {
  test(`at a gate one is left where ${what}`, on(async (w) => {
    await chosenInVain(w, 'a');
    w.clock.t += SECOND;
    comes(w);
    await w.pass(MIN);
    w.session({ ...w.hub.sessions.get('a')!, state: 'gate', gate: 'login' });
    await w.pass(HOUR);
    assert.deepEqual([w.stopped, notEnded(w).length], [[], 1]);
  }));
}

test('at a gate it is tried for ten minutes once, not for ever, and she is told once it stands still elsewhere', on(async (w) => {
  await chosenInVain(w, 'a');
  refuses(w);
  w.session({ ...w.hub.sessions.get('a')!, state: 'gate', gate: 'login' });
  await w.pass(DAY, MIN);
  assert.deepEqual([w.stopped, notEnded(w)], [[], ['it is at work by itself', 'not now']]);
  const told = w.notes.length;
  w.stops('a', { grant: 'drive' });
  await w.pass(5 * MIN);
  assert.deepEqual([w.notes.length - told, /^- a: idle; the owner chose to end it/m.test(w.notes.at(-1)!.text), chosen(w)], [1, true, [['a', true, true]]]);
}));

test('«End it» is newer than a suggestion of hers the owner dismissed at that stop: where it could not be done she is told', on(async (w) => {
  await spent(w, 'a');
  w.log('audit.suggestion.dismiss', 'a', 'human');
  w.clock.t += SECOND;
  const told = w.notes.length;
  refuses(w);
  w.answer(cardOf(w, 'a').id, 'end');
  await w.pass(15 * MIN);
  assert.deepEqual([notEnded(w), w.notes.length - told, /^- a: idle; the owner chose to end it/m.test(w.notes.at(-1)!.text)], [['not now'], 1, true]);
  w.clock.t += SECOND;
  w.log('audit.suggestion.dismiss', 'a', 'human');
  await w.pass(3 * HOUR);
  assert.deepEqual([w.notes.length - told, w.desk.list()[0].quiet], [1, 'owner-asked'], 'one they dismiss after it is their latest word');
}));

test('that they chose its end lapses with their next answer, also one the first release settled, which carries it along unread', on(async (w) => {
  for (const id of ['left', 'goes-on']) {
    await chosenInVain(w, id);
    w.stops(id, { grant: 'drive' });
    w.clock.t += MIN;
    // As 47c6d92c writes an answer to its own question: the word is theirs, and what it does not know stays.
    w.hub.db.state('idle.workers', (v) => v as { word: number }).update(id, (k) => k && { ...k, word: w.clock.t, ...(id === 'left' ? { stays: true, silent: 'idle 1' } : { rounds: 0 }) });
  }
  assert.deepEqual(chosen(w).sort(), [['goes-on', undefined, false], ['left', undefined, false]]);
  for (const id of ['left', 'goes-on']) toGate(w, id);
  await w.pass(HOUR);
  assert.deepEqual([w.stopped, w.desk.staysPut('left')], [[], true], 'nor does a gate end one, and one they left stays left');
}));

const LATER = 'the owner answered a card about it after that';

test('«Leave it» on a card of Lysica\'s after «End it» is their latest word: one at work by itself then is not ended once it stands still', on(async (w) => {
  await spent(w, 'a');
  w.works('a');
  w.answer(cardOf(w, 'a').id, 'end');
  await w.pass(MIN);
  answersHer(w, 'a', 'leave');
  await w.pass(MIN);
  w.stops('a', { grant: 'drive' });
  await w.pass(HOUR);
  assert.deepEqual([w.stopped, notEnded(w), chosen(w)], [[], [LATER], [['a', undefined, false]]]);
}));

test('«Leave it» on a card of Lysica\'s while the owner holds the browser it works in: it is not ended as they hand that back', on(async (w) => {
  await spent(w, 'a');
  holds(w, 'a', true);
  w.answer(cardOf(w, 'a').id, 'end');
  await w.pass(30 * MIN);
  answersHer(w, 'a', 'leave');
  await w.pass(MIN);
  holds(w, 'a', false);
  await w.pass(HOUR);
  assert.deepEqual([w.stopped, notEnded(w)], [[], [LATER]]);
}));

test('«Leave it» on a card of Lysica\'s while its computer is away: it is not ended once that is back, also where the desk of cards forgot that answer by then', on(async (w) => {
  elsewhere(w);
  w.stops('a', { nodeId: 'n2' });
  await w.pass(25 * MIN);
  w.hub.reported.delete('n2');
  w.answer(cardOf(w, 'a').id, 'end');
  await w.pass(MIN);
  const card = answersHer(w, 'a', 'leave');
  await w.pass(10 * SECOND);
  forgets(w, card);
  w.hub.reported.add('n2');
  await w.pass(HOUR);
  assert.deepEqual([w.stopped, notEnded(w)], [[], [LATER]]);
}));

for (const forgotten of [false, true]) {
  test(`«Leave it» on a card of Lysica's after «End it» was not done in time: it is not ended at a gate${forgotten ? ', also where the desk of cards forgot that answer by then' : ''}`, on(async (w) => {
    await chosenInVain(w, 'a');
    w.stops('a', { grant: 'drive' });
    await w.pass(5 * MIN);
    assert.deepEqual(chosen(w), [['a', true, true]]);
    const card = answersHer(w, 'a', 'leave');
    assert.deepEqual(chosen(w), [['a', undefined, false]]);
    await w.pass(10 * SECOND);
    if (forgotten) { forgets(w, card); assert.deepEqual(chosen(w), [['a', undefined, false]]); }
    toGate(w, 'a');
    await w.pass(HOUR);
    assert.deepEqual([w.stopped, notEnded(w)], [[], ['it is at work by itself']]);
  }));
}

test('«End it» on a card of Lysica\'s too takes nothing back: it is ended as they hand the browser back', on(async (w) => {
  await spent(w, 'a');
  holds(w, 'a', true);
  w.answer(cardOf(w, 'a').id, 'end');
  await w.pass(MIN);
  answersHer(w, 'a', 'end');
  await w.pass(MIN);
  holds(w, 'a', false);
  await w.pass(10 * SECOND);
  assert.deepEqual([w.stopped, notEnded(w)], [['a'], []]);
}));

for (const answer of ['leave', 'end'] as const) {
  test(`asked again after «End it» in vain, with the clock set back in between, «${answer}» is their latest word`, on(async (w) => {
    await chosenInVain(w, 'a');
    w.stops('a', { grant: 'drive' });
    await w.pass(30 * MIN);
    const { id } = cardOf(w, 'a');
    w.clock.t -= 2 * HOUR;
    if (answer === 'end') w.works('a');
    w.answer(id, answer);
    await w.pass(11 * MIN);
    if (answer === 'end') w.stops('a', { grant: 'drive' });
    assert.deepEqual(chosen(w), [['a', answer === 'end' ? true : undefined, answer === 'end']]);
    toGate(w, 'a');
    await w.pass(10 * SECOND);
    assert.deepEqual(w.stopped, answer === 'end' ? ['a'] : []);
  }));
}

for (const [what, says] of [
  ['write there', (w: World) => w.log('audit.prompt', 'a', 'human')],
  ['type in its terminal', (w: World) => w.hub.bus.emit('typed', 'a', 'x')],
  ['answer «leave it» on a card of Lysica\'s', (w: World) => answersHer(w, 'a', 'leave')],
] as const) {
  test(`chosen again in vain on a clock set back since the first time, «End it» lapses as ever once they ${what}`, on(async (w) => {
    await chosenInVain(w, 'a');
    w.stops('a', { grant: 'drive' });
    await w.pass(30 * MIN);
    const { id } = cardOf(w, 'a');
    w.clock.t -= 2 * HOUR;
    w.works('a');
    w.answer(id, 'end');
    await w.pass(11 * MIN);
    assert.equal(notEnded(w).length, 2);
    says(w);
    await w.pass(MIN);
    w.stops('a', { grant: 'drive' });
    assert.deepEqual(chosen(w), [['a', undefined, false]]);
    toGate(w, 'a');
    await w.pass(HOUR);
    assert.deepEqual(w.stopped, []);
  }));
}

for (const told of [false, true]) {
  test(`«End it» on a card of Lysica's too, after the hub's was not done: the end is hers, and a gate ends it ${told ? 'no more once' : 'until'} she was told of it again`, on(async (w) => {
    await chosenInVain(w, 'a');
    w.stops('a', { grant: 'drive' });
    await w.pass(5 * MIN);
    assert.deepEqual(chosen(w), [['a', true, true]]);
    answersHer(w, 'a', 'end');
    assert.deepEqual(chosen(w), [['a', undefined, false]]);
    if (told) {
      await w.cards.tick(); // her card's answer is told to her first
      await w.pass(15 * MIN);
      assert.match(w.notes.at(-1)!.text, /^- a: idle$/m);
    }
    toGate(w, 'a');
    await w.pass(10 * SECOND);
    assert.deepEqual([w.stopped, chosen(w)], [told ? [] : ['a'], []]);
  }));
}

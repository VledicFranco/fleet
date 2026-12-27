// The hub's own question about a worker that stands still (ADR-038): one for each time nobody could decide, whatever its worker or its computer does
// meanwhile, and gone for good only once somebody answered it, wrote there, or its week was over. On a real hub's file with a clock of the test's own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { NodeInfo } from '@fleet/protocol';
import { HOUR, MIN, on, SECOND, type World } from './idle.testkit.ts';

const DAY = 24 * HOUR;
const cardOf = (w: World, id: string) => w.asked().find((c) => c.what.includes(`«${id}»`))!;
const askedOf = (w: World) => w.events('idle.asked').length;
const record = (w: World, id: string) => w.hub.db.state('idle.workers', (v) => v as { card?: { id: string }; rounds: number }).get(id);
/** Told of so often that the owner is asked: five rounds with no word of theirs. */
async function spent(w: World, id: string) {
  for (let i = 0; i < 5; i++) { w.stops(id); await w.pass(7 * MIN); }
  w.stops(id);
  await w.pass(2 * MIN);
  assert.ok(cardOf(w, id), 'asked after five rounds');
}
/** It works by itself, and stops again: a loop of its own, or a command that woke it. */
async function cycles(w: World, id: string, times: number, every = 10 * MIN) {
  for (let i = 0; i < times; i++) { w.works(id); await w.pass(MIN); w.stops(id); await w.pass(every); }
}
const elsewhere = (w: World) => { w.hub.nodes.set('n2', { id: 'n2', name: 'n2', online: true } as NodeInfo); w.hub.reported.add('n2'); };

test('three answered questions about workers on a computer that is away hold no place: the next worker is asked about, and what was answered is done', on(async (w) => {
  elsewhere(w);
  for (const id of ['a', 'b', 'c']) w.stops(id, { nodeId: 'n2' });
  await w.pass(25 * MIN);
  assert.equal(w.asked().length, 3);
  w.hub.reported.delete('n2');
  w.answer(cardOf(w, 'a').id, 'leave');
  w.answer(cardOf(w, 'b').id, 'go-on');
  w.answer(cardOf(w, 'c').id, 'end');
  w.stops('x');
  await w.pass(HOUR);
  assert.deepEqual(w.asked().map((c) => c.what.includes('«x»')), [true]);
  assert.deepEqual([w.desk.staysPut('a'), record(w, 'b')?.rounds, w.stopped], [true, 0, []], 'only an end needs its computer');
  w.hub.reported.add('n2');
  await w.pass(10 * SECOND);
  assert.deepEqual(w.stopped, ['c'], 'and it is done as soon as that is back, however long ago the answer was');
}));

test('three «End it» that wait for a computer that is away hold no place either', on(async (w) => {
  elsewhere(w);
  for (const id of ['a', 'b', 'c']) w.stops(id, { nodeId: 'n2' });
  await w.pass(25 * MIN);
  w.hub.reported.delete('n2');
  for (const id of ['a', 'b', 'c']) w.answer(cardOf(w, id).id, 'end');
  w.stops('x');
  await w.pass(HOUR);
  assert.deepEqual(w.asked().map((c) => c.what.includes('«x»')), [true]);
}));

test('a question nobody answered is not asked again by itself; new work of hers there has her told of its next stop', on(async (w) => {
  await spent(w, 'a');
  for (let i = 0; i < 7 * 24 + 1; i++) { await w.pass(HOUR, 10 * MIN); w.cards.tick(); }
  assert.equal(w.asked().length, 0, 'its week is over');
  const told = w.notes.length, asked = askedOf(w);
  w.stops('a');
  await w.pass(DAY, 10 * MIN);
  assert.deepEqual([w.notes.length - told, askedOf(w) - asked, w.desk.list()[0].quiet], [0, 0, 'owner-asked']);
  w.log('audit.prompt', 'a', 'supervisor');
  w.clock.t += SECOND;
  w.stops('a');
  await w.pass(5 * MIN);
  assert.equal(w.notes.length - told, 1);
}));

test('one the owner ended on its card, started again by her with new work, is told of when it stops', on(async (w) => {
  await spent(w, 'a');
  w.answer(cardOf(w, 'a').id, 'end');
  await w.pass(10 * SECOND);
  assert.deepEqual(w.stopped, ['a']);
  const told = w.notes.length;
  w.clock.t += HOUR;
  w.log('audit.handoff', 'a', 'supervisor');
  w.log('audit.prompt', 'a', 'supervisor');
  w.clock.t += SECOND;
  w.stops('a');
  await w.pass(5 * MIN);
  assert.equal(w.notes.length - told, 1);
}));

test('a worker that goes on by itself and stops again is asked about once, and «End it» ends it at its next stop', on(async (w) => {
  await spent(w, 'a');
  const told = w.notes.length;
  await cycles(w, 'a', 20);
  assert.deepEqual([askedOf(w), w.asked().length, w.events('audit.card.withdraw').length, w.notes.length - told], [1, 1, 0, 0]);
  w.works('a');
  w.answer(cardOf(w, 'a').id, 'end');
  await w.pass(MIN);
  assert.deepEqual(w.stopped, [], 'not in the middle of its turn');
  w.stops('a');
  await w.pass(10 * SECOND);
  assert.deepEqual([w.stopped, w.events('idle.not-ended').length], [['a'], 0]);
}));

test('while that question waits she is told of a permission there as ever, and not that it is idle', on(async (w) => {
  await spent(w, 'a');
  const told = w.notes.length;
  w.session({ id: 'a', role: 'worker', name: 'a', state: 'awaiting-permission', pendingPermission: { tool: 'Bash', summary: '', at: 'q1' } });
  await w.pass(2 * MIN);
  assert.deepEqual([w.notes.length - told, /a: waits for a permission/.test(w.notes.at(-1)!.text), w.asked().length], [1, true, 1]);
  w.stops('a');
  await w.pass(10 * MIN);
  assert.deepEqual([w.notes.length - told, w.desk.list()[0].quiet], [1, 'card']);
}));

for (const who of ['human', 'supervisor'] as const) {
  test(`a word of ${who === 'human' ? 'the owner\'s' : 'hers'} there that has it go on ends the question`, on(async (w) => {
    await spent(w, 'a');
    const card = cardOf(w, 'a').id;
    w.log('audit.prompt', 'a', who);
    await w.pass(10 * SECOND);
    assert.equal(w.cards.get(card).state, 'open', 'not before it goes on');
    w.works('a');
    await w.pass(10 * SECOND);
    assert.equal(w.cards.get(card).state, 'withdrawn');
    // That was new work: she is told how it ended. Of hers, a loop of its own after that is the owner's question again, once.
    const told = w.notes.length;
    w.log('hook.Stop', 'a', 'system');
    w.session({ ...w.hub.sessions.get('a')!, state: 'idle' });
    await w.pass(who === 'human' ? 32 * MIN : 5 * MIN);
    assert.deepEqual([w.notes.length - told, w.asked().length], [1, 0]);
    if (who === 'human') return;
    await cycles(w, 'a', 4);
    assert.deepEqual([w.notes.length - told, askedOf(w)], [1, 2]);
  }));
}

for (const answer of [null, 'end']) {
  test(`one that ended by itself ${answer ? 'as they chose to end it' : 'while they were asked'}, started again by her with new work, is told of when it stops`, on(async (w) => {
    await spent(w, 'a');
    w.session({ ...w.hub.sessions.get('a')!, state: 'exited' });
    if (answer) w.answer(cardOf(w, 'a').id, answer);
    await w.pass(10 * SECOND);
    assert.deepEqual([w.asked().length, w.stopped], [0, []]);
    const told = w.notes.length;
    w.clock.t += HOUR;
    w.log('audit.prompt', 'a', 'supervisor');
    w.clock.t += SECOND;
    w.stops('a');
    await w.pass(5 * MIN);
    assert.deepEqual([w.notes.length - told, w.asked().length], [1, 0]);
  }));
}

test('a restart of its computer is no going on: the question stays, and an «End it» given meanwhile is done once it stands there again', on(async (w) => {
  elsewhere(w);
  for (const id of ['a', 'b']) w.stops(id, { nodeId: 'n2' });
  await w.pass(25 * MIN);
  const [a, b] = [cardOf(w, 'a').id, cardOf(w, 'b').id], was = ['a', 'b'].map((id) => ({ ...w.hub.sessions.get(id)! }));
  w.hub.reported.delete('n2');
  w.answer(a, 'end');
  await w.pass(HOUR);
  for (const s of was) w.session({ ...s, state: 'spawning' });
  w.hub.reported.add('n2');
  await w.pass(30 * SECOND);
  // Away again, for longer than what is in the way is waited for: that counts from when it is seen there.
  w.hub.reported.delete('n2');
  await w.pass(HOUR);
  w.hub.reported.add('n2');
  await w.pass(30 * SECOND);
  assert.deepEqual([w.stopped, w.events('idle.not-ended').length, w.cards.get(b).state], [[], 0, 'open']);
  for (const s of was) w.session(s);
  await w.pass(10 * SECOND);
  assert.deepEqual([w.stopped, w.events('idle.not-ended').length, w.cards.get(b).state, askedOf(w)], [['a'], 0, 'open', 2]);
}));

test('«End it» ends one that came to its limit, a permission or a gate by itself, however long ago, also where the answer is from while its computer was away', on(async (w) => {
  elsewhere(w);
  const states = ['limited', 'awaiting-permission', 'gate'] as const;
  for (const state of states) {
    await spent(w, state);
    w.works(state);
    await w.pass(MIN);
    w.session({ ...w.hub.sessions.get(state)!, state });
    await w.pass(DAY, 10 * MIN);
    w.answer(cardOf(w, state).id, 'end');
    await w.pass(10 * SECOND);
    assert.equal(w.stopped.at(-1), state);
  }
  w.stops('away', { nodeId: 'n2' });
  await w.pass(25 * MIN);
  w.hub.reported.delete('n2');
  w.answer(cardOf(w, 'away').id, 'end');
  await w.pass(HOUR);
  w.session({ ...w.hub.sessions.get('away')!, state: 'spawning' });
  w.hub.reported.add('n2');
  await w.pass(MIN);
  w.session({ ...w.hub.sessions.get('away')!, state: 'gate', gate: 'login' });
  await w.pass(10 * SECOND);
  assert.deepEqual([w.stopped, w.events('idle.not-ended').length], [[...states, 'away'], 0]);
}));

/** The owner chose to end it, and it was at work by itself for too long; then it stands still. */
async function chosenInVain(w: World, id: string) {
  await spent(w, id);
  w.works(id);
  w.answer(cardOf(w, id).id, 'end');
  await w.pass(11 * MIN);
  assert.deepEqual([w.stopped, cardOf(w, id)], [[], undefined]);
  w.stops(id, { grant: 'drive' });
  await w.pass(5 * MIN);
}
const chosen = (w: World) => w.desk.list().map((x) => [x.session, x.ownerEnds, x.may.end]);

test('where «End it» could not be done Lysica is told that they chose it, and to end it is hers then, whoever started it, until the owner\'s next word there or its end', on(async (w) => {
  await chosenInVain(w, 'a');
  assert.deepEqual([w.events('idle.not-ended').map((d) => d.why), /^- a: (.*)$/m.exec(w.notes.at(-1)!.text)?.[1], chosen(w), w.desk.list()[0].startedBy], [['it is at work by itself'], 'idle; the owner chose to end it, and that could not be done', [['a', true, true]], null]);
  w.log('audit.prompt', 'a', 'human');
  assert.deepEqual(chosen(w), [['a', undefined, false]]);
  w.hub.sessions.delete('a');
  await chosenInVain(w, 'b');
  w.session({ ...w.hub.sessions.get('b')!, state: 'exited' });
  await w.pass(10 * SECOND);
  w.log('audit.handoff', 'b', 'supervisor');
  w.stops('b', { grant: 'drive' });
  assert.deepEqual(chosen(w), [['b', undefined, false]], 'it was ended: that is done');
}));

for (const who of ['human', 'supervisor'] as const) {
  test(`«End it» tapped right after a word of ${who === 'human' ? 'the owner\'s' : 'hers'} there had it go on ends nothing, and Lysica is told that they chose it`, on(async (w) => {
    await spent(w, 'a');
    w.log('audit.prompt', 'a', who);
    w.works('a');
    w.clock.t += SECOND;
    w.answer(cardOf(w, 'a').id, 'end');
    await w.pass(10 * SECOND);
    w.stops('a', { grant: 'drive' });
    assert.deepEqual([w.stopped, w.events('idle.not-ended').map((d) => d.why), chosen(w)], [[], ['it goes on'], [['a', true, true]]]);
  }));
}

for (const answer of ['leave', null]) {
  test(`that they chose to end one ${answer ? 'is over with another answer of theirs' : 'stands where they do not answer when asked again'}`, on(async (w) => {
    await chosenInVain(w, 'a');
    await w.pass(25 * MIN);
    assert.equal(askedOf(w), 2, 'she took no step');
    if (answer) w.answer(cardOf(w, 'a').id, answer);
    else for (let i = 0; i < 7 * 24 + 1; i++) { await w.pass(HOUR, 10 * MIN); w.cards.tick(); }
    await w.pass(10 * SECOND);
    assert.deepEqual([w.asked().length, chosen(w)], [0, [['a', answer ? undefined : true, !answer]]]);
  }));
}

test('what is in the way of «End it» is waited for only while a hub looks', on(async (w) => {
  await spent(w, 'a');
  w.works('a');
  w.answer(cardOf(w, 'a').id, 'end');
  await w.pass(30 * SECOND);
  // Another hub was tried meanwhile, and this one serves again.
  w.desk.standby();
  w.clock.t += 20 * MIN;
  w.desk.serve();
  await w.pass(30 * SECOND);
  assert.equal(w.events('idle.not-ended').length, 0);
  w.clock.t += 20 * MIN;
  const b = w.restart();
  try {
    await b.pass(30 * SECOND);
    assert.equal(b.events('idle.not-ended').length, 0);
    b.stops('a');
    await b.pass(10 * SECOND);
    assert.deepEqual(b.stopped, ['a']);
  } finally { b.close(); }
}));

for (const how of ['idle', 'limited'] as const) {
  test(`one ended on its card${how === 'idle' ? '' : ' at its limit'} and handed on with no new work is news to nobody`, on(async (w) => {
    w.log('audit.spawn', 'a', 'supervisor');
    w.stops('a');
    await w.pass(25 * MIN);
    await cycles(w, 'a', 1);
    if (how === 'limited') { w.works('a'); w.log('hook.StopFailure', 'a', 'system'); w.session({ ...w.hub.sessions.get('a')!, state: 'limited', limitHit: { at: 'l1', message: 'x' } }); }
    w.answer(cardOf(w, 'a').id, 'end');
    await w.pass(10 * SECOND);
    assert.deepEqual(w.stopped, ['a']);
    const told = w.notes.length;
    w.clock.t += HOUR;
    w.log('audit.handoff', 'a', 'supervisor');
    w.session({ ...w.hub.sessions.get('a')!, state: 'idle' });
    await w.pass(DAY, 10 * MIN);
    assert.deepEqual([w.notes.length - told, askedOf(w), w.desk.list()[0].quiet], [0, 1, 'owner-asked']);
  }));
}

test('a question nobody answers after fewer than five rounds covers the stop its worker stands at by then', on(async (w) => {
  w.stops('a');
  await w.pass(25 * MIN);
  await cycles(w, 'a', 1);
  const told = w.notes.length;
  for (let i = 0; i < 8 * 24; i++) { await w.pass(HOUR, 10 * MIN); w.cards.tick(); }
  assert.deepEqual([w.asked().length, askedOf(w), w.notes.length - told, w.desk.list()[0].quiet], [0, 1, 0, 'owner-asked']);
}));

test('a hub that died as it had taken a question back, before it wrote that down, keeps no new work of hers from the next', on(async (w) => {
  await spent(w, 'a');
  w.log('audit.prompt', 'a', 'supervisor');
  w.clock.t += SECOND;
  w.works('a');
  w.cards.takeBack(cardOf(w, 'a').id, 'it goes on');
  const b = w.restart();
  try {
    await b.pass(10 * SECOND);
    b.stops('a');
    await b.pass(5 * MIN);
    assert.equal(b.notes.length, 1);
  } finally { b.close(); }
}));

test('what became of one question is never written over another that is on the record by then', on(async (w) => {
  await spent(w, 'a');
  w.answer(cardOf(w, 'a').id, 'end');
  const rpc = w.hub['links'].rpc, file = w.hub.db.state('idle.workers', (v) => v as { card?: { id: string; stop: string } });
  w.hub['links'].rpc = (async (...x: Parameters<typeof rpc>) => { if (x[1] === 'session.kill') file.update('a', (k) => ({ ...k, card: { id: 'another', stop: 'idle 1' } })); return rpc.apply(w.hub['links'], x); }) as never;
  await w.desk.tick();
  assert.deepEqual([w.stopped, record(w, 'a')?.card?.id], [['a'], 'another']);
}));

test('a question the first release settled is over as that one had it: only one the owner left is told of again for new work of hers', on(async (w) => {
  for (const id of ['a', 'left']) {
    w.log('audit.spawn', id, 'supervisor');
    w.stops(id);
    // As 47c6d92c wrote it: `silent` with no `since`.
    const silent = `idle ${w.db.lastOf(id, ['hook.Stop'])!.id}`;
    w.hub.db.state('idle.workers', (v) => v as object).set(id, { node: 'n1', rounds: 5, word: 0, told: { stop: silent, at: w.clock.t - DAY, times: 1 }, silent, ...(id === 'left' ? { stays: true } : {}) });
  }
  await w.pass(3 * HOUR);
  assert.deepEqual([w.notes.some((n) => /^- a: /m.test(n.text)), w.notes.some((n) => /^- left: /m.test(n.text)), w.asked().map((c) => c.what.includes('«a»'))], [false, true, [false]]);
}));

test('a hub that is replaced while it ends one leaves the next question to the hub that serves', on(async (w) => {
  for (const id of ['a', 'b']) w.stops(id);
  await w.pass(25 * MIN);
  const b = cardOf(w, 'b').id, rpc = w.hub['links'].rpc;
  let ended = () => {};
  w.hub['links'].rpc = (async (...x: Parameters<typeof rpc>) => { if (x[1] === 'session.kill') await new Promise<void>((r) => { ended = r; }); return rpc.apply(w.hub['links'], x); }) as never;
  w.answer(cardOf(w, 'a').id, 'end');
  w.log('audit.prompt', 'b', 'human', {});
  w.clock.t += SECOND;
  w.works('b');
  const look = w.desk.tick();
  await new Promise((r) => { setImmediate(r); });
  w.desk.standby();
  w.cards.standby();
  ended();
  await look;
  assert.deepEqual([w.cards.get(b).state, record(w, 'b')?.card?.id], ['open', b]);
}));

test('a stop its computer tells a second time is the same stop: one she left stays left', on(async (w) => {
  w.stops('a');
  const at = new Date(w.clock.t).toISOString();
  await w.pass(2 * MIN);
  assert.equal(w.notes.length, 1);
  w.desk.leave('a', 24, 'still-running', 'supervisor');
  w.hub.event({ kind: 'hook.Stop', actor: 'system', sessionId: 'a', nodeId: 'n1', at, data: { lastMessage: 'x' } });
  await w.pass(HOUR);
  assert.deepEqual([w.notes.length, w.desk.list()[0].quiet], [1, 'left']);
}));

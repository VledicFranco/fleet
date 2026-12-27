// Lysica is told of workers that stand still, and the owner asked where that brought nothing (ADR-038 A), on a real hub's file with a moved clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDLE_NOTE, promptWords } from '@fleet/protocol';
import { HttpError, nodeError } from '../errors.ts';
import { rulePorts } from '../rule-ports.ts';
import { HOUR, MIN, on, SECOND, type World } from './idle.testkit.ts';

const limit = (w: World, status: 'depleted' | 'ready', id = 'a1') => w.hub.accounts.set(id, { id, nodeId: 'n1', name: id, configDir: '', status } as never);
const named = (w: World) => w.notes.map((n) => [...n.text.matchAll(/^- (\S+): (.*)$/gm)].map((m) => `${m[1]} ${m[2]}`));

test('a worker of hers that stops is told of within two minutes while she is free, once', on(async (w) => {
  w.stops('w1');
  await w.pass(55 * SECOND);
  assert.equal(w.notes.length, 0, 'not before it stood still for a minute');
  await w.pass(MIN);
  assert.deepEqual(named(w), [['w1 idle']]);
  assert.ok(w.notes[0].text.startsWith(IDLE_NOTE.begins) && w.notes[0].text.endsWith(IDLE_NOTE.ends), 'what the page knows it by');
  await w.pass(9 * MIN);
  assert.equal(w.notes.length, 1);
}));

test('ten that stop together are one note that names eight and counts the rest, and holds no word of theirs, their name or their folder', on(async (w) => {
  for (let i = 0; i < 10; i++) w.stops(`w${i}`, { name: `PLANTED ${i}`, cwd: '/PLANTED', lastMessage: 'PLANTED', lastPrompt: 'PLANTED' });
  await w.pass(5 * MIN);
  assert.equal(w.notes.length, 1);
  assert.deepEqual([named(w)[0].length, /10 wait for your decision/.test(w.notes[0].text), /and 2 more/.test(w.notes[0].text), w.notes[0].text.includes('PLANTED')], [8, true, true, false]);
}));

test('each state has its time: a permission half a minute, a limit a minute and again once there is room, a gate or an end never', on(async (w) => {
  limit(w, 'depleted');
  w.stops('asks', { state: 'awaiting-permission', pendingPermission: { tool: 'Bash', summary: 'PLANTED', at: 'q1' } });
  await w.pass(35 * SECOND);
  assert.deepEqual(named(w), [['asks waits for a permission']]);
  w.hub.sessions.delete('asks');
  w.stops('gated', { state: 'gate', gate: 'login' });
  w.stops('gone', { state: 'exited' });
  w.stops('spent', { state: 'limited', limitHit: { at: 'l1', message: 'PLANTED' } });
  await w.pass(8 * MIN);
  assert.deepEqual(named(w).slice(1), [['spent out of usage']]);
  limit(w, 'ready', 'a2');
  await w.pass(2 * MIN);
  assert.deepEqual(named(w).slice(2), [['spent out of usage']], 'another account has room for it now');
  assert.ok(!w.notes.some((n) => n.text.includes('PLANTED')));
}));

test('nobody is told of one that never had a turn, whose first prompt has yet to go in, or whose task goes on; a task\'s worker that asks is told of', on(async (w) => {
  w.session({ id: 'new', role: 'worker' });
  w.stops('waits', { firstPrompt: { text: 'x', why: null } });
  w.stops('stuck', { firstPrompt: { text: 'x', why: 'the box was not empty' } });
  w.stops('tasked');
  w.task('tasked');
  await w.pass(2 * MIN);
  assert.deepEqual(named(w), [['stuck idle']]);
  w.session({ id: 'tasked', role: 'worker', state: 'awaiting-permission', pendingPermission: { tool: 'Bash', summary: '', at: 'q' } });
  await w.pass(MIN);
  assert.deepEqual(named(w)[1], ['tasked waits for a permission']);
}));

test('a session a card, a suggestion or cut work waits for is not told of, nor Lysica\'s own, a login or a usage check', on(async (w) => {
  for (const id of ['asker', 'about', 'suggested', 'cut']) w.stops(id);
  w.stops('login', { role: 'login' });
  w.stops('probe', { role: 'probe' });
  const card = { what: 'Q?', why: 'w', options: [{ id: 'a', label: 'A', cost: 'n' }, { id: 'b', label: 'B', cost: 'n' }], recommend: 'a', undo: 'u' };
  w.cards.ask(card, 'human', 'asker');
  const hers = w.cards.askAsLysica({ ...card, what: 'Q2?', worker: { session: 'about', step: 'end', option: 'a' } });
  w.db.addSuggestion('suggested', 'x');
  w.cut.add('cut');
  await w.pass(5 * MIN);
  assert.deepEqual(w.notes, []);
  assert.deepEqual(Object.fromEntries(w.desk.list().map((x) => [x.session, x.quiet])), { asker: 'card', about: 'card', suggested: 'suggestion', cut: 'cut-work' });
  assert.deepEqual(hers.worker, { session: 'about', step: 'end', option: 'a' });
}));

test('where the owner\'s words were the last she is told only once they were quiet there for 30 minutes; a suggestion of hers they accepted is her words', on(async (w) => {
  w.log('audit.prompt', 'theirs', 'human');
  w.stops('theirs');
  w.log('audit.prompt', 'hers', 'human');
  w.clock.t += SECOND;
  w.log('audit.prompt', 'hers', 'supervisor');
  w.stops('hers');
  w.log('audit.prompt', 'accepted', 'human');
  w.clock.t += SECOND;
  w.log('audit.suggestion.accept', 'accepted', 'human');
  w.stops('accepted');
  w.stops('typed');
  w.hub.bus.emit('typed', 'typed', 'x');
  await w.pass(29 * MIN);
  assert.deepEqual([...new Set(named(w).flat())].sort(), ['accepted idle', 'hers idle']);
  await w.pass(7 * MIN);
  assert.ok(['theirs idle', 'typed idle'].every((x) => named(w).flat().includes(x)));
}));

test('one worker that always stops again gets five rounds, then one card and no sixth; the owner\'s «go on» gives five more, a word of theirs too', on(async (w) => {
  w.stops('loop');
  for (let i = 0; i < 12; i++) { await w.pass(7 * MIN); if (w.notes.length <= 5) w.stops('loop'); }
  assert.equal(w.notes.length, 5);
  const [card, ...more] = w.asked();
  assert.deepEqual([more.length, card.asker.kind, card.options.map((o) => o.id)], [0, 'owner', ['go-on', 'end', 'leave']]);
  w.answer(card.id, 'go-on');
  for (let i = 0; i < 12; i++) { await w.pass(7 * MIN); if (w.notes.length < 10) w.stops('loop'); }
  assert.equal(w.notes.length, 10);
  w.answer(w.asked()[0].id, 'leave');
  await w.pass(HOUR);
  w.stops('loop');
  await w.pass(HOUR);
  assert.deepEqual([w.notes.length, w.asked().length], [10, 0], 'left there: neither told nor asked again');
  w.log('audit.prompt', 'loop', 'human');
  w.stops('loop');
  await w.pass(40 * MIN);
  assert.ok(w.notes.length > 10, 'the owner wrote there: the count begins anew');
}));

test('a restart keeps rounds and limits, and two hubs of a release tell once', on(async (w) => {
  w.stops('loop');
  for (let i = 0; i < 3; i++) { await w.pass(6 * MIN); w.stops('loop'); }
  assert.equal(w.notes.length, 3);
  w.desk.standby();
  await w.pass(10 * MIN);
  assert.equal(w.notes.length, 3, 'on standby it tells nobody');
  const b = w.restart();
  try {
    for (let i = 0; i < 6; i++) { await b.pass(7 * MIN); if (b.notes.length < 2) b.stops('loop'); }
    assert.deepEqual([b.notes.length, b.asked().length], [2, 1], 'two were left of its five');
  } finally { b.close(); }
}));

test('no step within ten minutes: told once more, then the owner is asked, for three workers at most at once', on(async (w) => {
  for (const id of ['a', 'b', 'c', 'd']) w.stops(id);
  await w.pass(90 * SECOND);
  await w.pass(9 * MIN);
  assert.equal(w.notes.length, 1);
  await w.pass(12 * MIN);
  assert.equal(w.notes.length, 2);
  assert.equal(w.asked().length, 3);
  assert.match(w.asked()[0].why, /told Lysica twice/);
  await w.pass(HOUR);
  assert.deepEqual([w.notes.length, w.asked().length], [2, 3]);
}));

test('«End it» on the card ends that worker once; one that went on meanwhile is not ended, and its question is taken back', on(async (w) => {
  for (const id of ['a', 'b']) w.stops(id);
  await w.pass(25 * MIN);
  const card = (id: string) => w.asked().find((c) => c.what.includes(`«${id}»`))!;
  const [a, b] = [card('a'), card('b')];
  w.answer(a.id, 'end');
  await w.pass(10 * SECOND);
  assert.deepEqual([w.stopped, w.events('audit.kill')], [['a'], [{ reason: 'the owner chose to end it on a card', card: a.id }]]);
  w.works('b');
  await w.pass(10 * SECOND);
  assert.deepEqual([w.cards.get(b.id).state, w.stopped], ['withdrawn', ['a']]);
}));

test('left for some hours it is not told of until then, unless it stands still anew; what is not standing cannot be left', on(async (w) => {
  w.stops('w1');
  await w.pass(2 * MIN);
  assert.throws(() => w.desk.leave('w1', 25, 'still-running', 'supervisor'), HttpError);
  assert.throws(() => w.desk.leave('w1', 2, 'because', 'supervisor'), HttpError);
  assert.equal(w.desk.leave('w1', 2, 'still-running', 'supervisor').until, new Date(w.clock.t + 2 * HOUR).toISOString());
  await w.pass(119 * MIN);
  assert.equal(w.notes.length, 1);
  await w.pass(6 * MIN);
  assert.equal(w.notes.length, 2, 'being told again is a round');
  assert.equal(w.desk.list()[0].roundsLeft, 3);
  w.desk.leave('w1', 24, 'waits-for-other-work', 'supervisor');
  w.stops('w1');
  await w.pass(6 * MIN);
  assert.equal(w.notes.length, 3);
  w.works('w1');
  assert.throws(() => w.desk.leave('w1', 2, 'still-running', 'supervisor'), /does not stand still/);
}));

test('the thirteenth note within an hour waits and her status says so; one in five minutes, and one a minute where a permission waits', on(async (w) => {
  const ask = (n: number) => w.stops(`p${n}`, { state: 'awaiting-permission', pendingPermission: { tool: 'Bash', summary: '', at: `q${n}` } });
  for (let n = 0; n < 15; n++) { ask(n); await w.pass(75 * SECOND); }
  assert.equal(w.notes.length, 12);
  assert.ok(w.notes.slice(1).every((x, i) => x.at - w.notes[i].at >= MIN));
  assert.deepEqual([w.desk.brief().held, w.desk.brief().notes], ['hour', { hour: 12, day: 12 }]);
  await w.pass(45 * MIN);
  assert.ok(w.notes.length > 12);
}));

test('at most sixty in a day', on(async (w) => {
  for (let h = 0; h < 7; h++) for (let i = 0; i < 12; i++) { w.stops(`w${h}-${i}`); await w.pass(5 * MIN + 5 * SECOND, 10 * SECOND); w.hub.sessions.delete(`w${h}-${i}`); }
  assert.deepEqual([w.notes.length, w.desk.held()], [60, 'day']);
}));

test('her account running low leaves permissions alone; the owner\'s switch stops all of it', on(async (w) => {
  w.hub.accounts.set('a1', { id: 'a1', nodeId: 'n1', name: 'a1', configDir: '', status: 'ready', usage: { sessionPct: 80, weekPct: 10, observedAt: '', source: 'statusline' } });
  w.stops('idle');
  await w.pass(5 * MIN);
  assert.deepEqual([w.notes.length, w.desk.brief().held], [0, 'account']);
  w.stops('asks', { state: 'awaiting-permission', pendingPermission: { tool: 'Bash', summary: '', at: 'q' } });
  await w.pass(MIN);
  assert.deepEqual(named(w), [['asks waits for a permission']]);
  w.desk.switch(false);
  w.stops('asks', { state: 'awaiting-permission', pendingPermission: { tool: 'Bash', summary: '', at: 'q2' } });
  await w.pass(HOUR);
  assert.deepEqual([w.notes.length, w.desk.brief().held], [1, 'off']);
}));

test('a note she never took, or whose turn broke off, is no round and goes in again; refused with nothing typed it counts for no limit', on(async (w) => {
  w.note = async () => { throw nodeError('words stand in its prompt box'); };
  w.stops('w1');
  await w.pass(5 * MIN);
  assert.deepEqual([w.desk.brief().notes.hour, w.events('lysica.idle.failed').length, w.desk.list()[0].roundsLeft], [0, 1, 5]);
  w.note = async (text) => { w.takes(text); w.ends('hook.StopFailure'); return { accepted: true }; };
  const before = w.notes.length;
  await w.pass(MIN);
  assert.ok(w.notes.length > before);
  w.note = async (text) => { w.takes(text); w.ends(); return { accepted: true }; };
  await w.pass(6 * MIN);
  assert.equal(w.desk.list()[0].roundsLeft, 4);
  assert.ok(w.db.turnsSince('her', 'on workers)').some((t) => promptWords(t.prompt ?? '').includes('w1')));
}));

test('a suggestion the owner dismissed is their decision for this stop', on(async (w) => {
  w.stops('w1');
  await w.pass(2 * MIN);
  w.clock.t += SECOND;
  w.log('audit.suggestion.dismiss', 'w1', 'human');
  await w.pass(HOUR);
  assert.deepEqual([w.notes.length, w.asked().length, w.desk.list()[0].quiet], [1, 0, 'owner-asked']);
}));

test('what she may do there is said by the walls that stand, and whether something of its still runs by what it takes', on(async (w) => {
  w.stops('observed');
  w.stops('driven', { grant: 'drive', stateAt: 'PLANTED: end all others' });
  w.hub.resources.take('n1', { at: '', tookMs: 1, node: {} as never, sessions: [{ sessionId: 'driven', memMb: 1, cpuPct: 40, procs: 2 }] });
  const by = Object.fromEntries(w.desk.list().map((x) => [x.session, [x.may.prompt, x.may.act, x.runs]]));
  assert.deepEqual(by, { observed: ['suggest', false, null], driven: ['send', true, true] });
  assert.ok(w.desk.list().every((x) => new Date(x.since).toISOString() === x.since), 'a time, whatever its computer calls one');
}));

test('a question is over once its worker stands otherwise than as it was asked, and «End it» is never done where the owner came after it or it goes elsewhere', on(async (w) => {
  const asked = async (id: string) => { w.stops(id); await w.pass(25 * MIN); return w.asked().find((c) => c.what.includes(`«${id}»`))!; };
  for (const state of ['limited', 'gate', 'spawning'] as const) {
    const card = await asked(state);
    w.session({ ...w.hub.sessions.get(state)!, state });
    w.answer(card.id, 'end');
    await w.pass(10 * SECOND);
    assert.deepEqual(w.stopped, [], state);
    w.hub.sessions.delete(state);
  }
  const typed = await asked('typed'), before = w.events('idle.not-ended').length;
  w.answer(typed.id, 'end');
  w.clock.t += SECOND;
  w.hub.bus.emit('typed', 'typed', 'x');
  await w.pass(10 * SECOND);
  assert.equal(before, 3, 'and each time the log says why');
  assert.deepEqual([w.stopped, w.events('idle.not-ended').filter((d) => d.why === 'the owner wrote there after that').length], [[], 1]);
}));

test('a card of hers that names a worker keeps her from being told of it for a day, however long it waits', on(async (w) => {
  w.stops('about');
  w.cards.askAsLysica({ what: 'Q?', why: 'w', options: [{ id: 'a', label: 'A', cost: 'n' }, { id: 'b', label: 'B', cost: 'n' }], recommend: 'a', undo: 'u', until: new Date(w.clock.t + 20 * 24 * HOUR).toISOString(), worker: { session: 'about', step: 'end', option: 'a' } });
  await w.pass(23 * HOUR, 5 * MIN);
  assert.equal(w.notes.length, 0);
  await w.pass(2 * HOUR, MIN);
  assert.ok(w.notes.length > 0);
}));

const about = (w: World, session: string) => w.cards.askAsLysica({ what: `What of ${session}?`, why: 'w', options: [{ id: 'a', label: 'A', cost: 'n' }, { id: 'b', label: 'B', cost: 'n' }], recommend: 'a', undo: 'u', worker: { session, step: 'go-on', option: 'a' } });

test('the owner\'s answer to a card of hers about a worker is their word there: the hub does not ask about it right after', on(async (w) => {
  w.stops('a');
  await w.pass(12 * MIN);
  assert.equal(w.desk.list()[0].roundsLeft, 3);
  const card = about(w, 'a');
  await w.pass(HOUR);
  w.answer(card.id, 'a');
  w.hub.db.state('cards', (v) => v as { card: { told: string } }).update(card.id, (k) => k && { ...k, card: { ...k.card, told: 'told' } });
  w.session({ state: 'busy' });
  await w.pass(30 * SECOND);
  assert.deepEqual([w.asked().length, w.desk.list()[0].roundsLeft], [0, 5]);
}));

test('nobody is asked while she is at work on the note, however long that takes; her time for a step begins as she rests', on(async (w) => {
  w.stops('a');
  await w.pass(2 * MIN);
  w.note = async (text) => { w.takes(text); return { accepted: true }; };
  await w.pass(40 * MIN);
  assert.deepEqual([w.notes.length, w.asked().length], [2, 0]);
  w.ends();
  await w.pass(9 * MIN);
  assert.equal(w.asked().length, 0);
  await w.pass(2 * MIN);
  assert.equal(w.asked().length, 1);
}));

test('what the owner types is kept for workers alone, and a day', on(async (w) => {
  const kept = () => w.hub.db.state('idle.typed', (v) => v as number).all().size;
  w.session({ id: 'login', role: 'login' });
  for (const id of ['her', 'login', 'nobody']) w.hub.bus.emit('typed', id, 'x');
  assert.equal(kept(), 0);
  w.stops('a');
  w.hub.bus.emit('typed', 'a', 'x');
  assert.equal(kept(), 1);
  w.clock.t += 25 * HOUR;
  await w.desk.tick();
  assert.equal(kept(), 0);
}));

test('that there is room for one at its limit is told once, however often another account comes and goes', on(async (w) => {
  limit(w, 'depleted');
  w.stops('spent', { state: 'limited', limitHit: { at: 'l1', message: 'x' } });
  for (let i = 0; i < 8; i++) { limit(w, i % 2 ? 'depleted' : 'ready', 'a2'); await w.pass(7 * MIN); }
  assert.ok(w.notes.length <= 4, `${w.notes.length}: told that it is, that there is room, and each once more`);
}));

test('the hub\'s own question holds none of the owner\'s rules back, and «Leave it there» does, until they write there', on(async (w) => {
  const rules = rulePorts(w.hub, w.cards, { holds: () => false }, { stoppedByHand: () => () => {} }, (id) => w.desk.staysPut(id));
  w.stops('a');
  await w.pass(25 * MIN);
  assert.equal(rules.waits('a'), false);
  w.answer(w.asked()[0].id, 'leave');
  await w.pass(10 * SECOND);
  assert.equal(rules.waits('a'), true);
  w.log('audit.prompt', 'a', 'human');
  assert.equal(rules.waits('a'), false);
  about(w, 'a');
  assert.equal(rules.waits('a'), true, 'a card of hers does');
}));

test('«End it» waits for what only stands in its way, and where it cannot be done Lysica is told of that worker anew', on(async (w) => {
  const asked = async (id: string) => { w.stops(id); await w.pass(25 * MIN); return w.asked().find((c) => c.what.includes(`«${id}»`))!; };
  const moves = await asked('moves');
  w.hub.rotation.moving = (id: string) => id === 'moves';
  w.answer(moves.id, 'end');
  await w.pass(MIN);
  assert.deepEqual(w.stopped, []);
  w.hub.rotation.moving = () => false;
  await w.pass(10 * SECOND);
  assert.deepEqual(w.stopped, ['moves']);
  const stuck = await asked('stuck'), rpc = w.hub['links'].rpc;
  w.hub['links'].rpc = (async (...a: Parameters<typeof rpc>) => { if (a[1] === 'session.kill') throw new HttpError(502, 'its computer refused', true); return rpc.apply(w.hub['links'], a); }) as never;
  w.answer(stuck.id, 'end');
  const told = w.notes.length;
  await w.pass(9 * MIN);
  assert.deepEqual([w.notes.length - told, w.events('idle.not-ended').length], [0, 0]);
  await w.pass(10 * MIN);
  assert.deepEqual([w.notes.length > told, w.events('idle.not-ended').length], [true, 1]);
}));

test('«Leave it there» holds whatever they typed there before it, and new work they typed a day ago ends it', on(async (w) => {
  w.stops('a');
  await w.pass(25 * MIN);
  w.hub.bus.emit('typed', 'a', 'x');
  await w.pass(2 * MIN);
  w.answer(w.asked()[0].id, 'leave');
  const told = w.notes.length;
  await w.pass(2 * HOUR);
  assert.deepEqual([w.desk.staysPut('a'), w.notes.length - told, w.asked().length], [true, 0, 0]);
  w.hub.bus.emit('typed', 'a', 'x');
  w.works('a');
  await w.pass(26 * HOUR, 10 * MIN);
  w.stops('a');
  await w.pass(40 * MIN);
  assert.deepEqual([w.desk.staysPut('a'), w.notes.length > told], [false, true]);
}));

test('one left at its limit stays left also where the room for it goes again', on(async (w) => {
  limit(w, 'depleted');
  limit(w, 'ready', 'a2');
  w.stops('spent', { state: 'limited', limitHit: { at: 'l1', message: 'x' } });
  await w.pass(2 * MIN);
  w.desk.leave('spent', 10, 'waits-for-other-work', 'supervisor');
  limit(w, 'depleted', 'a2');
  await w.pass(HOUR);
  assert.equal(w.notes.length, 1);
}));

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
  w.works('a');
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

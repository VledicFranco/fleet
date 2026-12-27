// Lysica is told when tasks she started ended (A-25, ADR-041): within a minute, all of them in one note, once, between her turns, with no word of a
// brief, and never of what was canceled, is the owner's or a routine's. What a restart, a release, a lost note or another session of hers does to it is here too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { endUnseen, TASK_RESIDUALS, TASKS_NOTE } from '@fleet/protocol';
import { nodeError } from '../errors.ts';
import { LYSICA_RETIRED } from '../fleet/index.ts';
import { residualOf } from '../rules/index.ts';
import { MIN, SECOND, world, type World } from './told.testkit.ts';
import { endedWork } from './told.ts';
import { endedNote, type TaskEnd } from './words.ts';

const on = (run: (w: World) => Promise<void>) => async () => { const w = world(); try { await run(w); } finally { w.done(); } };
/** What a note says of itself where it is on an end that a note before it was typed for. */
const REPEAT = 'Some of these may be a repeat: an earlier note on them was lost, or the turn on it broke off. Before you file one again, look whether that was done already: in fleet_tasks, and what each newer one is for in fleet_task_brief.';
/** The lines of a note that name a task. */
const named = (note: string): string[] => note.split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2));

test('A-25 AC-1: two tasks of hers, one solved and one not, are one note within a minute of the first end: number, outcome, tries and the closed word for why not, what failed first', on(async (w) => {
  await w.pass(MIN);
  await w.ended();
  await w.pass(20 * SECOND);
  await w.ended(false);
  await w.pass(40 * SECOND);
  assert.deepEqual(w.notes, [[
    '[Fleet] This is Fleet itself, not the owner: tasks you started ended. 2 (note 1 on tasks):',
    '- task 2: not solved, 1 try, check_failed',
    '- task 1: solved, 1 try',
    'What each was for is in fleet_task_brief. One that is not solved is yours first: decide now what you do about it, and where the same work failed twice ask the owner instead of filing it a third time. Then tell the owner, in one short sentence for each: what they have now, or what is missing and what you do about it. Leave out what they know already.',
  ].join('\n')]);
  assert.deepEqual(w.db.auditEvents().filter((e) => e.kind === 'audit.prompt').map((e) => [e.actor, (e.data as { reason?: string }).reason]), [['system', 'tasks that ended']]);
  await w.pass(3 * 60 * MIN);
  assert.equal(w.notes.length, 1, 'once');
}));

test('A-25 AC-1: while she is at work or the owner writes to her nothing goes in; once she is between turns, within a minute, all that ended meanwhile is one note', on(async (w) => {
  w.session({ state: 'busy' });
  for (let i = 0; i < 3; i++) { await w.ended(i !== 1); await w.pass(5 * MIN); }
  assert.deepEqual(w.notes, []);
  w.session();
  for (let i = 0; i < 12; i++) { w.queue.ownerWrites(); await w.pass(5 * SECOND); }
  assert.deepEqual(w.notes, [], 'their words go first');
  await w.pass(MIN);
  assert.deepEqual(w.notes.map(named), [['task 2: not solved, 1 try, check_failed', 'task 1: solved, 1 try', 'task 3: solved, 1 try']]);
}));

test('A-25 AC-1: no number of notes on events and workers holds hers on ended work back, and hers hold none of those back', on(async (w) => {
  w.db.state('notes.typed', (v) => v).set('lysica', Array.from({ length: 12 }, () => ({ at: w.clock.t, of: 'workers' })));
  for (let i = 0; i < 13; i++) { await w.ended(); await w.pass(MIN); }
  assert.equal(w.notes.length, 13);
  assert.deepEqual([w.queue.room('workers').hour, w.queue.room('workers').held], [12, 'hour'], 'as before them');
  await w.pass(60 * MIN);
  assert.deepEqual(w.queue.room('events'), { hour: 0, day: 12, held: null });
}));

test('A-25 AC-1: what the owner confirmed themself says so, one that never got a worker too, and a reason is its closed word alone', () => {
  const end = (over: Partial<TaskEnd>): TaskEnd => ({ id: 1, solved: false, owner: false, tries: 1, why: null, ...over });
  assert.deepEqual(named(endedNote([end({ id: 3, solved: true, owner: true, tries: 2 }), end({ id: 1, tries: 0, why: 'deadline' }), end({ id: 2 })], 1)), ['task 1: not solved, never begun, deadline', 'task 2: not solved, 1 try', 'task 3: solved, 2 tries, confirmed by the owner']);
  assert.deepEqual(['deadline: it never had room (n1 has no room: planted)', 'owner_rejected', 'deadlines are planted', 'retry waits: planted', null].map(residualOf), ['deadline', 'owner_rejected', null, null, null]);
});

test('A-25 AC-1: twenty are named, those that failed first, and the rest counted: the longest note stays short enough to be found in her log', () => {
  const why = [...TASK_RESIDUALS].sort((a, b) => b.length - a.length)[0];
  const ends = Array.from({ length: 60 }, (_, i): TaskEnd => ({ id: 1_000_000 + i, solved: i < 40, owner: i < 40, tries: 5, why: i < 40 ? null : why }));
  const note = endedNote(ends, 1_000_000, true);
  assert.ok(note.length < 2000, `${note.length} characters`);
  assert.deepEqual([named(note).length, named(note).every((l) => l.includes('not solved')), note.includes('\nand 40 more, in fleet_tasks\n')], [20, true, true]);
  assert.ok(note.startsWith(TASKS_NOTE.begins) && note.endsWith(TASKS_NOTE.ends), 'what the page knows it by');
});

test('A-25 AC-1: her record names the event in which she took the note, at once, while her turn on it still goes on; until then she is still to be told', on(async (w) => {
  let took = 0;
  w.note = async (text) => { took = w.takes(text); return { accepted: true }; };
  const { id } = await w.ended();
  const going = await w.begins();
  assert.deepEqual(w.toldIn(id, going.id), [null, undefined]);
  for (let i = 0; i < 10 && !w.notes.length; i++) await w.pass(5 * SECOND);
  assert.deepEqual([w.notes.length, w.hub.sessions.get('her')?.state, w.toldIn(id)], [1, 'busy', [took]], 'at the very look that typed it: she may answer before the next');
  assert.deepEqual(w.events('task.told').map((e) => [e.sessionId, e.data]), [['her', { tasks: [id] }]]);
  const now = w.db.tasks.get(id)!;
  assert.deepEqual([endUnseen(now, took - 1), endUnseen(now, w.ends()), endUnseen(going, 0)], [true, false, false], 'seen with the first reply of hers after it');
}));

test('A-25 AC-1: a note she never took, or whose turn an error broke off, is typed again after 1 and 5 minutes; given up after three, which is told', on(async (w) => {
  const how = [() => {}, (text: string) => { w.takes(text); w.ends('hook.StopFailure'); }, () => {}];
  w.note = async (text) => { how.shift()?.(text); return { accepted: true }; };
  const { id } = await w.ended();
  await w.pass(50 * SECOND);
  assert.deepEqual([w.notes.length, w.toldIn(id)], [1, [null]]);
  await w.pass(75 * SECOND);
  assert.equal(w.notes.length, 2);
  await w.pass(30 * SECOND);
  assert.deepEqual(w.toldIn(id), [null], 'her turn on it broke off: she is still to be told');
  await w.pass(3 * MIN);
  assert.equal(w.notes.length, 2, 'not before five minutes');
  await w.pass(3 * MIN);
  const [failed, ...more] = w.events('task.telling.failed');
  assert.deepEqual([w.notes.length, failed.data, more], [3, { error: 'typed 3 times: nothing says she took it', again: false, tasks: [id] }, []]);
  assert.deepEqual([w.toldIn(id), endUnseen(w.db.tasks.get(id)!, w.ends())], [[null], true], 'she was not told: the owner sees it on the page until she is');
  await w.pass(60 * MIN);
  assert.equal(w.notes.length, 3, 'also after a turn of hers: nothing said that she took one, so nothing would say it of the next');
  back(w);
  const next = await w.ended();
  await w.pass(MIN);
  const [told] = w.toldIn(next.id);
  assert.deepEqual([named(w.notes[3]).length, typeof told, w.toldIn(id)], [2, 'number', [told]], 'it goes along with the next one that ends');
  await w.ended();
  await w.pass(MIN);
  assert.deepEqual(w.notes.map((n) => n.split('\n').includes(REPEAT)), [false, true, true, true, false], 'each after the first may be a repeat, and says so; not the one on what ended since');
}));

/** Her turn on each note breaks off, as while the network is away. */
const away = (w: World) => { w.note = async (text) => { w.takes(text); w.ends('hook.StopFailure'); return { accepted: true }; }; };
const back = (w: World) => { w.note = async (text) => { w.takes(text); w.ends(); return { accepted: true }; }; };

test('A-25 AC-1: an end that comes while notes on another did not go in waits for none of those, and has three tries of its own', on(async (w) => {
  away(w);
  const first = await w.ended();
  await w.pass(2 * MIN);
  assert.equal(w.notes.length, 2);
  const second = await w.ended(false);
  await w.pass(MIN);
  assert.deepEqual(w.notes.slice(2).map(named), [['task 2: not solved, 1 try, check_failed', 'task 1: solved, 1 try']], 'within a minute, not after the five of the one before');
  assert.deepEqual(w.events('task.telling.failed').map((e) => e.data), [{ error: 'typed 3 times: her turn on it broke off', again: false, tasks: [first.id] }], 'the first alone is given up');
  back(w);
  await w.pass(2 * MIN);
  assert.deepEqual(w.notes.slice(3).map((n) => named(n).length), [2], 'the one given up goes along');
  const [told] = w.toldIn(second.id);
  assert.deepEqual([typeof told, w.toldIn(first.id)], ['number', [told]]);
  await w.pass(3 * 60 * MIN);
  assert.equal(w.notes.length, 4);
}));

test('A-25 AC-1: given up as every turn of hers broke off, they are told once one of her turns has ended again; with none in between there is no fourth note', on(async (w) => {
  away(w);
  const { id } = await w.ended(false);
  await w.pass(3 * 60 * MIN);
  assert.equal(w.notes.length, 3);
  w.takes('What is the weather?');
  w.ends('hook.Stop', 'her', 'Sunny.');
  await w.pass(MIN);
  assert.equal(w.notes.length, 4);
  await w.pass(3 * 60 * MIN);
  assert.deepEqual([w.notes.length, w.events('task.telling.failed').length], [4, 1], 'one for each such turn, said once');
  back(w);
  w.takes('And tomorrow?');
  w.ends();
  await w.pass(3 * 60 * MIN);
  assert.deepEqual([w.notes.length, typeof w.toldIn(id)[0]], [5, 'number']);
}));

test('A-25 AC-1: a session that takes her place after notes that did not go in has three tries of its own, also on what was given up', on(async (w) => {
  for (const given of [2, 3]) {
    away(w);
    const { id } = await w.ended(), before = w.notes.length, her = `her${given}`;
    await w.pass(given === 2 ? 2 * MIN : 60 * MIN);
    assert.equal(w.notes.length - before, given);
    w.db.setSetting(LYSICA_RETIRED, JSON.stringify([...w.hub.sessions.values()].filter((s) => s.role === 'supervisor').map((s) => s.id)));
    w.session({ id: her, createdAt: `2027-01-0${given}T00:00:00Z` });
    w.note = async (text) => { w.takes(text, her); w.ends(w.notes.length - before - given < 3 ? 'hook.StopFailure' : 'hook.Stop', her); return { accepted: true }; };
    await w.pass(20 * MIN);
    assert.deepEqual([w.notes.length - before - given, typeof w.toldIn(id)[0]], [3, 'number'], her);
  }
}));

test('A-25 AC-1: the session before is her again before the one that took her place was told: it is told, whatever it had been typed before', on(async (w) => {
  const how = ['hook.StopFailure', 'hook.StopFailure', 'session.started'];
  w.note = async (text) => { w.takes(text); w.ends(how.shift()); return { accepted: true }; };
  const { id } = await w.ended(false);
  await w.pass(2 * MIN);
  assert.equal(w.notes.length, 2);
  let there = 0;
  const cut = w.note;
  w.note = async (text) => { const r = await cut(text); w.db.setSetting(LYSICA_RETIRED, JSON.stringify(['her'])); w.session({ id: 'new', createdAt: '2027-01-02T00:00:00Z' }); w.note = async () => { there++; throw nodeError('words stand in its prompt box'); }; return r; };
  await w.pass(6 * MIN);
  assert.ok(there > 0, 'the newer one is asked to take it, and her computer refuses');
  w.session({ id: 'new', createdAt: '2027-01-02T00:00:00Z', state: 'exited' });
  w.db.setSetting(LYSICA_RETIRED, JSON.stringify(['new']));
  w.session();
  back(w);
  const before = w.notes.length;
  await w.pass(2 * MIN);
  assert.deepEqual([w.notes.slice(before).map((n) => n.split('\n').includes(REPEAT)), typeof w.toldIn(id)[0]], [[true], 'number']);
}));

test('A-25 AC-1: her claude ends in the middle of her turn on the note and she is woken in the same conversation, or is moved to another account: she is told once more, and no answer to the owner counts for it', on(async (w) => {
  for (const [k, gone] of [['session.exited', 'session.started', 'session.revived'], ['session.started', 'session.handoff']].entries()) {
    w.note = async (text) => { w.takes(text); return { accepted: true }; };
    const { id } = await w.ended(false), before = w.notes.length;
    await w.pass(MIN);
    assert.deepEqual([w.notes.length - before, typeof w.toldIn(id)[0]], [1, 'number']);
    for (const kind of gone) w.log(kind, 'her');
    w.session();
    back(w);
    if (k) { w.takes('What is the weather?'); w.ends('hook.Stop', 'her', 'Sunny.'); assert.deepEqual(endedWork(w.db).filter((x) => x.tasks.includes(id)), []); }
    await w.pass(60 * MIN);
    assert.deepEqual([w.notes.length - before, endedWork(w.db).filter((x) => x.tasks.includes(id)).map((x) => x.text)], [2, ['Said.']], gone.join());
  }
}));

test('A-25 AC-1: her turn on the note hits a limit, no other account is free, and the owner has her go on in words of their own: she is told once more, and that note says that it may be a repeat', on(async (w) => {
  w.note = async (text) => { w.takes(text); w.log('hook.StopFailure', 'her'); w.session({ state: 'limited' }); return { accepted: true }; };
  const { id } = await w.ended(false);
  await w.pass(3 * 60 * MIN);
  w.log('hook.UserPromptSubmit', 'her', { prompt: 'continue', sentBy: 'human' });
  w.ends('hook.Stop', 'her', 'Task 1 failed; I filed it again as task 2.');
  assert.deepEqual([w.notes.length, endedWork(w.db)], [1, []], 'nothing says that this was about the note');
  back(w);
  await w.pass(60 * MIN);
  assert.deepEqual(w.notes.map((n) => [named(n), n.split('\n').includes(REPEAT)]), [false, true].map((again) => [['task 1: not solved, 1 try, check_failed'], again]));
  assert.deepEqual(endedWork(w.db).map((x) => [x.text, x.tasks]), [['Said.', [id]]]);
}));

test('A-25 AC-7: of what she said of ended work the owner is given the newest eight sentences: a note she was interrupted at takes the place of none', on(async (w) => {
  let k = 0;
  w.note = async (text) => {
    w.takes(text);
    if (++k !== 5) w.ends('hook.Stop', 'her', `Note ${k}.`);
    else { w.session(); w.takes('What is the weather?'); w.ends('hook.Stop', 'her', 'Sunny.'); }
    return { accepted: true };
  };
  const said = () => endedWork(w.db).map((x) => x.text);
  for (let i = 0; i < 9; i++) { await w.ended(); await w.pass(MIN); }
  assert.deepEqual([w.notes.length, said()], [9, [1, 2, 3, 4, 6, 7, 8, 9].map((n) => `Note ${n}.`)]);
  await w.ended();
  await w.pass(MIN);
  assert.deepEqual(said(), [2, 3, 4, 6, 7, 8, 9, 10].map((n) => `Note ${n}.`), 'the oldest makes room');
}));

test('A-25 AC-1: her account runs out in the middle of her turn on the note, and Fleet has her go on with it on another: that turn is not over before, so she is told once', on(async (w) => {
  w.note = async (text) => { w.takes(text); w.log('hook.StopFailure', 'her'); w.log('session.started', 'her'); w.hub.queueResume('her', 'continue'); w.session(); return { accepted: true }; };
  const { id } = await w.ended();
  await w.pass(5 * MIN);
  w.hub.queueResume('her', null);
  w.log('hook.UserPromptSubmit', 'her', { prompt: 'continue', sentBy: 'system' });
  w.ends('hook.Stop', 'her', 'It is done.');
  await w.pass(60 * MIN);
  assert.deepEqual([w.notes.length, endedWork(w.db).map((x) => [x.text, x.tasks])], [1, [['It is done.', [id]]]]);
}));

test('A-25 AC-1: one her computer refused was not typed: it is offered again, and said once', on(async (w) => {
  let refuses = 4;
  const take = w.note;
  w.note = async (text) => { if (refuses-- > 0) throw nodeError('words stand in its prompt box'); return take(text); };
  await w.ended();
  await w.pass(2 * MIN);
  assert.deepEqual([w.notes.length, w.events('task.telling.failed').map((e) => e.data)], [5, [{ error: 'words stand in its prompt box', again: true }]]);
  assert.ok(!w.notes[4].includes(REPEAT), 'no note before it can have reached her');
}));

test('A-25 AC-2: a hub that goes away between the end and the note leaves it to the next one, which tells her once', on(async (w) => {
  const { id } = await w.ended(false);
  const b = w.restart();
  try {
    await b.pass(MIN);
    assert.deepEqual([w.notes, b.notes.map(named)], [[], [['task 1: not solved, 1 try, check_failed']]]);
    const c = b.restart();
    try {
      await c.pass(60 * MIN);
      assert.deepEqual([c.notes, typeof c.toldIn(id)[0]], [[], 'number'], 'nor does the one after it');
    } finally { c.close(); }
  } finally { b.close(); }
}));

test('A-25 AC-2: a hub that goes away as the note is typed, before it hears that she took it, has not told her in vain: the next one reads it off her log', on(async (w) => {
  let typed = '', answered = () => {};
  w.note = (text) => { typed = text; return new Promise((r) => { answered = () => r({ accepted: true }); }); };
  const { id } = await w.ended();
  w.clock.t += 40 * SECOND;
  await w.teller.tick(); // sees her rest
  w.clock.t += 20 * SECOND;
  void w.teller.tick();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(w.notes.length, 1);
  const b = w.restart();
  answered();
  try {
    const took = b.takes(typed);
    b.ends();
    await b.pass(60 * MIN);
    assert.deepEqual([b.notes, b.toldIn(id)], [[], [took]]);
  } finally { b.close(); }
}));

test('A-25 AC-2: of two hubs in a release only the one that serves tells her', on(async (w) => {
  await w.ended();
  const b = world(w.dir, w.clock);
  try {
    b.teller.standby();
    await b.pass(MIN);
    assert.deepEqual(b.notes, [], 'on trial it tells nothing, however long the note is due');
    w.teller.standby();
    b.teller.serve();
    for (let i = 0; i < 24; i++) { w.clock.t += 5 * SECOND; await w.teller.tick(); await b.teller.tick(); }
    assert.deepEqual([w.notes.length, b.notes.length], [0, 1], 'nor does the one that handed over, though it looks first');
  } finally { b.close(); }
}));

test('A-25 AC-2: a session that takes her place is told only of what the one before never heard to its end', on(async (w) => {
  const first = await w.ended();
  await w.pass(MIN);
  w.note = async (text) => { w.takes(text); return { accepted: true }; }; // her turn on it never ends
  const second = await w.ended();
  await w.pass(MIN);
  assert.equal(w.notes.length, 2);
  const [heard] = w.toldIn(first.id);
  w.db.setSetting(LYSICA_RETIRED, JSON.stringify(['her']));
  w.session({ id: 'new', createdAt: '2027-01-02T00:00:00Z' });
  w.note = async (text) => { w.takes(text, 'new'); w.ends('hook.Stop', 'new'); return { accepted: true }; };
  await w.pass(MIN);
  assert.deepEqual(w.notes.slice(2).map(named), [[`task ${second.id}: solved, 1 try`]]);
  assert.deepEqual(w.notes.map((n) => n.split('\n').includes(REPEAT)), [false, false, true], 'the one before may have done something about it');
  await w.pass(60 * MIN);
  assert.deepEqual([w.notes.length, w.toldIn(first.id)], [3, [heard]]);
}));

test('A-25 AC-3: no word of the objective, the output, the folder, the key or what its computer said is in the note', on(async (w) => {
  const P = 'PLANTED';
  away(w);
  await w.ended(true, { objective: `${P} read this`, output: `${P} file`, cwd: `/w/${P}`, key: `${P}-key`, done: { kind: 'file', path: `${P}.md`, contains: P } });
  const waits = await w.begins({ objective: P, output: P, cwd: `/w/${P}2` });
  w.db.tasks.update(waits.id, { attempts: 1 }, { attempts: 0, reason: `${P} has no room` });
  w.db.tasks.update(waits.id, { attempts: 0 }, { status: 'queued', sessionId: null });
  w.hub.nodes.get('n1')!.online = false;
  w.clock.t += 121 * MIN;
  await w.runner.tick();
  w.hub.nodes.get('n1')!.online = true;
  assert.match(w.db.tasks.get(waits.id)!.reason!, /^deadline: .*PLANTED/);
  await w.pass(MIN);
  assert.equal(w.notes.length, 1);
  assert.doesNotMatch(w.notes[0], /planted/i);
  assert.deepEqual(named(w.notes[0]), ['task 2: not solved, never begun, deadline', 'task 1: solved, 1 try']);
  await w.pass(2 * MIN);
  assert.deepEqual([w.notes.length, w.notes[1].includes(REPEAT), /planted/i.test(w.notes[1])], [2, true, false], 'nor in the one that may be a repeat');
}));

test('A-25 AC-4: nothing is told of one that was canceled, one the owner filed, a routine\'s run, or one that ended under a release before this one', on(async (w) => {
  const canceled = await w.begins(), theirs = await w.finishes(await w.begins({}, 'human')), run = await w.ended(false, { key: 'routine:3:2027-01-01T07:00:00Z:1' });
  w.runner.cancel(canceled.id, 'human');
  const before = await w.ended();
  w.db['db'].exec(`UPDATE tasks SET told_in = NULL WHERE id = ${before.id}`); // as a release that does not know the column leaves it
  const ids = [canceled.id, theirs.id, run.id, before.id];
  assert.deepEqual(ids.map((id) => w.db.tasks.get(id)!.status), ['canceled', 'solved', 'residual', 'solved']);
  await w.pass(60 * MIN);
  assert.deepEqual([w.notes, w.toldIn(...ids)], [[], [undefined, undefined, undefined, undefined]]);
  const b = w.restart();
  try { await b.pass(60 * MIN); assert.deepEqual(b.notes, [], 'nor by the next hub'); } finally { b.close(); }
}));

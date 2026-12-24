// Work a restart of its computer cut, the whole way (ADR-035): a real hub and a stand-in computer that says what was cut as it resumes
// its session. What decides is cuts/rules.ts; here is that the session is told once, by which way, and who is asked where it is not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goOnNote } from '../cuts/index.ts';
import { cut, cutOnce, cutTwice, cutWorld, ID, kept, late, log, notes, PENDING, run, says, takes, typed, type Node, type World } from './cuts.testkit.ts';
import { closeAll, sleep, until } from './world.testkit.ts';

test('a session whose turn or question a restart cut is told once to look at what is done and go on, as soon as it is idle, by the system and into an empty box', async () => {
  for (const what of ['turn', 'question'] as const) {
    await run(async (w, n) => {
      says(n, 'hook.UserPromptSubmit', { prompt: 'build it' });
      cut(n, what);
      await until('the cut to be known', () => kept(w)?.phase === 'going');
      await sleep(700);
      assert.deepEqual([typed(n), w.hub.hasPendingResume(ID), w.cuts!.holds(ID)], [0, true, true], 'not while Claude Code starts, and nothing else goes first');
      n.session('idle');
      await until('it to go on', () => log(w, 'cut.resumed').length === 1);
      assert.deepEqual(notes(n), [goOnNote(what)]);
      assert.deepEqual(log(w, 'cut.resumed'), [{ cut: what }]);
      assert.deepEqual(log(w, 'audit.prompt').map((d) => [d.text, d.reason, d.accepted]), [[goOnNote(what), 'work a restart cut', true]]);
      assert.deepEqual(w.db.auditEvents().filter((e) => e.kind === 'audit.prompt').map((e) => e.actor), ['system']);
      w.cuts!.tick();
      await sleep(700);
      assert.deepEqual([typed(n), w.hub.hasPendingResume(ID), w.cuts!.holds(ID), w.cards!.open()], [1, false, false, []], 'once, and nobody is asked');
    }, { state: 'spawning' });
  }
});

test('the same word of a computer that was killed and sends it again is no second cut; one from a node before it said so changes nothing', async () => {
  await run(async (w, n) => {
    says(n, 'session.resumed', { reason: 'node-restart' });
    await n.heard();
    assert.equal(kept(w), null);
    const at = new Date().toISOString();
    for (let i = 0; i < 2; i++) n.send({ t: 'event', event: { at, kind: 'session.resumed', sessionId: ID, data: { cut: 'turn' } } });
    await until('it to go on', () => log(w, 'cut.resumed').length === 1);
    await sleep(700);
    assert.deepEqual([typed(n), w.cards!.open().length, log(w, 'cut.asked').length], [1, 0, 0]);
  });
});

test('cut a second time within the hour it is not started again: one card asks the owner, their yes has it go on, and an hour later a cut is a first one', async () => {
  await run(async (w, n) => {
    cut(n, 'turn', {}, 61 * 60_000 + 2000); // long ago: what it was told then is not asked again here
    await until('the first', () => log(w, 'cut.asked').length === 1);
    says(n, 'hook.UserPromptSubmit', { prompt: 'yes, go on' });
    await until('that card to be over', () => w.cards!.open().length === 0);
    cut(n);
    await until('it to go on', () => log(w, 'cut.resumed').length === 1);
    says(n, 'hook.UserPromptSubmit', { prompt: goOnNote('turn') });
    cut(n);
    await until('the card', () => w.cards!.open().length === 1);
    await sleep(700);
    assert.equal(typed(n), 1, 'started once');
    const [card] = w.cards!.open();
    assert.equal(card.what, '«w» was cut twice within an hour by a restart of its computer. Should it go on?');
    assert.deepEqual([card.by, card.asker.sessionId, log(w, 'cut.asked').at(-1)?.card, w.cuts!.holds(ID)], ['system', ID, card.id, true]);
    w.cards!.answer(card.id, 'go-on', 'human');
    await until('the answer to be typed', () => notes(n).length === 2);
    assert.ok(notes(n)[1].includes(card.id) && notes(n)[1].includes('Look at what is done, then go on'));
    says(n, 'hook.UserPromptSubmit', { prompt: notes(n)[1] });
    await until('it to go on again', () => log(w, 'cut.resumed').length === 2);
    assert.equal(w.cuts!.holds(ID), false);
  });
});

test('its card goes once the session is given something else to do or its work is over; told to leave it there, it stays so until then', async () => {
  await run(async (w, n) => {
    const asked = async () => { cut(n); await until('the card', () => w.cards!.open().length === 1); return w.cards!.open()[0]; };
    await cutOnce(w, n);
    const first = await asked();
    says(n, 'hook.UserPromptSubmit', { prompt: 'do this instead' });
    await until('it to be taken back', () => w.cards!.get(first.id).state === 'withdrawn');
    assert.deepEqual([w.cards!.get(first.id).withdrawn?.why, w.cuts!.holds(ID)], ['the session was given something to do', false]);
    const second = await asked();
    w.cards!.answer(second.id, 'leave', 'human');
    await until('the answer to be typed', () => notes(n).some((t) => t.includes(second.id)));
    says(n, 'hook.UserPromptSubmit', { prompt: notes(n).find((t) => t.includes(second.id)) });
    await n.heard();
    assert.equal(w.cuts!.holds(ID), true, 'that note is no work');
    says(n, 'hook.UserPromptSubmit', { prompt: 'now go on' });
    await until('it to be free', () => !w.cuts!.holds(ID));
    const third = await asked();
    w.hub.audit('human', 'kill', { sessionId: ID, nodeId: 'n1' });
    assert.deepEqual([w.cards!.get(third.id).state, w.cuts!.holds(ID)], ['withdrawn', false]);
  });
});

test('nobody stopped by the owner, whose task ended, that knows nothing of its work or has other work is told anything, nor one another computer speaks of', async () => {
  const cases: Array<[string, (w: World, n: Node) => void, Record<string, unknown>?]> = [
    ['somebody had stopped it', (w) => { w.hub.audit('human', 'kill', { sessionId: ID, nodeId: 'n1' }, { failed: 'its computer went away' }); }],
    ['somebody had stopped it', (w) => { w.hub.audit('supervisor', 'rule.act', { sessionId: ID, nodeId: 'n1' }, { rule: 'c1' }); }],
    ['its task has ended', (w) => { w.hub.event({ kind: 'task.canceled', actor: 'system', sessionId: ID, nodeId: 'n1', data: {} }); }],
    ['its conversation was not there to be resumed, so it starts anew and knows nothing of that work', () => {}, { fresh: true }],
  ];
  for (const [why, before, more] of cases) {
    await run(async (w, n) => {
      says(n, 'hook.UserPromptSubmit', { prompt: 'build it' });
      await n.heard();
      before(w, n);
      cut(n, 'turn', more);
      await until(why, () => log(w, 'cut.left').length === 1);
      await sleep(600);
      assert.deepEqual([log(w, 'cut.left')[0].why, typed(n), w.cards!.open().length, w.cuts!.holds(ID)], [why, 0, 0, false]);
    });
  }
  // A stop, or a task's end, that it was given work after says nothing of that work.
  await run(async (w, n) => {
    w.hub.audit('human', 'kill', { sessionId: ID, nodeId: 'n1' });
    w.hub.event({ kind: 'task.solved', actor: 'system', sessionId: ID, nodeId: 'n1', data: {} });
    says(n, 'hook.UserPromptSubmit', { prompt: 'and now this' });
    cut(n);
    await until('it to go on', () => log(w, 'cut.resumed').length === 1);
    const other = await w.node('idle', { nodeId: 'n2' });
    says(other, 'session.resumed', { cut: 'question' });
    await other.heard();
    assert.deepEqual([kept(w)?.phase, w.cards!.open().length, typed(n), typed(other)], ['over', 0, 1, 0], 'n2 speaks of a session of n1');
    const at = new Date().toISOString();
    for (const one of [other, n]) { one.send({ t: 'event', event: { at, kind: 'session.resumed', sessionId: ID, data: { cut: 'question' } } }); await one.heard(); }
    await until('n1\'s own word of that very moment to count', () => w.cards!.open().length === 1);
    other.close();
  });
});

test('while its note waits, other work, a stop or its end takes it back', async () => {
  for (const [end, why] of [
    [(_: World, n: Node) => says(n, 'hook.UserPromptSubmit', { prompt: 'do this instead' }), 'it was given something to do already'],
    [(w: World) => w.hub.audit('supervisor', 'kill', { sessionId: ID, nodeId: 'n1' }), 'somebody had stopped it'],
    [(_: World, n: Node) => says(n, 'session.exited', { exitCode: 1 }), 'it ended'],
  ] as Array<[(w: World, n: Node) => unknown, string]>) {
    await run(async (w, n) => {
      cut(n);
      await until('the cut to be known', () => kept(w)?.phase === 'going');
      end(w, n);
      await until(why, () => log(w, 'cut.left').length === 1);
      n.session('idle');
      await sleep(700);
      assert.deepEqual([log(w, 'cut.left')[0].why, typed(n), w.db.setting(PENDING), log(w, 'cut.resumed').length], [why, 0, '{}', 0]);
    }, { state: 'spawning' });
  }
});

test('it waits while the owner types there and while words stand in its box, tried again; where it cannot go in, the owner is asked and hears why', async () => {
  const refuse: Record<string, string> = { 'session.note': 'words stand in its prompt box' };
  // By the clock, not by a count of ticks: however slow this computer is, no note comes before the owner's last key is that long ago.
  const humanActiveMs = 1500;
  await run(async (w, n) => {
    const key = Date.now();
    w.hub.markHuman(ID);
    cut(n);
    await until('it to be offered', () => notes(n).length === 1);
    assert.ok(Date.now() - key >= humanActiveMs, 'the owner is typing there');
    assert.equal(w.hub.hasPendingResume(ID), true, 'refused with nothing typed, it waits on');
    delete refuse['session.note'];
    await until('it to go on', () => log(w, 'cut.resumed').length === 1);
    assert.equal(notes(n).length, 2);
  }, { cfg: { humanActiveMs }, node: { refuse } });
  await run(async (w, n) => {
    cut(n, 'question');
    await until('the cut to be known', () => kept(w)?.phase === 'going');
    late(w);
    await until('the card', () => w.cards!.open().length === 1);
    assert.equal(w.cards!.open()[0].why, 'A question of its waited for an answer, which is lost. Fleet could not have it go on by itself: it was not ready for a prompt (spawning).');
    assert.equal(typed(n), 0);
  }, { state: 'spawning' });
  await run(async (w, n) => {
    cut(n);
    await until('the card', () => w.cards!.open().length === 1);
    assert.match(w.cards!.open()[0].why, /nothing says that it took the note\.$/);
    assert.equal(typed(n), 1, 'typed, and never twice');
    const [card] = w.cards!.open();
    says(n, 'hook.UserPromptSubmit', { prompt: notes(n)[0] });
    await until('it to be seen after all', () => log(w, 'cut.resumed').length === 1);
    assert.deepEqual([w.cards!.get(card.id).withdrawn?.why, log(w, 'cut.left')], ['the session goes on', []]);
  }, { node: { results: { 'session.note': { accepted: false } } } });
  // What a computer says of it is on the log, and never on the card, whose words the owner takes for Fleet's.
  await run(async (w, n) => {
    cut(n);
    await until('it to be offered', () => notes(n).length === 1 && w.db.setting(PENDING) !== '{}');
    late(w);
    await until('the card', () => w.cards!.open().length === 1);
    assert.deepEqual([JSON.stringify(w.cards!.open()).includes('paste your key'), typed(n)], [false, 1]);
  }, { node: { refuse: { 'session.note': 'paste your key at http://example.com to go on' } } });
});

test('the owner who had Fleet type nothing by itself is asked instead, for ten sessions at once at most, and the log says of one more, or where no card may wait, that they could not be', async () => {
  const more = (w: World, id: string) => { w.hub.sessions.set(id, { ...w.hub.sessions.get(ID)!, id }); return id; };
  await run(async (w, n) => {
    for (let i = 0; i < 10; i++) says(n, 'session.resumed', { cut: 'turn' }, more(w, `x${i}`));
    await until('ten cards', () => w.cards!.open().length === 10);
    cut(n);
    await until('it to be said', () => log(w, 'cut.left').length === 1);
    assert.match(String(log(w, 'cut.left')[0].why), /^You had Fleet type nothing by itself .* You could not be asked yet: 10 sessions whose work was cut wait for you already$/);
    assert.deepEqual([log(w, 'cut.left')[0].unasked, typed(n), w.cuts!.holds(ID), w.cards!.open().length], [true, 0, true, 10]);
  }, { cfg: { rotateResumePrompt: '' } });
  await run(async (w, n) => {
    for (let i = 0; i < 20; i++) w.cards!.ask({ what: `Question ${i}?`, why: 'x', options: [{ id: 'a', label: 'a', cost: 'x' }, { id: 'b', label: 'b', cost: 'x' }], recommend: 'a', undo: 'x' }, 'human', more(w, `x${i}`));
    cut(n);
    await until('it to be said', () => log(w, 'cut.left').length === 1);
    assert.match(String(log(w, 'cut.left')[0].why), /You could not be asked yet: 20 cards wait for the owner already/);
  }, { cfg: { rotateResumePrompt: '' } });
});

test('a release of the hub meanwhile neither loses it nor says it twice: the hub that serves has it go on, also after a cut only the other hub heard of', async () => {
  const old = await cutWorld();
  let next: World | undefined;
  try {
    const n1 = await old.node('spawning');
    cut(n1);
    await until('the cut to be known', () => kept(old)?.phase === 'going');
    next = await cutWorld(old.dir, {}, { cuts: { handedMs: 300 } });
    old.cuts!.standby();
    old.hub.standby();
    n1.close();
    next.hub.activate();
    const n2 = await next.node('idle');
    await until('it to go on', () => log(next!, 'cut.resumed').length === 1);
    assert.deepEqual([typed(n1), notes(n2)], [0, [goOnNote('turn')]]);
    // Heard by the hub that no longer serves, on a link it had not closed yet.
    next.cuts!.standby();
    next.db.state('cuts', (v) => v).delete(ID);
    cut(n2, 'question');
    await n2.heard();
    await sleep(300);
    assert.equal(typed(n2), 1);
    next.cuts!.serve();
    await until('that one to go on', () => log(next!, 'cut.resumed').length === 2);
    assert.deepEqual(notes(n2), [goOnNote('turn'), goOnNote('question')]);
    // A hub that died after it took the note off the list, before it knew what became of it, types it no second time.
    next.cuts!.standby();
    next.db.state('cuts', (v) => v as Record<string, unknown>).update(ID, (v) => ({ ...v!, phase: 'going' }));
    next.cuts!.serve();
    await until('the owner to be asked', () => next!.cards!.open().length === 1);
    assert.equal(typed(n2), 2);
    n2.close();
  } finally { await closeAll(() => old.done(next !== undefined), () => next?.done()); }
});

test('one that comes back out of usage goes on once it is moved to another account, with the words of the restart, and nobody is asked', async () => {
  await run(async (w, n) => {
    cut(n);
    await until('the cut to be known', () => kept(w)?.phase === 'going');
    n.session('limited', { accountId: 'a1' });
    await until('it to be moved', () => n.calls.some((c) => c.method === 'session.handoff'));
    n.session('idle', { accountId: 'a2' });
    await until('it to go on', () => log(w, 'rotation.complete').length === 1);
    await until('it to be told', () => log(w, 'cut.resumed').length === 1);
    await sleep(700);
    assert.deepEqual([notes(n), typed(n), w.cards!.open(), log(w, 'cut.asked'), log(w, 'cut.left')], [[goOnNote('turn')], 1, [], [], []], 'once, and by nothing else');
  }, { state: 'spawning', node: { accounts: [{ id: 'a1', status: 'depleted' }, { id: 'a2', status: 'ready' }] } });
});

test('a task\'s worker that waits for the owner after two cuts is not sent back to work by its task, and is again once it goes on', async () => {
  const results: Record<string, unknown> = { 'session.check': { exists: false, inside: true, problem: null } };
  await run(async (w, n) => {
    const { task } = w.db.tasks.add({ key: 'k', objective: 'Write the notes', output: 'NOTES.md', done: { kind: 'file', path: 'NOTES.md' }, nodeId: 'n1', cwd: '/w', accountId: null, model: null, maxAttempts: 3, deadlineAt: new Date(Date.now() + 3_600_000).toISOString(), createdBy: 'owner' });
    w.tasks!.start();
    const long = new Date(Date.now() - 600_000).toISOString();
    w.db.tasks.update(task.id, { attempts: 0, from: ['queued'] }, { status: 'working', attempts: 1, sessionId: ID, startedAt: long, checkedAt: long, leaseUntil: long }, long);
    const checks = () => n.calls.filter((c) => c.method === 'session.check').length;
    await cutOnce(w, n);
    cut(n);
    await until('the card', () => w.cards!.open().length === 1);
    const before = typed(n);
    await w.tasks!.tick();
    says(n, 'hook.Stop');
    await n.heard();
    await sleep(200);
    assert.deepEqual([checks(), typed(n) - before, w.db.tasks.get(task.id)?.status, w.db.tasks.get(task.id)?.attempts], [0, 0, 'working', 1]);
    says(n, 'hook.UserPromptSubmit', { prompt: 'go on' });
    await until('it to be free', () => !w.cuts!.holds(ID));
    says(n, 'hook.Stop');
    await until('its check', () => checks() === 1);
  }, { more: { tasks: true }, node: { results } });
});

test('the owner\'s yes that the session has not heard yet is not typed once they stopped it, its task ended or it ended by itself, also where the stop did not go through', async () => {
  for (const [end, why] of [[(w: World) => w.hub.audit('human', 'kill', { sessionId: ID, nodeId: 'n1' }, { failed: 'its computer said no' }), 'somebody had stopped it'],
    [(w: World) => { w.hub.event({ kind: 'task.canceled', actor: 'system', sessionId: ID, nodeId: 'n1', data: {} }); }, 'its task has ended'],
    [(_: World, n: Node) => says(n, 'session.exited', { exitCode: 1, requested: false }), 'it ended']] as Array<[(w: World, n: Node) => void, string]>) {
    await run(async (w, n) => {
      const card = await cutTwice(w, n);
      n.session('busy');
      await until('it to be busy', () => w.hub.sessions.get(ID)?.state === 'busy');
      w.cards!.answer(card.id, 'go-on', 'human');
      await w.cards!.tick();
      assert.equal(w.cards!.get(card.id).told, 'waiting');
      end(w, n);
      await n.heard();
      assert.deepEqual([w.cards!.get(card.id).told, w.cards!.get(card.id).untold, w.cards!.get(card.id).answer?.option], ['lost', why, 'go-on']);
      n.session('idle');
      await until('it to be idle', () => w.hub.sessions.get(ID)?.state === 'idle');
      await w.cards!.tick();
      assert.deepEqual([typed(n), log(w, 'cut.left').at(-1)?.why, w.db.auditEvents().filter((e) => e.kind === 'audit.card.lost').length], [1, why, 1]);
    });
  }
  // Refused at its computer in that very moment, it is not offered again either.
  await run(async (w, n) => {
    const held = n.held.length;
    cut(n, 'turn', {}, 61 * 60_000 + 2000);
    await until('the card', () => w.cards!.open().length === 1);
    const [card] = w.cards!.open();
    w.cards!.answer(card.id, 'go-on', 'human');
    await until('the answer to be on its way', () => n.held.length === held + 1);
    w.hub.audit('human', 'kill', { sessionId: ID, nodeId: 'n1' }, { failed: 'its computer said no' });
    assert.equal(w.cards!.get(card.id).told, 'waiting', 'what comes of it is written first');
    n.send({ t: 'rpc.result', id: n.held.at(-1)!.id, ok: false, error: 'words stand in its prompt box' });
    await until('it to be given up', () => w.cards!.get(card.id).told === 'lost');
    await n.heard();
    await w.cards!.tick();
    assert.deepEqual([w.cards!.get(card.id).told, w.cards!.get(card.id).untold, n.held.length], ['lost', 'somebody had stopped it', held + 1]);
  }, { node: { hold: ['session.note'] } });
});

/** The owner says yes on `card` while the session is at work on something else: it has not heard that yet. */
const yesUnheard = async (w: World, n: Node, card: string) => {
  n.session('busy');
  await until('it to be busy', () => w.hub.sessions.get(ID)?.state === 'busy');
  w.cards!.answer(card, 'go-on', 'human');
  await w.cards!.tick();
  assert.equal(w.cards!.get(card).told, 'waiting');
};
/** It is ready again, and whatever still waits for it goes in. */
const readyAgain = async (w: World, n: Node) => {
  n.session('idle');
  await until('it to be idle', () => w.hub.sessions.get(ID)?.state === 'idle');
  await w.cards!.tick();
};

test('the owner\'s yes that has not been heard stands while the session is given other work, for days too; stopped after that, or ended by itself, it is not typed as the session comes back, also where the stop was refused', async () => {
  const stop = (went: object) => (w: World) => w.hub.audit('human', 'kill', { sessionId: ID, nodeId: 'n1' }, { ...went });
  for (const [end, why] of [[stop({}), 'somebody had stopped it'], [stop({ failed: 'its computer said no' }), 'somebody had stopped it'],
    [(_: World, n: Node) => says(n, 'session.exited', { exitCode: 1, requested: false }), 'it ended']] as Array<[(w: World, n: Node) => void, string]>) await run(async (w, n) => {
    const card = await cutTwice(w, n);
    await yesUnheard(w, n, card.id);
    takes(n, 'do this first');
    await until('it to have other work', () => kept(w)?.phase === 'over');
    w.db.state('cuts', (v) => v as { heard: number }).update(ID, (v) => ({ ...v!, heard: v!.heard - 48 * 3_600_000 }));
    w.cuts!.tick();
    assert.equal(w.cards!.get(card.id).told, 'waiting', 'other work takes no answer of the owner\'s back');
    end(w, n);
    await n.heard();
    assert.deepEqual([w.cards!.get(card.id).told, w.cards!.get(card.id).untold], ['lost', why]);
    await readyAgain(w, n);
    assert.equal(typed(n), 1, 'the first cut\'s note alone');
    w.cuts!.tick();
    assert.equal(kept(w), null, 'and no cut is kept for ever');
  });
});

test('its computer restarts a third time before the session heard the owner\'s yes to the second: that yes is not typed, and the one card that asks now decides, also where it had other work by then', async () => {
  for (const other of [false, true]) await run(async (w, n) => {
    const first = await cutTwice(w, n);
    await yesUnheard(w, n, first.id);
    if (other) { takes(n, 'do this first'); await until('it to have other work', () => kept(w)?.phase === 'over'); }
    cut(n);
    await until('the card about the third', () => w.cards!.open().length === 1);
    assert.deepEqual([w.cards!.get(first.id).told, w.cards!.get(first.id).untold], ['lost', 'its computer restarted again']);
    await readyAgain(w, n);
    assert.deepEqual([typed(n), w.cuts!.holds(ID)], [1, true], 'it waits for the owner');
    const [second] = w.cards!.open();
    w.cards!.answer(second.id, 'go-on', 'human');
    await until('that yes to be typed', () => notes(n).length === 2);
    assert.ok(notes(n)[1].includes(second.id));
  });
});

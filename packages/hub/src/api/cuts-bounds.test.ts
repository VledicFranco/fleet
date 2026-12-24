// What must not start a session again whose work a restart cut twice, nor take the question about it from the owner (ADR-035): a rotation
// to another account, Fleet's own news, a clock that is set wrong, a full tray. And what waits as long as it takes: a login, an account.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NOTE_OPENING } from '@fleet/protocol';
import { goOnNote } from '../cuts/index.ts';
import { EventTeller } from '../events/index.ts';
import { cut, cutOnce, cutTwice, ID, kept, late, log, notes, PENDING, run, says, takes, typed, type Node, type World } from './cuts.testkit.ts';
import { sleep, until } from './world.testkit.ts';

const HOUR = 3_600_000;
const accounts = [{ id: 'a1', status: 'depleted' }, { id: 'a2', status: 'ready' }];
/** Out of usage on a1 (the hub may move it at once). */
const limited = async (n: Node) => { n.session('limited', { accountId: 'a1' }); await n.heard(); };
/** Moved to a2 by a rotation, and ready there. */
const moved = async (w: World, n: Node) => {
  await until('it to be moved', () => n.calls.some((c) => c.method === 'session.handoff') && w.hub.sessions.get(ID)?.accountId === 'a2');
  n.session('idle', { accountId: 'a2' });
  await until('the rotation to be over', () => log(w, 'rotation.complete').length === 1);
  await sleep(1200);
};

/** Something happened outside Fleet: Lysica is told so, and is at it. */
const newsToHer = async (w: World, n: Node) => {
  const were = notes(n).length;
  let now = Date.now();
  const teller = new EventTeller(w.hub, { now: () => now, tickMs: HOUR });
  teller.serve();
  try {
    const t = new Date().toISOString();
    w.db.outside.add({ source: 'webhook.ci', key: 'k', kind: 'event', at: t, receivedAt: t, summary: '', payload: null, payloadBytes: 0 });
    for (let i = 0; i < 20 && notes(n).length === were; i++) { now += 10_000; await teller.tick(); }
  } finally { teller.standby(); }
  assert.match(notes(n)[were], /something happened outside Fleet/);
  takes(n, notes(n)[were]);
  await n.heard();
};
/** What a worker takes of Fleet's that is no work: how another card of its ended. */
const OTHER_CARD = `${NOTE_OPENING}, about decision card x, which the owner was shown for this session.\nNobody answered.`;
const state = async (w: World, n: Node, s: 'idle' | 'busy', as = {}) => { n.session(s, as); await until(s, () => w.hub.sessions.get(ID)?.state === s); };
/** Its last cut was two hours ago: the next is no second one within the hour. */
const hoursLater = (w: World) => w.db.state('cuts', (v) => v as { at: string; heard: number }).update(ID, (v) => ({ ...v!, at: new Date(Date.parse(v!.at) - 2 * HOUR).toISOString(), heard: v!.heard - 2 * HOUR }));
const NO_YES = /You had not said yes to going on after the restart before this one, so this one is yours to decide too\.$/;

test('a rotation moves a session that waits for the owner after a second cut and types nothing into it: their answer finds it on its new account', async () => {
  await run(async (w, n) => {
    const card = await cutTwice(w, n);
    await limited(n);
    await moved(w, n);
    assert.deepEqual([typed(n), w.cards!.get(card.id).state, w.hub.hasPendingResume(ID)], [1, 'open', false], 'the first cut\'s note alone');
    w.cards!.answer(card.id, 'go-on', 'human');
    await until('the answer to be typed', () => notes(n).length === 2);
    assert.ok(notes(n)[1].includes(card.id));
  }, { node: { accounts } });
});

test('a rotation that was under way as the computer said of a second cut, or that work it does not go on with was cut, types nothing either', async () => {
  await run(async (w, n) => {
    await cutOnce(w, n);
    await limited(n); // as an inventory says it, before the events that waited
    cut(n);
    await until('the card', () => w.cards!.open().length === 1);
    await moved(w, n);
    assert.deepEqual([typed(n), w.cards!.open().length], [1, 1]);
  }, { node: { accounts } });
  for (const [before, more] of [[() => {}, { fresh: true }], [(w: World) => w.hub.audit('human', 'kill', { sessionId: ID, nodeId: 'n1' }, { failed: 'x' }), {}]] as Array<[(w: World) => unknown, object]>) {
    await run(async (w, n) => {
      takes(n, 'build it');
      await n.heard();
      before(w);
      cut(n, 'turn', { ...more });
      await until('it to be left', () => log(w, 'cut.left').length === 1);
      await limited(n);
      await moved(w, n);
      assert.equal(typed(n), 0);
      // Given work since, a rotation has it go on with that, as ever.
      takes(n, 'and now this');
      await n.heard();
      n.session('idle', { accountId: 'a1' });
      await limited(n);
      await until('it to be moved again', () => n.calls.filter((c) => c.method === 'session.handoff').length === 2);
      n.session('idle', { accountId: 'a2' });
      await until('it to go on', () => typed(n) === 1);
      assert.equal(n.calls.find((c) => c.method === 'session.submit')?.params.text, 'continue');
    }, { node: { accounts } });
  }
});

test('out of usage with no account free it waits past its 3 minutes, asks nothing, and goes on by the words of the restart once a place frees up', async () => {
  await run(async (w, n) => {
    w.hub.sessions.set('other', { ...w.hub.sessions.get(ID)!, id: 'other', accountId: 'a2', state: 'busy' });
    cut(n);
    await until('the cut to be known', () => kept(w)?.phase === 'going');
    await limited(n);
    late(w);
    await sleep(1200);
    assert.deepEqual([w.cards!.open(), typed(n), kept(w)?.phase], [[], 0, 'going']);
    w.hub.sessions.delete('other');
    w.hub['placeFreed']('n1');
    await moved(w, n);
    await until('it to go on', () => log(w, 'cut.resumed').length === 1);
    assert.deepEqual([notes(n), typed(n), w.cards!.open(), log(w, 'cut.resumed').length], [[goOnNote('turn')], 1, [], 1]);
  }, { state: 'spawning', cfg: { maxSessionsPerAccount: 1 }, node: { accounts } });
});

test('a rotation that fails loses nothing: the work still waits, no line says it moved, and it goes on as soon as the session is ready', async () => {
  await run(async (w, n) => {
    cut(n);
    await until('the cut to be known', () => kept(w)?.phase === 'going');
    await limited(n);
    await until('the rotation to fail', () => log(w, 'rotation.failed').length === 1);
    assert.deepEqual([w.cuts!.holds(ID), w.hub.hasPendingResume(ID), log(w, 'cut.left')], [true, true, []]);
    n.session('idle', { accountId: 'a2' });
    await until('it to go on', () => log(w, 'cut.resumed').length === 1);
    assert.deepEqual([notes(n), typed(n)], [[goOnNote('turn')], 1]);
  }, { state: 'spawning', node: { accounts, refuse: { 'session.handoff': 'could not copy the conversation' } } });
});

test('a session that comes back at a login or a folder\'s question, or stands at one that only its terminal shows, goes on by itself once that is answered, however long it takes, and is never asked about twice', async () => {
  for (const gate of [{ gate: 'login' }, { gate: 'trust' }, { gate: 'trust', otherFolder: true }, { gate: 'other' }] as const) {
    await run(async (w, n) => {
      cut(n);
      await until('the cut to be known', () => kept(w)?.phase === 'going');
      n.session('gate', gate);
      await until('the gate', () => w.hub.sessions.get(ID)?.state === 'gate');
      late(w);
      await sleep(1200);
      assert.deepEqual([w.cards!.open(), typed(n), w.cuts!.holds(ID)], [[], 0, true]);
      n.session('idle');
      await until('it to go on', () => log(w, 'cut.resumed').length === 1);
      assert.deepEqual([notes(n), w.cards!.open()], [[goOnNote('turn')], []]);
    }, { state: 'spawning' });
  }
});

test('Fleet\'s own news to Lysica takes no question from the owner, nor her note from her: her work stays theirs to decide', async () => {
  await run(async (w, n) => {
    n.session('idle', { role: 'supervisor', name: 'Lysica' });
    await until('her session', () => w.hub.sessions.get(ID)?.role === 'supervisor');
    const card = await cutTwice(w, n);
    await newsToHer(w, n);
    assert.deepEqual(w.db.sessionEvents(ID, 50).filter((e) => e.kind === 'hook.UserPromptSubmit').at(-1)?.data.sentBy, 'system');
    w.cuts!.tick();
    assert.deepEqual([w.cards!.get(card.id).state, w.cuts!.holds(ID), log(w, 'cut.left')], ['open', true, []]);
    // The owner's own words are other work, also where they quote a note.
    void w.hub.prompts.submit(w.hub.sessions.get(ID)!, `${NOTE_OPENING}: do this instead`, 'human');
    takes(n, `${NOTE_OPENING}: do this instead`);
    await until('it to be taken back', () => w.cards!.get(card.id).state === 'withdrawn');
  });
  // How another card of a worker's ended is no work that was cut either.
  await run(async (w, n) => {
    const card = await cutTwice(w, n);
    takes(n, OTHER_CARD);
    await n.heard();
    assert.equal(w.cards!.get(card.id).state, 'open');
  });
});

test('a third cut, hours after the second, never overrules the owner: their open question, or a «Leave it there» that was not heard yet, is asked anew and says why; their yes has it go on', async () => {
  for (const as of [{ role: 'supervisor', name: 'Lysica' }, {}] as const) for (const answer of [null, 'leave', 'go-on']) await run(async (w, n) => {
    await state(w, n, 'idle', as);
    await until('its role', () => w.hub.sessions.get(ID)?.role === ('role' in as ? as.role : 'worker'));
    const first = await cutTwice(w, n), which = `${'role' in as ? 'Lysica' : 'a worker'}, ${answer}`;
    hoursLater(w);
    if ('role' in as) await newsToHer(w, n); else { takes(n, OTHER_CARD); await n.heard(); }
    await state(w, n, 'busy', as);
    if (answer) w.cards!.answer(first.id, answer, 'human');
    const before = typed(n), at = new Date().toISOString(), third = () => n.send({ t: 'event', event: { at, kind: 'session.resumed', sessionId: ID, data: { cut: 'turn' } } });
    third();
    await n.heard();
    await state(w, n, 'idle', as);
    if (answer === 'go-on') await until('it to go on', () => log(w, 'cut.resumed').length === 2);
    third(); // as a computer that was killed tells it again
    await n.heard();
    await sleep(700);
    await w.cards!.tick();
    const was = w.cards!.get(first.id), open = w.cards!.open();
    assert.deepEqual([was.withdrawn?.why ?? was.untold, was.told], ['its computer restarted again', answer ? 'lost' : undefined], which);
    if (answer === 'go-on') return assert.deepEqual([open, typed(n) - before, notes(n).at(-1)], [[], 1, goOnNote('turn')], which);
    assert.deepEqual([open.length, typed(n) - before, w.cuts!.holds(ID), log(w, 'cut.resumed').length, log(w, 'cut.asked').length], [1, 0, true, 1, 2], which);
    assert.match(open[0].why, NO_YES);
    assert.match(open[0].what, / was cut off by a restart of its computer\. Should it go on\?$/);
    // It is decided as any other: their yes to this one has it go on.
    w.cards!.answer(open[0].id, 'go-on', 'human');
    await until('that yes to be typed', () => notes(n).at(-1)!.includes(open[0].id));
  });
});

test('the owner is asked anew too where the session had other work before it heard their «Leave it there», where it never took that, where nobody answered in time and it did not hear so, and where they could not be asked yet', async () => {
  let ahead = 0;
  const results: Record<string, object> = {}, unheard = async (w: World, n: Node) => { const card = await cutTwice(w, n); await state(w, n, 'busy'); return card; };
  for (const [what, before] of [
    ['other work', async (w, n) => { const card = await unheard(w, n); w.cards!.answer(card.id, 'leave', 'human'); takes(n, 'do this first'); await until('it to have other work', () => kept(w)?.phase === 'over'); }],
    ['nobody answered', async (w, n) => {
      const card = await unheard(w, n);
      w.db.state('cards', (v) => v as { card: { until: string } }).update(card.id, (v) => ({ ...v!, card: { ...v!.card, until: new Date(Date.now() - 1).toISOString() } }));
      await w.cards!.tick();
      assert.deepEqual([w.cards!.get(card.id).state, w.cards!.get(card.id).told], ['expired', 'waiting']);
    }],
    ['never taken', async (w, n) => {
      const card = await cutTwice(w, n), were = typed(n);
      results['session.note'] = { accepted: false };
      w.cards!.answer(card.id, 'leave', 'human');
      for (let i = 0; i < 5; i++) { await w.cards!.tick(); ahead += 2 * 60_000; }
      assert.deepEqual([w.cards!.get(card.id).told, typed(n) - were, kept(w)?.phase], ['lost', 3, 'asked']);
    }],
  ] as Array<[string, (w: World, n: Node) => Promise<void>]>) await run(async (w, n) => {
    await before(w, n);
    const were = typed(n);
    hoursLater(w);
    cut(n);
    await n.heard();
    await state(w, n, 'idle');
    await sleep(700);
    await w.cards!.tick();
    assert.deepEqual([w.cards!.open().length, typed(n) - were], [1, 0], what);
    assert.match(w.cards!.open()[0].why, NO_YES);
  }, { node: { results }, more: { cards: { now: () => Date.now() + ahead } } });
  await run(async (w, n) => {
    const long = 61 * 60_000 + 2000, more = (i: number) => { w.hub.sessions.set(`x${i}`, { ...w.hub.sessions.get(ID)!, id: `x${i}` }); return `x${i}`; };
    for (let i = 0; i < 10; i++) says(n, 'session.resumed', { cut: 'turn' }, more(i), long);
    await until('ten cards', () => w.cards!.open().length === 10);
    cut(n, 'turn', {}, long);
    await until('it to be said', () => log(w, 'cut.left').length === 1);
    cut(n);
    await until('it to be said again', () => log(w, 'cut.left').length === 2);
    await sleep(700);
    assert.deepEqual([typed(n), w.cuts!.holds(ID)], [0, true]);
    w.cards!.answer(w.cards!.open()[0].id, 'leave', 'human');
    w.cuts!.tick();
    assert.match(w.cards!.open().find((c) => c.asker.sessionId === ID)!.why, NO_YES);
  });
});

test('cut once and gone on by itself, it goes on by itself after a cut hours later too, and nobody is asked', async () => {
  await run(async (w, n) => {
    await cutOnce(w, n);
    hoursLater(w);
    cut(n);
    await until('it to go on again', () => log(w, 'cut.resumed').length === 2);
    assert.deepEqual([w.cards!.open(), typed(n), notes(n).at(-1)], [[], 2, goOnNote('turn')]);
  });
});

test('a «Leave it there» that was heard, also where its card is kept no more, or that went with the work it was about as the owner stopped that, is over: a cut hours later is judged by itself', async () => {
  const heard = async (w: World, n: Node, card: string) => { await until('it to be heard', () => w.cards!.get(card).told === 'told'); takes(n, notes(n).at(-1)!); await n.heard(); assert.equal(kept(w)?.phase, 'asked'); };
  for (const [what, over] of [
    ['heard', async (w, n, card) => { await heard(w, n, card); takes(n, OTHER_CARD); }],
    ['kept no more', async (w, n, card) => { await heard(w, n, card); w.db.state('cards', (v) => v).delete(card); }],
    ['stopped', async (w, n) => { await n.heard(); w.hub.audit('human', 'kill', { sessionId: ID, nodeId: 'n1' }); await until('it to be left', () => kept(w)?.phase === 'left'); takes(n, 'and now this'); }],
  ] as Array<[string, (w: World, n: Node, card: string) => Promise<void>]>) await run(async (w, n) => {
    const card = await cutTwice(w, n);
    if (what === 'stopped') await state(w, n, 'busy');
    w.cards!.answer(card.id, 'leave', 'human');
    await over(w, n, card.id);
    await n.heard();
    hoursLater(w);
    await state(w, n, 'idle');
    cut(n);
    await until('it to go on', () => log(w, 'cut.resumed').length === 2);
    assert.deepEqual([w.cards!.open(), notes(n).at(-1)], [[], goOnNote('turn')], what);
  });
});

test('a computer whose clock is hours off starts nothing a third time: each cut is timed by its clock and by the hub\'s', async () => {
  for (const off of [2 * HOUR, -30 * 60_000]) {
    await run(async (w, n) => {
      for (let i = 0; i < 4; i++) {
        cut(n, 'turn', {}, -off - i);
        await until('it to be decided', () => log(w, 'cut.resumed').length + log(w, 'cut.asked').length === i + 1);
        w.cuts!.tick();
      }
      assert.deepEqual([notes(n).length, log(w, 'cut.asked').length], [1, 3], `${off / HOUR} h ahead`);
    });
  }
  // Set right between the two, its clock puts hours between them; the hub heard of both within a minute.
  await run(async (w, n) => {
    cut(n, 'turn', {}, -3 * HOUR);
    await until('it to go on', () => log(w, 'cut.resumed').length === 1);
    w.cuts!.tick();
    cut(n);
    await until('the card', () => w.cards!.open().length === 1);
    assert.equal(notes(n).length, 1);
  });
});

test('refused by its computer, the note is not typed again once the session\'s log says that it took other work, or was stopped, meanwhile', async () => {
  for (const [what, why] of [[(_: World, n: Node) => { takes(n, 'stop there, do nothing more'); says(n, 'hook.Stop'); }, 'it was given something to do already'], [(w: World) => { w.hub.audit('human', 'kill', { sessionId: ID, nodeId: 'n1' }); }, 'somebody had stopped it']] as Array<[(w: World, n: Node) => void, string]>) {
    await run(async (w, n) => {
      cut(n);
      await until('the note', () => n.held.length === 1);
      // Taken off the list before it is typed: a hub that dies now types it no second time.
      assert.equal(w.db.setting(PENDING), '{}');
      what(w, n);
      await n.heard();
      n.send({ t: 'rpc.result', id: n.held[0].id, ok: false, error: 'it is not idle (busy)' });
      await until('it to be left', () => log(w, 'cut.left').length === 1);
      await sleep(3000);
      assert.deepEqual([notes(n).length, log(w, 'cut.left')[0].why, log(w, 'cut.resumed')], [1, why, []]);
    }, { node: { hold: ['session.note'] } });
  }
});

test('an owner who cannot be asked yet is asked as soon as there is room, and until then its task leaves the session alone', async () => {
  await run(async (w, n) => {
    const more = (i: number) => { w.hub.sessions.set(`x${i}`, { ...w.hub.sessions.get(ID)!, id: `x${i}` }); return `x${i}`; };
    for (let i = 0; i < 10; i++) says(n, 'session.resumed', { cut: 'turn' }, more(i));
    await until('ten cards', () => w.cards!.open().length === 10);
    cut(n);
    await until('it to be said', () => log(w, 'cut.left').length === 1);
    w.cuts!.tick();
    assert.deepEqual([log(w, 'cut.left').length, w.cuts!.holds(ID), w.cards!.open().length], [1, true, 10], 'said once');
    w.cards!.answer(w.cards!.open()[0].id, 'leave', 'human');
    w.cuts!.tick();
    assert.deepEqual([log(w, 'cut.asked').length, w.cards!.open().filter((c) => c.asker.sessionId === ID).length, typed(n)], [1, 1, 0]);
  }, { cfg: { rotateResumePrompt: '' } });
});

test('the card about the commander\'s own session calls her by the name she goes by, and another session by its own', async () => {
  await run(async (w, n) => {
    w.hub.commander = () => 'Aurora';
    n.session('idle', { role: 'supervisor', name: 'Lysica' });
    await until('her session', () => w.hub.sessions.get(ID)?.role === 'supervisor');
    assert.equal((await cutTwice(w, n)).what, '«Aurora» was cut twice within an hour by a restart of its computer. Should it go on?');
  });
  await run(async (w, n) => {
    w.hub.commander = () => 'Aurora';
    n.session('idle', { name: 'Lysica' }); // a worker's name is its own
    await until('its name', () => w.hub.sessions.get(ID)?.name === 'Lysica');
    assert.match((await cutTwice(w, n)).what, /^«Lysica» /);
  });
});

test('a session removed meanwhile takes its card with it; one Fleet started for itself, a login or a usage check, is passed over', async () => {
  await run(async (w, n) => {
    const card = await cutTwice(w, n);
    n.forget();
    await n.heard();
    w.cuts!.tick();
    assert.deepEqual([w.cards!.get(card.id).state, w.cards!.get(card.id).withdrawn?.why, kept(w)], ['withdrawn', 'the session was removed', null]);
  });
  for (const role of ['login', 'probe'] as const) {
    await run(async (w, n) => {
      n.session('idle', { role });
      await until('its role', () => w.hub.sessions.get(ID)?.role === role);
      cut(n);
      await n.heard();
      await sleep(600);
      assert.deepEqual([kept(w), typed(n)], [null, 0], role);
    });
  }
});

test('its note says how long ago that was as it goes in, not as the session came back: one that stood at a login for three days hears of three days, and is known to have taken it', async () => {
  for (const accepted of [true, false]) {
    await run(async (w, n) => {
      cut(n, 'turn', { cutAt: new Date(Date.now() - 60_000).toISOString() });
      await until('the cut to be known', () => kept(w)?.phase === 'going');
      n.session('gate', { gate: 'login' });
      await until('the login', () => w.hub.sessions.get(ID)?.state === 'gate');
      w.db.state('cuts', (v) => v as { heard: number }).update(ID, (v) => ({ ...v!, heard: v!.heard - 72 * HOUR }));
      n.session('idle');
      await until('the note', () => notes(n).length === 1);
      assert.match(notes(n)[0], /You were last seen at work about 3 days ago: /);
      if (!accepted) await until('the card', () => w.cards!.open().length === 1);
      takes(n, notes(n)[0]);
      await until('it to go on', () => log(w, 'cut.resumed').length === 1);
      assert.deepEqual([w.cards!.open(), log(w, 'cut.left')], [[], []]);
    }, { state: 'spawning', node: { results: { 'session.note': { accepted } } } });
  }
});

test('its note says how long ago it was last seen at work where that was over an hour, by the computer\'s own clock, and nothing where it cannot be told', async () => {
  const at = Date.now(), ago = (ms: number) => new Date(at - ms).toISOString();
  // The last: it was back 55 minutes before a hub heard of it, and is told of that time too.
  for (const [cutAt, said, back = 0] of [[ago(61 * HOUR), 'about 3 days'], [ago(5.2 * HOUR), 'about 5 hours'], [ago(20 * 60_000), null], ['yesterday, says a page', null], [ago(-5 * HOUR), null], [ago(95 * 60_000), 'about 2 hours', 55 * 60_000]] as Array<[string, string | null, number?]>) {
    await run(async (w, n) => {
      cut(n, 'turn', { cutAt }, back);
      await until('it to go on', () => log(w, 'cut.resumed').length === 1);
      assert.equal(/You were last seen at work (about \d+ \w+) ago: /.exec(notes(n)[0])?.[1] ?? null, said, cutAt);
      assert.doesNotMatch(notes(n)[0], /yesterday/);
      takes(n, notes(n)[0]);
      await n.heard();
      assert.equal(log(w, 'cut.left').length, 0);
    });
  }
});

// Work a restart cut of Lysica's own session (ADR-035, ADR-008): her keeper stops her where the owner put her to sleep or another took her
// place, and starts her again in the same conversation where she ended. With the real keeper on a real hub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LYSICA_ASLEEP, LYSICA_RETIRED, LYSICA_SUPERSEDING, LysicaKeeper } from '../fleet/index.ts';
import { cut, cutTwice, ID, kept, log, notes, run, says, takes, typed, type Node, type World } from './cuts.testkit.ts';
import { sleep, until } from './world.testkit.ts';

const HOUR = 3_600_000;
/** The stand-in's session is hers. */
const hers = async (w: World, n: Node, state: 'idle' | 'spawning' = 'idle') => {
  n.session(state, { role: 'supervisor', name: 'Lysica' });
  await until('her session', () => w.hub.sessions.get(ID)?.role === 'supervisor');
};
const keeperOf = (w: World, persona = () => ({})) => new LysicaKeeper(w.hub, { apiToken: 't', enabled: true, tickMs: HOUR, bootGraceMs: 0, refreshQuietMs: 0, persona });
const methods = (n: Node) => n.calls.map((c) => c.method);

test('Lysica put to sleep, replaced or retired while her computer was away takes no note as she comes back: her keeper stops her, and her work is left', async () => {
  for (const [key, value, why] of [[LYSICA_ASLEEP, 'true', 'somebody had stopped it'], [LYSICA_RETIRED, JSON.stringify([ID]), 'another session took its place'], [LYSICA_SUPERSEDING, JSON.stringify([{ id: ID, nodeId: 'n1' }]), 'another session took its place']]) {
    await run(async (w, n) => {
      await hers(w, n);
      w.db.setSetting(key, value);
      const keeper = keeperOf(w);
      keeper.start();
      try {
        cut(n);
        await until('it to be left', () => log(w, 'cut.left').length === 1);
        await until('her to be stopped', () => methods(n).includes('session.kill'));
        await sleep(700);
        assert.deepEqual([log(w, 'cut.left').map((d) => d.why), typed(n), log(w, 'cut.resumed'), w.cards!.open()], [[why], 0, [], []], key);
      } finally { keeper.stop(); }
    });
  }
});

test('put to sleep while her note waits or while her card does, she takes neither, also where her computer does not stop her', async () => {
  await run(async (w, n) => {
    await hers(w, n, 'spawning');
    cut(n);
    await until('the cut to be known', () => kept(w)?.phase === 'going');
    w.db.setSetting(LYSICA_ASLEEP, 'true');
    n.session('idle', { role: 'supervisor', name: 'Lysica' });
    await until('it to be left', () => log(w, 'cut.left').length === 1);
    assert.deepEqual([log(w, 'cut.left')[0].why, typed(n), w.hub.hasPendingResume(ID)], ['somebody had stopped it', 0, false]);
  }, { state: 'spawning' });
  await run(async (w, n) => {
    await hers(w, n);
    const card = await cutTwice(w, n);
    w.db.setSetting(LYSICA_ASLEEP, 'true');
    w.cuts!.tick();
    assert.deepEqual([w.cards!.get(card.id).state, w.cards!.get(card.id).withdrawn?.why, w.cuts!.holds(ID)], ['withdrawn', 'somebody had stopped it', false]);
  });
  // Nor a yes of the owner's that she has not heard yet, where they gave her something else to do before.
  await run(async (w, n) => {
    await hers(w, n);
    const card = await cutTwice(w, n);
    n.session('busy', { role: 'supervisor', name: 'Lysica' });
    await until('her to be busy', () => w.hub.sessions.get(ID)?.state === 'busy');
    w.cards!.answer(card.id, 'go-on', 'human');
    takes(n, 'this first');
    await until('her to have other work', () => kept(w)?.phase === 'over');
    w.db.setSetting(LYSICA_ASLEEP, 'true');
    w.cuts!.tick();
    w.db.setSetting(LYSICA_ASLEEP, 'false');
    await hers(w, n);
    await until('her to be back', () => w.hub.sessions.get(ID)?.state === 'idle');
    await w.cards!.tick();
    assert.deepEqual([w.cards!.get(card.id).told, w.cards!.get(card.id).untold, typed(n)], ['lost', 'somebody had stopped it', 1]);
  });
});

test('where this hub cannot read a session it does not know whose it was that ended: the question about her work stays', async () => {
  await run(async (w, n) => {
    await hers(w, n);
    const card = await cutTwice(w, n);
    says(n, 'session.exited', { exitCode: 0, requested: true });
    await n.heard();
    n.close();
    await n.left();
    w.hub.sessions.delete(ID);
    w.cuts!.tick();
    assert.deepEqual([w.cards!.get(card.id).state, log(w, 'cut.left')], ['open', []]);
  });
});

test('her keeper\'s restart of her, for a new charter say, takes neither her card nor her note from her: she is back in the same conversation, and the owner\'s yes finds her there', async () => {
  const accounts = [{ id: 'a2', status: 'ready' }], as = { role: 'supervisor', name: 'Lysica' } as const;
  const ended = async (w: World, n: Node) => { says(n, 'session.exited', { exitCode: 0, requested: true }); n.session('exited', as); await until('her to be started again', () => methods(n).includes('session.revive')); };
  await run(async (w, n) => {
    await hers(w, n);
    const card = await cutTwice(w, n), keeper = keeperOf(w);
    keeper.start();
    try {
      await until('her to be stopped for her charter', () => methods(n).includes('session.kill'));
      await ended(w, n);
      n.session('idle', as);
      await n.heard();
      w.cuts!.tick();
      assert.deepEqual([w.cards!.get(card.id).state, w.cuts!.holds(ID), log(w, 'cut.left')], ['open', true, []]);
      w.cards!.answer(card.id, 'go-on', 'human');
      for (let i = 0; i < 40 && notes(n).length < 2; i++) { await sleep(50); await w.cards!.tick(); }
      takes(n, notes(n)[1]);
      await until('her to go on', () => log(w, 'cut.resumed').length === 2);
    } finally { keeper.stop(); }
  }, { node: { accounts } });
  // She ended while her note waited, and her keeper started her again.
  await run(async (w, n) => {
    await hers(w, n, 'spawning');
    const keeper = keeperOf(w);
    keeper.start();
    try {
      cut(n);
      await until('the cut to be known', () => kept(w)?.phase === 'going');
      await ended(w, n);
      n.session('idle', as);
      await until('her to go on', () => log(w, 'cut.resumed').length === 1);
      assert.deepEqual([typed(n), log(w, 'cut.left'), w.cards!.open()], [1, [], []]);
    } finally { keeper.stop(); }
  }, { state: 'spawning', node: { accounts } });
});

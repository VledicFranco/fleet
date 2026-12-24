// Work a restart cut, as one hub takes over from another (ADR-035, ADR-006): what the log holds from before it is read once and
// written once, whatever that is; what a computer tells again is no other cut.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cut, cutTwice, cutWorld, ID, kept, log, notes, run, takes, typed, type World } from './cuts.testkit.ts';
import { closeAll, sleep, until } from './world.testkit.ts';

/** `f` runs with this hub's cuts not serving; then they serve, and what that wrote is given: how often the last event looked at, and the rows of the log and of the hub's file. */
const servedAfter = (w: World, f: () => void) => {
  w.cuts!.standby();
  w.db.atomic(f);
  const { db } = w, wrote = { seen: 0, events: 0 }, [set, add] = [db.setSetting.bind(db), db.addEvent.bind(db)];
  db.setSetting = (key, value) => { if (key === 'cuts.seen') wrote.seen++; set(key, value); };
  db.addEvent = (e) => { wrote.events++; return add(e); };
  try { w.cuts!.serve(); } finally { db.setSetting = set; db.addEvent = add; }
  return wrote;
};
/** The log's line of a session that came back at `at`. */
const back = (w: World, data: Record<string, unknown>, at: number, sessionId = ID) => w.db.addEvent({ at: new Date(at).toISOString(), kind: 'session.resumed', sessionId, nodeId: 'n1', data: { reason: 'node-restart', ...data } });

test('the first start of a hub that knows of cut work reads the old log once and writes once, however long it is, and still finds the cut the hub before it wrote down', async () => {
  await run(async (w, n) => {
    const now = Date.now(), wrote = servedAfter(w, () => {
      for (let i = 0; i < 3000; i++) back(w, {}, now - 9_000_000 + i, `s${i % 40}`);
      back(w, { cut: 'turn' }, now - 1000);
      for (let i = 0; i < 30; i++) back(w, {}, now - 900 + i, `s${i}`);
    });
    assert.equal(wrote.seen, 1);
    await until('it to go on', () => log(w, 'cut.resumed').length === 1);
    w.cuts!.tick();
    assert.equal(w.db.setting('cuts.seen'), String(w.db.eventsAfter('session.resumed', 0, 1)[0].id));
    assert.equal(typed(n), 1);
  });
});

test('of what the log got while no hub looked for cuts the newest 500 returns are read: one before them is not gone on with', async () => {
  await run(async (w, n) => {
    const now = Date.now();
    servedAfter(w, () => { back(w, { cut: 'turn' }, now - 1000); for (let i = 0; i < 500; i++) back(w, {}, now - 900 + i, `s${i % 40}`); });
    await sleep(700);
    assert.deepEqual([kept(w), typed(n), w.cards!.open()], [null, 0, []]);
  });
});

test('however many cuts of a session the log holds from before, the last two alone decide: it is asked about once, and little is written', async () => {
  await run(async (w, n) => {
    const now = Date.now(), wrote = servedAfter(w, () => { for (let i = 700; i > 0; i--) back(w, { cut: 'turn' }, now - i * 1000); });
    assert.deepEqual([wrote, w.cards!.open().length, log(w, 'cut.asked').length], [{ seen: 1, events: 2 }, 1, 1], 'its card, and that it was asked');
    await sleep(700);
    assert.equal(typed(n), 0);
    // A hub that died before it wrote how far it had looked looks at them again, and asks nothing twice.
    w.db.setSetting('cuts.seen', '0');
    w.cuts!.tick();
    assert.deepEqual([w.cards!.list().length, log(w, 'cut.asked').length, typed(n)], [1, 1, 0]);
  });
});

test('two cuts that the log holds twice, as their computer told them again, are the two they were', async () => {
  await run(async (w) => {
    const now = Date.now();
    servedAfter(w, () => { for (const ms of [2000, 1000, 2000, 1000]) back(w, { cut: 'turn' }, now - ms); });
    assert.deepEqual([w.cards!.list().length, log(w, 'cut.asked').map((d) => d.twice)], [1, [true]]);
  });
});

test('two cuts that a computer which was killed tells again, both of them, change nothing: the card that waits is still that card', async () => {
  await run(async (w, n) => {
    const t = Date.now(), told = (ms: number) => n.send({ t: 'event', event: { at: new Date(t - ms).toISOString(), kind: 'session.resumed', sessionId: ID, data: { cut: 'turn' } } });
    told(2000);
    await until('it to go on', () => log(w, 'cut.resumed').length === 1);
    takes(n, notes(n)[0]);
    told(1000);
    await until('the card', () => w.cards!.open().length === 1);
    const [card] = w.cards!.open();
    told(2000);
    told(1000);
    await n.heard();
    w.cuts!.tick();
    assert.deepEqual([w.cards!.list().map((c) => [c.id, c.state]), log(w, 'cut.asked').length, typed(n)], [[[card.id, 'open']], 1, 1]);
    // A clock that was set back makes a cut look older than the one before: it is another one all the same.
    told(500_000);
    await until('that one to be asked about', () => log(w, 'cut.asked').length === 2);
  });
});

test('a third cut, hours later, that only the hub before wrote down takes the owner\'s open question back and asks anew, once, whatever that hub had done of it already', async () => {
  for (const half of [false, true]) await run(async (w, n) => {
    const first = await cutTwice(w, n), now = Date.now();
    w.db.state('cuts', (v) => v as { at: string; heard: number }).update(ID, (v) => ({ ...v!, at: new Date(now - 7_200_000).toISOString(), heard: now - 7_200_000 }));
    if (half) w.cards!.takeBack(first.id, 'its computer restarted again'); // it died in between
    servedAfter(w, () => back(w, { cut: 'turn' }, now));
    w.cuts!.tick();
    await sleep(700);
    assert.deepEqual([w.cards!.get(first.id).state, w.cards!.open().length, log(w, 'cut.asked').length, typed(n)], ['withdrawn', 1, 2, 1]);
  });
});

test('a release that comes as the note is being typed types it no second time and asks nobody; where the word of it comes late, the card goes once it is there', async () => {
  for (const handedMs of [60_000, 0]) {
    const old = await cutWorld();
    let next: World | undefined;
    try {
      const n1 = await old.node('idle', { hold: ['session.note'] });
      cut(n1);
      await until('the note to be on its way', () => n1.held.length === 1);
      old.cuts!.standby();
      old.hub.standby();
      next = await cutWorld(old.dir, {}, { cuts: { handedMs } });
      next.hub.activate();
      if (handedMs === 0) await until('the owner to be asked', () => next!.cards!.open().length === 1);
      else await sleep(1500);
      const asked = handedMs === 0 ? 1 : 0;
      assert.equal(log(next, 'cut.asked').length, asked);
      // Its computer tells the old hub that it is in, on the link that waited for that alone, and the new one of the prompt.
      n1.send({ t: 'rpc.result', id: n1.held[0].id, ok: true, result: { accepted: true } });
      await n1.left();
      await sleep(100);
      assert.deepEqual([kept(next)?.phase, log(next, 'cut.resumed').length], [asked ? 'asked' : 'going', 0], 'the old hub decides nothing any more');
      const n2 = await next.node('idle');
      takes(n2, notes(n1)[0]);
      await until('it to go on', () => log(next!, 'cut.resumed').length === 1);
      await sleep(700);
      assert.deepEqual([typed(n1) + typed(n2), next.cards!.open(), log(next, 'cut.resumed').length, log(next, 'cut.asked').length], [1, [], 1, asked]);
      n2.close();
    } finally { await closeAll(() => old.done(next !== undefined), () => next?.done()); }
  }
});

test('a Stop that comes as the owner\'s yes is on its way holds over a release: refused at its computer, that yes is not typed by the hub that serves next', async () => {
  const hold: string[] = [], old = await cutWorld();
  let next: World | undefined;
  try {
    const n1 = await old.node('idle', { hold }), card = await cutTwice(old, n1);
    hold.push('session.note');
    old.cards!.answer(card.id, 'go-on', 'human');
    await until('the yes to be on its way', () => n1.held.length === 1);
    old.hub.audit('human', 'kill', { sessionId: ID, nodeId: 'n1' }, { failed: 'its computer said no' });
    old.cuts!.standby();
    old.cards!.standby();
    old.hub.standby();
    next = await cutWorld(old.dir);
    next.hub.activate();
    n1.send({ t: 'rpc.result', id: n1.held[0].id, ok: false, error: 'words stand in its prompt box' });
    await n1.left();
    const n2 = await next.node('idle');
    await sleep(400); // a hub that has just started takes the owner to be writing for a moment
    await next.cards!.tick();
    assert.deepEqual([next.cards!.get(card.id).told, next.cards!.get(card.id).untold, typed(n2)], ['lost', 'somebody had stopped it', 0]);
    n2.close();
  } finally { await closeAll(() => old.done(next !== undefined), () => next?.done()); }
});

// Work a restart cut, as one hub takes over from another (ADR-035, ADR-006): what the log holds from before it is read once and
// written once, whatever that is; what a computer tells again is no other cut.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cut, ID, log, notes, run, says, typed, type World } from './cuts.testkit.ts';
import { sleep, until } from './world.testkit.ts';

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
const back = (w: World, data: Record<string, unknown>, ms: number, sessionId = ID) => w.db.addEvent({ at: new Date(Date.now() - ms).toISOString(), kind: 'session.resumed', sessionId, nodeId: 'n1', data: { reason: 'node-restart', ...data } });

test('the first start of a hub that knows of cut work reads the old log once and writes once, however long it is, and still finds the cut the hub before it wrote down', async () => {
  await run(async (w, n) => {
    const wrote = servedAfter(w, () => {
      for (let i = 0; i < 3000; i++) back(w, {}, 9_000_000 - i, `s${i % 40}`);
      back(w, { cut: 'turn' }, 1000);
      for (let i = 0; i < 30; i++) back(w, {}, 900 - i, `s${i}`);
    });
    assert.equal(wrote.seen, 1);
    await until('it to go on', () => log(w, 'cut.resumed').length === 1);
    w.cuts!.tick();
    assert.equal(w.db.setting('cuts.seen'), String(w.db.eventsAfter('session.resumed', 0, 1)[0].id));
    assert.equal(typed(n), 1);
  });
});

test('however many cuts of a session the log holds from before, the last two alone decide: it is asked about once, and little is written', async () => {
  await run(async (w, n) => {
    const wrote = servedAfter(w, () => { for (let i = 700; i > 0; i--) back(w, { cut: 'turn' }, i * 1000); });
    assert.deepEqual([wrote, w.cards!.open().length, log(w, 'cut.asked').length], [{ seen: 1, events: 2 }, 1, 1], 'its card, and that it was asked');
    await sleep(700);
    assert.equal(typed(n), 0);
  });
});

// How old a message with a mark is (marks.ts), as its computer is told it by a hub that has just taken over: by that the computer knows which
// keys, typed there before the release and so unknown to this hub, came after the message, and refuses it (node session/marks.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Marks } from './marks.ts';
import { sleep, world } from './world.testkit.ts';

test('sent again to a hub whose computer is still dialling it: the computer is told how old the message is as it gets there, the wait for it included, whether it is given the words or only asked', async () => {
  const old = await world();
  let next: Awaited<ReturnType<typeof world>> | undefined;
  try {
    const n = await old.node('idle');
    next = await world(old.dir);
    old.hub.standby();
    next.hub.activate();
    await n.left();
    // A hub that was up for longer than a computer takes to redial before it took over, or it would have the message sent again.
    const { hub, db } = next, marks = new Marks(hub, Date.now() - 60_000), at = Date.now() - 300;
    const type = async (give: Parameters<Parameters<Marks['once']>[2]>[0]) => ({ status: 200, body: await give(hub.sessions.get('s-n1')!) });
    db.state('prompts.marks', (v) => v as object).set('m2', { session: 's-n1', at }); // the hub before it had this one: its computer is asked first
    const going = [marks.once('m1', { session: 's-n1', text: 'build it', age: 300 }, type, () => () => {}), marks.once('m2', { session: 's-n1', text: 'and test it', age: 300 }, type, () => () => {})];
    await sleep(700);
    const back = await next.node('idle', { results: { 'session.marked': { accepted: true } } });
    await Promise.all(going);
    const got = back.calls.filter((c) => c.method === 'session.marked').map((c) => ({ text: c.params.text, age: Number(c.params.age) }));
    assert.deepEqual(got.map((c) => c.text).sort(), ['build it', undefined]);
    for (const { age } of got) assert.ok(age >= 1000 && age <= Date.now() - at, `told ${age} ms`);
  } finally { await next?.done(true); await old.done(); }
});

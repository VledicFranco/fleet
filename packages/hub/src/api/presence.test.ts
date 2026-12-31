// What a computer is used for (E-11) on a real hub, over a real link of a stand-in node: each change is one event of that
// computer's origin, whatever restarts, is missed or has no room; and what a node writes besides that shows nowhere.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { EVENT_LIMITS, PresenceMessage } from '@fleet/protocol';
import { EventDesk } from '../events/index.ts';
import { PresenceSource } from '../presence/index.ts';
import { until, world } from './world.testkit.ts';

const at = (s: number) => new Date(Date.parse('2030-01-01T12:00:00Z') + s * 1000).toISOString();
const runs = (...programs: Array<[string, number]>) => programs.map(([name, s]) => ({ name, since: at(s) }));
const says = (m: Partial<PresenceMessage> = {}) => ({ ...PresenceMessage.parse({ t: 'presence', at: at(100), watching: true, programs: [], freeMb: 9000, ...m }), ...m });
const short = { since: at(50), belowMb: 3000 };

/** A hub with the desk and this source on it, serving unless told to wait; `node()` is a computer called `desk`, on a new link each time. */
async function hub(dir?: string, serves = true) {
  const w = await world(dir);
  const desk = new EventDesk(w.hub, [new PresenceSource(w.hub)]);
  if (serves) desk.serve();
  return {
    ...w, desk,
    node: () => w.node('idle', { nodeId: 'n1', hello: { name: 'desk' } }),
    source: () => desk.list().sources.map(({ id, problem }) => [id, problem]),
    /** Every event kept, the first one first. */
    kept: () => desk.list().events.map((e) => e.summary),
    end: async (keep = false) => { desk.standby(); await w.done(keep); },
  };
}

test('E-11 AC-1: each change a computer tells is one event from presence.<its name>, and the same message again, or on a new link, is none', async () => {
  const w = await hub();
  try {
    assert.deepEqual(w.source(), []);
    let n = await w.node();
    const all = says({ programs: runs(['game.exe', 40]), low: short, freeMb: 2210 });
    n.send(says({ low: null }));
    n.send(all);
    n.send(all);
    await n.heard();
    n.close();
    await n.left();
    assert.deepEqual(w.source(), [['presence.desk', 'its computer is offline']]);
    n = await w.node();
    n.send(all);
    await n.heard();
    assert.deepEqual([w.kept(), w.source()], [['game.exe started on desk', 'Free memory on desk is under 3000 MB: 2210 MB left'], [['presence.desk', undefined]]]);
    n.send(says({ low: null, freeMb: 6400 }));
    await n.heard();
    assert.deepEqual(w.desk.list().events.map((e) => [e.source, e.kind, e.at]), [
      ['presence.desk', 'program.started', at(40)], ['presence.desk', 'memory.low', at(50)], ['presence.desk', 'program.stopped', at(100)], ['presence.desk', 'memory.enough', at(100)],
    ]);
    assert.deepEqual(w.desk.get(w.desk.list().events.at(-1)!.id).payload, { computer: 'desk', freeMb: 6400, belowMb: 3000, since: at(50) });
    n.close();
  } finally { await w.end(); }
});

test('E-11: a hub that starts again brings only what changed while it was down, once; a node that starts again changes nothing', async () => {
  let w = await hub();
  const { dir } = w;
  try {
    let n = await w.node();
    n.send(says({ programs: runs(['game.exe', 40], ['notes', 41]), low: short, freeMb: 2210 }));
    await n.heard();
    n.close();
    await n.left();
    assert.equal(w.desk.list().waiting, 3);
    await w.end(true);

    w = await hub(dir);
    assert.deepEqual(w.source(), [['presence.desk', 'its computer is offline']], 'known before it is heard');
    n = await w.node();
    n.send(says({ programs: runs(['game.exe', 40]), low: short, freeMb: 2300 }));
    await n.heard();
    assert.deepEqual(w.kept().slice(3), ['notes stopped on desk, or is no longer on its list']);
    n.close();
    await n.left();
    n = await w.node(); // its node started again: it counts from now, and cannot say yet how its memory stands
    n.send(says({ programs: runs(['game.exe', 200]), freeMb: 2300 }));
    await n.heard();
    n.send(says({ programs: runs(['game.exe', 200]), low: { since: at(230), belowMb: 3000 }, freeMb: 2300 }));
    await n.heard();
    assert.equal(w.desk.list().waiting, 4);
    n.close();
  } finally { await w.end(true); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('E-11: a hub that ended after an event was kept and before it wrote down that it was told keeps it no second time, and tells what comes after it', async () => {
  let w = await hub();
  const { dir } = w;
  const told = () => w.hub.db.state('presence.computers', (v) => v as object);
  try {
    let n = await w.node();
    n.send(says());
    await n.heard();
    const before = told().get('n1')!;
    n.send(says({ programs: runs(['game.exe', 40]) }));
    await n.heard();
    assert.deepEqual(w.kept(), ['game.exe started on desk']);
    n.close();
    await n.left();
    told().set('n1', before); // as that hub left it
    await w.end(true);

    w = await hub(dir);
    n = await w.node();
    n.send(says({ programs: runs(['game.exe', 40]) }));
    await n.heard();
    assert.deepEqual(w.kept(), ['game.exe started on desk']);
    n.send(says());
    await n.heard();
    assert.deepEqual(w.kept(), ['game.exe started on desk', 'game.exe stopped on desk, or is no longer on its list']);
    n.close();
  } finally { await w.end(true); fs.rmSync(dir, { recursive: true, force: true }); }
});

/** A hub that serves, with the source's own minute by hand. */
async function byHand(t: TestContext) {
  const w = await hub(undefined, false);
  const real = setInterval, retries: Array<() => void> = [];
  const { mock } = t.mock.method(globalThis, 'setInterval', (run: () => void, ms?: number) => { if (ms === 60_000) retries.push(run); return real(run, ms); });
  w.desk.serve();
  mock.restore();
  assert.equal(retries.length, 1);
  return { w, retry: retries[0] };
}

test('E-11: a database that takes no event stops neither the hub nor its computers, and what it did not take is told once with the next minute', { timeout: 60_000 }, async (t) => {
  const { w, retry } = await byHand(t);
  try {
    const n = await w.node(), log = t.mock.method(console, 'error', () => {});
    const { mock: full } = t.mock.method(w.hub.db.outside, 'add', () => { throw new Error('database or disk is full'); });
    n.send(says({ programs: runs(['game.exe', 40]) }));
    await n.heard();
    retry(); // on the hub's own clock, where an error would end the hub
    assert.deepEqual([w.kept(), w.hub.nodes.get('n1')!.online], [[], true]);
    assert.equal(log.mock.calls.filter((c) => /could not be told: database or disk is full/.test(String(c.arguments[0]))).length, 2);
    full.restore();
    retry();
    retry();
    assert.deepEqual(w.kept(), ['game.exe started on desk']);
    n.close();
  } finally { await w.end(); }
});

test('E-11: what the door has no room for is told once it has, from how the computer stands then', async (t) => {
  const { w, retry } = await byHand(t);
  try {
    const n = await w.node();
    const store = w.hub.db.outside;
    const fill = (k: number) => store.add({ source: 'presence.desk', key: `k${k}`, kind: 'test', at: at(0), receivedAt: at(0), summary: 'one that waits', payload: null, payloadBytes: 0 })!;
    n.send(says());
    await n.heard();
    const waiting = Array.from({ length: EVENT_LIMITS.waitingPerSource }, (_, k) => fill(k));
    const mine = () => store.list({ state: 'waiting', limit: 1000 }).filter((e) => e.kind.startsWith('program.')).map((e) => e.summary);
    n.send(says({ programs: runs(['game.exe', 40], ['editor', 41]) }));
    await n.heard();
    retry();
    assert.deepEqual(mine(), []);
    w.desk.triage(waiting[0], { outcome: 'noted' }, 'human');
    retry();
    assert.deepEqual(mine(), ['game.exe started on desk'], 'room for one');
    n.send(says({ programs: runs(['editor', 41]) }));
    await n.heard();
    for (const id of waiting.slice(1, 10)) w.desk.triage(id, { outcome: 'noted' }, 'human');
    retry();
    retry();
    assert.deepEqual(mine(), ['game.exe started on desk', 'game.exe stopped on desk, or is no longer on its list', 'editor started on desk']);
    n.close();
  } finally { await w.end(); }
});

test('E-11: what a computer says while this hub has no door is brought once it has, the newest alone; what one that went away said last is not', async () => {
  const w = await hub(undefined, false);
  try {
    let n = await w.node();
    n.send(says({ programs: runs(['notes', 30]) }));
    n.send(says({ programs: runs(['game.exe', 40]) }));
    await n.heard();
    assert.deepEqual(w.kept(), []);
    w.desk.serve();
    assert.deepEqual(w.kept(), ['game.exe started on desk']);
    w.desk.standby(); // another hub serves, and hears the rest
    n.send(says());
    await n.heard();
    n.close();
    await n.left();
    w.desk.serve();
    assert.deepEqual(w.kept(), ['game.exe started on desk']);
    n = await w.node();
    n.send(says({ programs: runs(['game.exe', 40]) }));
    await n.heard();
    assert.deepEqual(w.kept(), ['game.exe started on desk']);
    n.close();
  } finally { await w.end(); }
});

test('E-11: a mistake in the file ends nothing that was told and is the problem of its source, in the hub\'s own words; a file that is gone ends all of it, and the source with it', async () => {
  const w = await hub();
  try {
    const n = await w.node();
    n.send(says({ watching: false, low: null }));
    await n.heard();
    assert.deepEqual(w.source(), [], 'a computer without a file is no source');
    n.send(says({ mistake: { line: 3 } }));
    await n.heard();
    assert.deepEqual(w.source(), [['presence.desk', "presence.json on that computer has a mistake on line 3: its node's log says what"]], 'a mistake in the first file is told too');
    n.send(says({ programs: runs(['game.exe', 40]), low: null }));
    await n.heard();
    assert.deepEqual(w.source(), [['presence.desk', undefined]]);
    n.send(says({ mistake: { line: null } }));
    await n.heard();
    assert.deepEqual([w.kept(), w.source()], [['game.exe started on desk'], [['presence.desk', "presence.json on that computer cannot be read: its node's log says why"]]]);
    n.send(says({ programs: runs(['game.exe', 40]), low: null }));
    await n.heard();
    assert.deepEqual([w.kept(), w.source()], [['game.exe started on desk'], [['presence.desk', undefined]]]);
    n.send(says({ watching: false, low: null }));
    await n.heard();
    assert.deepEqual(w.kept(), ['game.exe started on desk', 'game.exe is no longer watched on desk']);
    assert.deepEqual(w.source(), [['presence.desk', 'no longer set up: it brings nothing new']], 'listed only while its events wait');
    assert.equal(w.hub.db.state('presence.computers', (v) => v).count(), 0, 'and nothing of it is kept');
    n.close();
  } finally { await w.end(); }
});

test('E-11 AC-2: what a node writes beside the message is dropped, and a message that is none changes nothing', async () => {
  const w = await hub();
  try {
    const n = await w.node();
    const planted = 'PLANTED-NAME';
    n.send({ ...says({ programs: [{ name: 'game.exe', since: at(40), path: planted } as never] }), problem: planted, others: [planted] });
    n.send({ ...says(), mistake: { line: 2, why: planted } });
    n.send({ ...says(), mistake: { line: planted } });
    n.send({ ...says(), programs: [{ name: `/opt/${planted}`, since: at(41) }] });
    await n.heard();
    assert.deepEqual([w.kept(), w.source()], [['game.exe started on desk'], [['presence.desk', "presence.json on that computer has a mistake on line 2: its node's log says what"]]]);
    const [event] = w.desk.list().events;
    assert.doesNotMatch(JSON.stringify([w.desk.list(), w.desk.get(event.id), w.hub.db.recentEvents(), [...w.hub.db.state('presence.computers', (v) => v).all()]]), new RegExp(planted));
    n.close();
  } finally { await w.end(); }
});

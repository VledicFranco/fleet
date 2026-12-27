// A node updating itself (ADR-006): it builds first, waits while a session is mid-turn, and switches only once every
// session is quiet, no spawn still has its worktree made and no worktree is still being removed (N-7); a failure at any
// step is an event, and the node keeps running.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ManagedSession } from '../session/index.ts';
import { Updater, type KeeperPort, type SwitchAnswer, type UpdateHost } from './update.ts';

const R = 'e'.repeat(40);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Waits `ms` for it, longer on a busy computer: a look counts 40 ms at most (an update looks again and again, each time a little late). */
const until = async (ok: () => boolean, ms = 10_000) => {
  for (let waited = 0, last = performance.now(); !ok();) {
    if (waited > ms) throw new Error('timed out');
    await sleep(20);
    waited += Math.min(performance.now() - last, 40);
    last = performance.now();
  }
};

function node(over: { prepare?: () => Promise<void>; keeper?: boolean; answers?: SwitchAnswer[]; answerAfterMs?: number } = {}) {
  const events: Array<[string, Record<string, unknown>]> = [];
  const switched: string[] = [];
  const session = { id: 's1', get base() { return this.info; }, info: { name: 'builder', role: 'worker', state: 'busy' } as Record<string, unknown>, pty: {}, lastHumanInputAt: 0, stateChangedAt: 0, handingOff: false, trust: { given: false } };
  const asked: string[] = [];
  const starting: string[] = [];
  const removing: string[] = [];
  const held = new Set<string>();
  const keeper: KeeperPort = {
    prepare: over.prepare ?? (async () => undefined),
    switchTo: async (r) => { asked.push(r); if (over.answerAfterMs) await sleep(over.answerAfterMs); return over.answers?.shift() ?? { ok: true }; },
    exit: (r) => { switched.push(r); },
    up: () => undefined,
  };
  const host: UpdateHost = {
    keeper: over.keeper === false ? null : keeper,
    release: 'old',
    sessions: () => [session as unknown as ManagedSession],
    starting: () => starting,
    removing: () => removing,
    browserHeld: (id) => held.has(id),
    shuttingDown: () => false,
    event: (kind, data) => { events.push([kind, data]); },
  };
  return { u: new Updater(host), events, switched, asked, session, starting, removing, held, kinds: () => events.map(([k]) => k) };
}

test('an update waits for the turn to end, then switches', async () => {
  const n = node();
  assert.deepEqual(n.u.request(R, 5000), { started: true });
  assert.deepEqual(n.u.request(R, 5000), { started: true }, 'asking again for the same release is the same update');
  await sleep(700);
  assert.deepEqual(n.switched, [], 'mid-turn: no switch');
  assert.deepEqual(n.kinds(), ['node.update.preparing', 'node.update.draining']);
  assert.deepEqual(n.events[1][1].waitingFor, ['builder (working)']);
  n.session.info.state = 'idle';
  await until(() => n.switched.length > 0, 700);
  assert.deepEqual(n.switched, [R]);
  assert.equal(n.kinds().at(-1), 'node.update.restarting');
});

test('F13: an update waits for the turn that goes on under a question which only stands in its terminal: a restart would cut it', async () => {
  const n = node(), base = { ...n.session.info };
  Object.defineProperty(n.session, 'base', { get: () => base });
  Object.assign(n.session.info, { state: 'gate', gate: 'other' });
  n.u.request(R, 5000);
  await until(() => n.kinds().includes('node.update.draining'));
  await sleep(700);
  assert.deepEqual([n.events[1][1].waitingFor, n.switched], [['builder (working)'], []]);
  base.state = 'idle';
  await until(() => n.switched.length > 0);
  assert.deepEqual(n.switched, [R], 'the question itself holds nothing back');
});

test('N-7: an update waits for a spawn whose worktree git is still making', async () => {
  const n = node();
  n.session.info.state = 'idle';
  n.starting.push('copying');
  n.u.request(R, 5000);
  await until(() => n.kinds().includes('node.update.draining'));
  assert.deepEqual(n.events[1][1].waitingFor, ['copying (starting)']);
  assert.deepEqual(n.switched, []);
  n.starting.pop();
  await until(() => n.switched.length > 0);
  assert.deepEqual(n.switched, [R]);
});

test('N-7: an update waits for a removed session\'s worktree that git is still removing: a stop would cut it short', async () => {
  const n = node();
  n.session.info.state = 'idle';
  n.removing.push('fleet/big-1a2b3c4d');
  n.u.request(R, 5000);
  await until(() => n.kinds().includes('node.update.draining'));
  assert.deepEqual(n.events[1][1].waitingFor, ['fleet/big-1a2b3c4d (its worktree is being removed)']);
  await sleep(700);
  assert.deepEqual(n.switched, [], 'still being removed: no switch');
  n.removing.pop();
  await until(() => n.switched.length > 0);
  assert.deepEqual(n.switched, [R]);
});

test('ADR-040: an update waits while the owner holds a session\'s browser, though that session is idle and nobody typed in it: a restart would end the browser under their hand', async () => {
  const n = node();
  n.session.info.state = 'idle';
  n.held.add('s1');
  n.u.request(R, 5000);
  await until(() => n.kinds().includes('node.update.draining'));
  assert.deepEqual(n.events[1][1].waitingFor, ['builder (you hold its browser)']);
  await sleep(700);
  assert.deepEqual(n.switched, [], 'still held: no switch');
  n.held.clear();
  await until(() => n.switched.length > 0);
  assert.deepEqual(n.switched, [R]);
});

test('a node that cannot build, or whose sessions stay busy, says so and stays as it is', async () => {
  const broken = node({ prepare: async () => { throw new Error('npm ci failed'); } });
  broken.u.request(R);
  await sleep(50);
  assert.deepEqual(broken.events.at(-1), ['node.update.failed', { release: R, stage: 'prepare', reason: 'npm ci failed' }]);
  assert.deepEqual(broken.u.request(R), { started: true }, 'a failed update can be asked again');

  const busy = node();
  busy.u.request(R, 400);
  await until(() => busy.kinds().includes('node.update.failed'), 1000);
  assert.deepEqual(busy.switched, []);
  assert.equal(busy.events.at(-1)?.[0], 'node.update.failed');
  assert.match(String(busy.events.at(-1)?.[1].reason), /stayed busy .*builder \(working\)/);

  assert.deepEqual(node().u.request('old'), { started: false, reason: 'already on this release' });
  assert.throws(() => node({ keeper: false }).u.request(R), /does not run under fleet-keeper/);
});

test('an idle session someone is typing in holds the update until the typing stops', async () => {
  const n = node();
  n.session.info.state = 'idle';
  n.session.lastHumanInputAt = Date.now();
  n.u.request(R, 5000, 600);
  await sleep(300);
  assert.deepEqual(n.switched, [], 'typed in 300 ms ago');
  assert.deepEqual(n.events.find(([k]) => k === 'node.update.draining')?.[1].waitingFor, ['builder (being typed in)']);
  await until(() => n.switched.length > 0, 700);
  assert.deepEqual(n.switched, [R], 'quiet for the window: the update goes');
});

test('a newer release replaces one still waiting; once restarting, the node is committed to it', async () => {
  const n = node();
  const D = 'd'.repeat(40);
  n.u.request(R, 5000);
  await sleep(400);
  assert.deepEqual(n.u.request(D, 5000), { started: true });
  await sleep(400);
  assert.deepEqual(n.events.find(([k, d]) => k === 'node.update.failed' && d.release === R)?.[1], { release: R, stage: 'superseded', reason: `replaced by ${D.slice(0, 12)}` });
  n.session.info.state = 'idle';
  await until(() => n.switched.length > 0, 700);
  assert.deepEqual(n.switched, [D], 'only the newer one');
  assert.throws(() => n.u.request(R), /already restarting into/);
});

test('the node stops only when its keeper says yes: it waits out the keeper\'s canary, and gives up on a no', async () => {
  const watching = { ok: false, retry: true, error: 'the keeper is still watching bbbbbbbbbbbb (its canary)' };
  const n = node({ answers: [watching, watching, watching] });
  n.session.info.state = 'idle';
  n.u.request(R, 5000);
  await sleep(500);
  assert.deepEqual(n.switched, [], 'not while the keeper still watches the release this node runs');
  assert.deepEqual(n.events.find(([k]) => k === 'node.update.draining')?.[1].waitingFor, [`the keeper (${watching.error})`]);
  await until(() => n.switched.length > 0, 1000);
  assert.deepEqual(n.switched, [R], 'the canary is over: yes');
  assert.ok(n.asked.length >= 4);
  assert.equal(n.kinds().filter((k) => k === 'node.update.restarting').length, 1);

  const no = node({ answers: [{ ok: false, error: 'release eeeeeeeeeeee is not built here any more' }] });
  no.session.info.state = 'idle';
  no.u.request(R, 5000);
  await sleep(300);
  assert.deepEqual(no.switched, []);
  assert.deepEqual(no.events.at(-1), ['node.update.failed', { release: R, stage: 'switch', reason: 'release eeeeeeeeeeee is not built here any more' }]);
  assert.deepEqual(no.u.request(R, 5000), { started: true }, 'it may be asked again');
});

test('a turn that just ended holds the update a moment (a queued prompt goes in first); a rotation holds it to the end', async () => {
  const n = node();
  n.session.info.state = 'idle';
  n.session.stateChangedAt = Date.now();
  n.u.request(R, 10_000);
  await sleep(1500);
  assert.deepEqual(n.switched, [], 'idle for 1.5 s: not yet');
  await until(() => n.switched.length > 0, 2000);
  assert.deepEqual(n.switched, [R], 'settled');

  const r = node();
  r.session.info.state = 'exited';
  r.session.pty = null as unknown as object;
  r.session.handingOff = true;
  r.u.request(R, 10_000);
  await sleep(600);
  assert.deepEqual(r.events.find(([k]) => k === 'node.update.draining')?.[1].waitingFor, ['builder (switching accounts)']);
  r.session.handingOff = false;
  r.session.pty = {};
  r.session.info.state = 'gate';
  r.session.info.gate = 'trust';
  r.session.trust.given = true;
  await sleep(600);
  assert.deepEqual(r.switched, [], 'its new account\'s trust question is still Fleet\'s to answer');
  r.session.trust.given = false;
  await until(() => r.switched.length > 0, 600);
  assert.deepEqual(r.switched, [R]);
});

test('an update still waiting is dropped when the owner goes back to what the node runs, or a hub on another release links it', async () => {
  // The owner released R, then went back to 'old' (what this node runs): that hub never asks this node again.
  const back = node();
  back.u.request(R, 10_000);
  await sleep(400);
  assert.deepEqual(back.u.request('old', 10_000), { started: false, reason: 'already on this release' });
  back.session.info.state = 'idle';
  await sleep(3800);
  assert.deepEqual(back.switched, [], 'not restarted into the release the owner left');
  assert.deepEqual(back.events.at(-1), ['node.update.failed', { release: R, stage: 'superseded', reason: 'the hub asks for old, which this node runs' }]);

  // A hub release Z took the port (or a rollback): its welcome says what it runs, and the update to R is dropped.
  const z = node();
  z.u.request(R, 10_000);
  await sleep(400);
  z.u.hubRuns(undefined);
  z.u.hubRuns(R);
  await sleep(400);
  assert.equal(z.kinds().includes('node.update.failed'), false, 'a hub that says nothing, or runs R itself: kept');
  z.u.hubRuns('z'.repeat(40));
  z.session.info.state = 'idle';
  await sleep(3800);
  assert.deepEqual(z.switched, []);
  assert.deepEqual(z.events.at(-1), ['node.update.failed', { release: R, stage: 'superseded', reason: `the hub now runs ${'z'.repeat(12)}` }]);
  assert.deepEqual(z.u.request(R, 10_000), { started: true }, 'asked again, it goes');
});

test('dropped and asked again at once, the update runs once', async () => {
  const n = node();
  n.u.request(R, 10_000);
  await sleep(400);
  n.u.hubRuns('z'.repeat(40));
  n.u.request(R, 10_000); // the hub rolled back to asks again before the first wait has looked
  n.session.info.state = 'idle';
  await sleep(3800);
  assert.deepEqual(n.asked, [R], 'the keeper is asked once');
  assert.deepEqual(n.switched, [R]);
  assert.equal(n.kinds().includes('node.update.failed'), false, 'the run that stepped aside said nothing: the update to R went on');
});

test('asked for the release it runs while its keeper is deciding on the switch, the node says it is restarting', async () => {
  const n = node({ answerAfterMs: 1500 });
  n.session.info.state = 'idle';
  n.u.request(R, 10_000);
  await sleep(600);
  assert.deepEqual(n.asked, [R], 'the keeper is being asked');
  assert.throws(() => n.u.request('old', 10_000), /already restarting into eeeeeeeeeeee/, 'not "already on this release": the hub would count it done');
  await sleep(1500);
  assert.deepEqual(n.switched, [R]);
});

test('asked again for the release it is draining for, a node says again that it is draining (the hub times it by that)', async () => {
  const n = node();
  n.u.request(R, 10_000);
  await sleep(700);
  assert.deepEqual(n.kinds(), ['node.update.preparing', 'node.update.draining']);
  assert.deepEqual(n.u.request(R, 10_000), { started: true }, 'a hub rolled back to, resuming its rollout');
  assert.deepEqual(n.kinds(), ['node.update.preparing', 'node.update.draining', 'node.update.draining']);
  assert.deepEqual(n.events[2][1], { release: R, waitingFor: ['builder (working)'] });
  n.session.info.state = 'idle';
  await until(() => n.switched.length > 0, 700);
  assert.deepEqual(n.switched, [R]);
  n.u.request(R, 10_000);
  assert.equal(n.kinds().at(-1), 'node.update.restarting', 'restarting: nothing to say again');
});


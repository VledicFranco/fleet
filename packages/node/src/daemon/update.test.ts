// A node updating itself (ADR-006): it builds first, waits while a session is mid-turn, and switches only once every
// session is quiet; a failure at any step is an event, and the node keeps running.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ManagedSession } from '../session/index.ts';
import { Updater, type KeeperPort, type SwitchAnswer, type UpdateHost } from './update.ts';

const R = 'e'.repeat(40);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function node(over: { prepare?: () => Promise<void>; keeper?: boolean; answers?: SwitchAnswer[] } = {}) {
  const events: Array<[string, Record<string, unknown>]> = [];
  const switched: string[] = [];
  const session = { info: { name: 'builder', role: 'worker', state: 'busy' } as Record<string, unknown>, pty: {}, lastHumanInputAt: 0, stateChangedAt: 0, handingOff: false, autoTrustOnce: false };
  const asked: string[] = [];
  const keeper: KeeperPort = {
    prepare: over.prepare ?? (async () => undefined),
    switchTo: async (r) => { asked.push(r); return over.answers?.shift() ?? { ok: true }; },
    exit: (r) => { switched.push(r); },
    up: () => undefined,
  };
  const host: UpdateHost = {
    keeper: over.keeper === false ? null : keeper,
    release: 'old',
    sessions: () => [session as unknown as ManagedSession],
    shuttingDown: () => false,
    event: (kind, data) => { events.push([kind, data]); },
  };
  return { u: new Updater(host), events, switched, asked, session, kinds: () => events.map(([k]) => k) };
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
  await sleep(700);
  assert.deepEqual(n.switched, [R]);
  assert.equal(n.kinds().at(-1), 'node.update.restarting');
});

test('a node that cannot build, or whose sessions stay busy, says so and stays as it is', async () => {
  const broken = node({ prepare: async () => { throw new Error('npm ci failed'); } });
  broken.u.request(R);
  await sleep(50);
  assert.deepEqual(broken.events.at(-1), ['node.update.failed', { release: R, stage: 'prepare', reason: 'npm ci failed' }]);
  assert.deepEqual(broken.u.request(R), { started: true }, 'a failed update can be asked again');

  const busy = node();
  busy.u.request(R, 400);
  await sleep(1000);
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
  await sleep(700);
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
  await sleep(700);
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
  await sleep(1000);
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
  await sleep(2000);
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
  r.session.autoTrustOnce = true;
  await sleep(600);
  assert.deepEqual(r.switched, [], 'its new account\'s trust question is still Fleet\'s to answer');
  r.session.autoTrustOnce = false;
  await sleep(600);
  assert.deepEqual(r.switched, [R]);
});

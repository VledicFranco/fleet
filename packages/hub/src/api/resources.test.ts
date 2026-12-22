// What sessions take (O-12) on a real hub and server: each node's latest reading, its own sessions only, gone with its
// link; a message this hub does not know costs a node nothing; a node past its memory limit answers 409 with its words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DomainsFile, NodeToHub, type NodeResources, type ResourceReading } from '@fleet/protocol';
import { EventDesk, type EventDoor } from '../events/index.ts';
import { owner, sleep, until, world } from './world.testkit.ts';

const reading = (memMb: number, ...ids: string[]): ResourceReading => ({
  at: '2026-01-01T00:00:00.000Z', tookMs: 6,
  node: { memMb: 9000, totalMb: 16_000, cpuPct: 210, cores: 8, sessionsMb: memMb * ids.length, limitMb: 6000 },
  sessions: ids.map((sessionId) => ({ sessionId, memMb, cpuPct: 35, procs: 4 })),
});

/** The route as whoever the headers say. */
async function read(base: string, headers: Record<string, string>) {
  const r = await fetch(`http://${base}/api/resources`, { headers });
  return { status: r.status, nodes: ((await r.json()) as { nodes?: NodeResources[] }).nodes };
}

test('the latest reading of each node is served to the owner and the supervisor, with the node\'s own sessions only', async () => {
  const w = await world();
  try {
    const { base, cookie } = await owner(w);
    assert.deepEqual((await read(base, { cookie })).nodes, [], 'no node has said anything');
    const a = await w.node('busy', { nodeId: 'n1' });
    const b = await w.node('idle', { nodeId: 'n2' });
    a.send({ t: 'resources', reading: reading(100, 's-n1') });
    a.send({ t: 'resources', reading: reading(700, 's-n1', 's-n2', 'unknown') });
    await sleep(100);
    const got = await read(base, { cookie });
    assert.deepEqual(got.nodes, [{ nodeId: 'n1', ...reading(700, 's-n1') }], 'the last one counts, its sum too; n2 has said nothing (a node from before this)');
    const { apiToken } = JSON.parse(fs.readFileSync(path.join(w.dir, 'secrets.json'), 'utf8')) as { apiToken: string };
    assert.deepEqual((await read(base, { authorization: `Bearer ${apiToken}` })).nodes, got.nodes, 'the supervisor too');
    assert.equal((await read(base, {})).status, 401);
    a.session('exited');
    await sleep(100);
    assert.deepEqual((await read(base, { cookie })).nodes![0].sessions, [], 'an exited session takes nothing');
    a.close();
    await sleep(200);
    assert.deepEqual((await read(base, { cookie })).nodes, [], 'its link closed: what it said is not now');
    b.close();
  } finally { await w.done(); }
});

test('a message a hub does not know, or a reading it cannot read, is dropped and the link lives on', async () => {
  const w = await world();
  try {
    const { base, cookie } = await owner(w);
    const n = await w.node('idle');
    // What a hub from before O-12 makes of a reading: a `t` outside its schema.
    assert.equal(NodeToHub.safeParse({ t: 'resources-of-tomorrow', reading: {} }).success, false);
    n.send({ t: 'resources-of-tomorrow', reading: {} });
    n.send({ t: 'resources', reading: { at: 'x' } });
    n.send({ t: 'resources', reading: { ...reading(5, 's-n1'), gpu: 1 } });
    await sleep(100);
    assert.equal(w.hub.nodes.get('n1')?.online, true);
    assert.equal((await read(base, { cookie })).nodes![0].sessions[0].memMb, 5, 'and one with a field of a later release is read');
  } finally { await w.done(); }
});

test('a node past its memory limit refuses a spawn: 409, in its own words', async () => {
  const w = await world();
  const words = 'node memory cap reached: its sessions take 4600 MB and may take 4000 MB together (FLEET_MAX_MEMORY_MB). The most: build 2100 MB. Stop one to start another';
  try {
    const { base, cookie } = await owner(w);
    await w.node('idle', { refuse: { 'session.spawn': words }, accounts: [{ id: 'a2', status: 'ready' }] });
    await sleep(100);
    const r = await fetch(`http://${base}/api/sessions`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ nodeId: 'n1', accountId: 'a2', cwd: '/w' }) });
    assert.deepEqual([r.status, await r.json()], [409, { error: words }]);
  } finally { await w.done(); }
});

test('O-12 AC-2: a session that stopped lifts the refusal and leaves the sum, but gives no room by itself: the node is asked, and while it still refuses the task waits', async () => {
  const w = await world(undefined, null, undefined, {}, { tasks: true });
  const words = 'node memory cap reached: its sessions take 6400 MB and may take 6000 MB together (FLEET_MAX_MEMORY_MB)';
  try {
    const n = await w.node('idle', { accounts: [{ id: 'a2', status: 'ready' }], results: { 'workdirs.resolve': { cwd: '/fix' } }, refuse: { 'session.spawn': words } });
    const r = reading(6400, 's-n1');
    n.send({ t: 'resources', reading: { ...r, node: { ...r.node, refuses: words } } });
    await n.heard();
    const { task } = await w.tasks!.create({ objective: 'Fix it', output: 'a fix', done: { kind: 'owner' }, nodeId: 'n1', cwd: '/fix' }, 'supervisor');
    const now = () => { const t = w.db.tasks.get(task.id)!; return [t.status, t.reason, t.attempts, n.calls.filter((c) => c.method === 'session.spawn').length]; };
    await w.tasks!.tick();
    assert.deepEqual(now(), ['queued', words, 0, 0], 'not asked: its reading says it has no room');
    n.session('exited');
    await n.heard();
    const { node } = w.hub.resources.latest()[0];
    assert.deepEqual([node.sessionsMb, node.refuses], [0, null]);
    await w.tasks!.tick();
    const [status, reason, attempts, spawns] = now();
    assert.deepEqual([status, reason, attempts], ['queued', words, 0], 'its memory is not free yet, says the node');
    assert.ok(Number(spawns) > 0, 'the node was asked');
  } finally { await w.done(); }
});

test('an outside event that starts a task on a computer without room is settled as started: its task is filed, waits there, and runs later, in the domain of its folder', async () => {
  const domains = { file: '/etc/domains.json', ...DomainsFile.parse({ domains: [{ id: 'shop', name: 'The shop', folders: [{ path: '/fix' }] }] }) };
  const w = await world(undefined, null, undefined, { domains }, { tasks: true });
  const words = 'node memory cap reached: its sessions take 6400 MB and may take 6000 MB together (FLEET_MAX_MEMORY_MB)';
  let door!: EventDoor;
  const desk = new EventDesk(w.hub, [{ name: 'chat', origins: () => [{ id: 'a' }], start: (d) => { door = d; } }]);
  try {
    const n = await w.node('idle', { accounts: [{ id: 'a2', status: 'ready' }], results: { 'workdirs.resolve': { cwd: '/fix' }, 'session.spawn': { id: 'w1', nodeId: 'n1', cwd: '/fix', role: 'worker', state: 'busy' } } });
    const says = async (refuses: string | null) => {
      const r = reading(6400, 's-n1');
      n.send({ t: 'resources', reading: { ...r, node: { ...r.node, refuses } } });
      await until('the reading to arrive', () => w.hub.resources.latest()[0]?.node.refuses === refuses);
    };
    await says(words);
    desk.serve();
    assert.equal(door.offer('a', { key: 'bug-1', kind: 'bug.reported', at: '2026-01-01T00:00:00.000Z', summary: 'It broke' }), 'kept');
    const { task } = await w.tasks!.create({ objective: 'Fix it', output: 'a fix', done: { kind: 'owner' }, nodeId: 'n1', cwd: '/fix' }, 'supervisor');
    await w.tasks!.tick();
    const now = () => { const t = w.db.tasks.get(task.id)!; return [t.status, t.reason, t.attempts]; };
    assert.deepEqual(now(), ['queued', words, 0]);
    const { state, decided } = desk.triage(1, { outcome: 'started', ref: `task:${task.id}` }, 'supervisor');
    assert.deepEqual([state, decided?.ref, desk.list().waiting], ['started', `task:${task.id}`, 0]);
    await says(null);
    await w.tasks!.tick();
    assert.deepEqual([now(), desk.get(1).state], [['working', null, 1], 'started'], 'nothing is left for her to do once there is room');
    assert.equal(w.hub.sessions.get('w1')?.domain, 'shop', 'its worker works for the domain of its folder (A-14)');
  } finally { desk.standby(); await w.done(); }
});

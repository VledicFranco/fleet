// What sessions take (O-12) on a real hub and server: each node's latest reading, its own sessions only, gone with its
// link; a message this hub does not know costs a node nothing; a node past its memory limit answers 409 with its words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NodeToHub, type NodeResources, type ResourceReading } from '@fleet/protocol';
import { owner, sleep, world } from './world.testkit.ts';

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
    assert.deepEqual(got.nodes, [{ nodeId: 'n1', ...reading(700, 's-n1', 's-n2', 'unknown'), sessions: reading(700, 's-n1').sessions }], 'the last one counts; n2 has said nothing (a node from before this)');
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

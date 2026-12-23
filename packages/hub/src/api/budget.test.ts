// The supervisor's budget (V-4) on a real hub and server with a stand-in node: its workers at once (spawned, restarted
// by a handoff, its tasks' own; a spawn the node answers late still counted), its starts an hour (spawns, filings and
// restarts, counted across a restart of the hub) and its studio calls a day (paint, edit, look, ask; counted once sent,
// given back only if Gemini billed nothing). A spend in flight holds its place, a refused one gives it back; while a
// linked computer has not reported its sessions, a start that needs them counted waits (503); the owner is never
// limited, and with no limits nothing changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { GeminiError, type Gemini } from '@fleet/gemini';
import type { SessionInfo } from '@fleet/protocol';
import { loadSecrets } from '../auth/index.ts';
import { MediaStore } from '../lysica/index.ts';
import { DRIVE_ALL } from '../rules/index.ts';
import type { Db } from '../store/index.ts';
import { arrived, owner, until, world } from './world.testkit.ts';

const t = new Date().toISOString();
const worker = (id: string, over: Partial<SessionInfo> = {}): SessionInfo => ({
  id, nodeId: 'n1', accountId: 'a1', name: id, cwd: '/w', role: 'worker', state: 'busy', createdAt: t, updatedAt: t, cols: 80, rows: 24, autoRotate: false, grant: 'observe', ...over,
});
const accounts = [{ id: 'a1', status: 'ready' }, { id: 'a2', status: 'ready' }];
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('painted')]);

type World = Awaited<ReturnType<typeof world>>;
/** POSTs (or GETs, without a body) as the owner (cookie) or as the supervisor (the API token). */
async function call(w: World, as: 'owner' | 'supervisor', p: string, body?: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> {
  const { base, cookie } = await owner(w);
  const headers: Record<string, string> = as === 'owner' ? { cookie, origin: `http://${base}` } : { authorization: `Bearer ${loadSecrets(w.dir, {}).secrets.apiToken}` };
  const r = await fetch(`http://${base}${p}`, body ? { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) } : { headers });
  return { status: r.status, body: await r.json() as Record<string, unknown> };
}
const spawn = (w: World, as: 'owner' | 'supervisor') => call(w, as, '/api/sessions', { nodeId: 'n1', cwd: '/w' });

/** A studio whose calls answer, or fail with `fail.status` (as GeminiError) while it is set. */
function studio(fail: { status: number | null } = { status: null }) {
  const answer = async <T>(v: T): Promise<T> => { if (fail.status !== null) throw new GeminiError(fail.status, 'Gemini failed'); return v; };
  const gemini = {
    ask: () => answer({ text: 'an answer', sources: [] }), look: () => answer('a cat'),
    image: () => answer({ mimeType: 'image/png', data: PNG }), edit: () => answer({ mimeType: 'image/png', data: PNG }),
  } as unknown as Gemini;
  return { lysica: (_hub: unknown, db: Db, dir: string) => ({ gemini, media: new MediaStore(path.join(dir, 'media'), db), voice: 'Leda', keeper: null }) };
}

test("the supervisor runs at most its workers at once; the owner's are not hers, and one ending frees a place", async () => {
  const w = await world(undefined, null, undefined, { supervisor: { workers: 1 } });
  try {
    const node = await w.node('exited', { accounts, results: { 'session.spawn': worker('s-new') } });
    const spawns = () => node.calls.filter((c) => c.method === 'session.spawn');
    assert.equal((await spawn(w, 'supervisor')).status, 200);
    const spawnId = spawns()[0].params.spawnId;
    assert.equal(typeof spawnId, 'string', 'her spawn carries an id the node keeps with the session');
    // This stand-in, like a node too old for spawn ids, answers without it: the session is hers by its id, where it runs.
    assert.deepEqual(w.db.budget.running().map((r) => [r.nodeId, r.sessionId]), [['n1', 's-new']]);
    // The node reports her session with that id: it is hers by it.
    node.send({ t: 'session', session: worker('s-new', { spawnId: spawnId as string }) });
    await node.heard();
    assert.deepEqual([...new Set(w.db.budget.running().map((r) => `${r.nodeId} ${r.sessionId} ${r.live}`))], ['n1 s-new true'], 'where it runs is recorded, for a hub that restarts');
    assert.equal(w.db.budget.workers(['session:s-new']).size, 1, 'by its session id too, for a node that drops the spawn id');
    const refused = await spawn(w, 'supervisor');
    assert.equal(refused.status, 429);
    assert.match(String(refused.body.error), /allows 1 workers of its own at once, and 1 are running, starting or waiting in its tasks/);
    assert.equal(spawns().length, 1, 'the node was never asked');
    assert.equal((await spawn(w, 'owner')).status, 200, "the owner's spawn is not the supervisor's");
    assert.equal(spawns()[1].params.spawnId, undefined, "the owner's spawn is not marked as hers");
    node.send({ t: 'session', session: worker('s-new', { spawnId: spawnId as string, state: 'exited' }) });
    await node.heard();
    assert.deepEqual(w.db.budget.running(), [], 'recorded as exited, for a hub that restarts');
    assert.equal((await spawn(w, 'supervisor')).status, 200);
  } finally { await w.done(); }
});

test('a spawn in flight holds its place (two at once, one place: one refused); a refused one gives it back; a late one is still hers', async () => {
  const w = await world(undefined, null, undefined, { supervisor: { workers: 1 } });
  try {
    const node = await w.node('exited', { accounts, delayMs: 300, results: { 'session.spawn': worker('s-new') } });
    const both = await Promise.all([1, 2].map(() => spawn(w, 'supervisor')));
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 429]);
    assert.equal(node.calls.filter((c) => c.method === 'session.spawn').length, 1);
  } finally { await w.done(); }
  const v = await world(undefined, null, undefined, { supervisor: { workers: 1, startsPerHour: 5 } });
  try {
    await v.node('exited', { accounts, refuse: { 'session.spawn': 'no such cwd' } });
    assert.equal((await spawn(v, 'supervisor')).status, 400);
    assert.deepEqual([v.hub.budget.usage().workers.used, v.hub.budget.usage().startsLastHour.used], [0, 0], 'a start the node refused holds nothing');
  } finally { await v.done(); }
  // The link is lost mid-spawn: the node may have started it. Its place stays held, and when the node reports the
  // session (by the spawn id it kept), it is hers.
  const x = await world(undefined, null, undefined, { supervisor: { workers: 3 } });
  try {
    const node = await x.node('exited', { accounts, hold: ['session.spawn'] });
    const pending = spawn(x, 'supervisor');
    const spawnId = (await arrived(node, 'session.spawn')).params.spawnId as string;
    node.close();
    assert.notEqual((await pending).status, 200);
    assert.equal(x.hub.budget.usage().workers.used, 1, 'held while the node may still start it');
    const back = await x.node('exited', { accounts });
    assert.equal(x.hub.budget.usage().workers.used, 0, 'its inventory shows no such session: the place frees');
    back.send({ t: 'session', session: worker('s-late', { spawnId }) });
    await back.heard();
    assert.deepEqual([...x.hub.budget.workers().live], ['s-late']);
  } finally { await x.done(); }
});

test('starts an hour: spawns and filings count, across a restart of the hub; an hour-old one does not; the refusal says when', async () => {
  const w = await world(undefined, null, undefined, { supervisor: { startsPerHour: 3 } }, { tasks: true });
  const dir = w.dir;
  try {
    w.db.budget.spend('start', new Date(Date.now() - 61 * 60_000));
    await w.node('exited', { accounts, results: { 'session.spawn': worker('s-new'), 'workdirs.resolve': { cwd: '/w/a' } } });
    assert.equal((await spawn(w, 'supervisor')).status, 200);
    const filed = await call(w, 'supervisor', '/api/tasks', { objective: 'o', output: 'f', nodeId: 'n1', cwd: '/w/a', done: { kind: 'owner' } });
    assert.equal(filed.status, 200, JSON.stringify(filed.body));
  } finally { await w.done(true); }
  const v = await world(dir, null, undefined, { supervisor: { startsPerHour: 3 } }, { tasks: true });
  try {
    await v.node('exited', { accounts, results: { 'session.spawn': worker('s-new'), 'workdirs.resolve': { cwd: '/w/b' } } });
    assert.equal(v.hub.budget.usage().startsLastHour.used, 2, 'the spawn and the filing before the restart count, the hour-old one does not');
    assert.equal((await spawn(v, 'supervisor')).status, 200);
    const oldest = v.db.budget.since('start', new Date(Date.now() - 60 * 60_000).toISOString()).oldest!;
    const refused = await call(v, 'supervisor', '/api/tasks', { objective: 'o', output: 'f', nodeId: 'n1', cwd: '/w/b', done: { kind: 'owner' } });
    assert.equal(refused.status, 429);
    assert.equal(refused.body.error, `the supervisor's budget allows 3 starts (sessions and tasks) an hour (the next place frees at ${new Date(Date.parse(oldest) + 60 * 60_000).toISOString()})`);
    assert.equal((await spawn(v, 'owner')).status, 200);
    assert.equal(v.hub.budget.usage().startsLastHour.used, 3, "the owner's spawn and her refused filing are not counted");
  } finally { await v.done(); }
});

test('her tasks: a filing holds a worker place (refused when none is left), and its worker stays hers after the task ends, until it has stopped (A-24)', async () => {
  const w = await world(undefined, null, undefined, { supervisor: { workers: 1 } }, { tasks: true });
  try {
    const node = await w.node('exited', { accounts, results: { 'workdirs.resolve': { cwd: '/w/a' }, 'session.spawn': worker('s-task') } });
    const filed = await call(w, 'supervisor', '/api/tasks', { objective: 'o', output: 'f', nodeId: 'n1', cwd: '/w/a', done: { kind: 'owner' } });
    assert.equal(filed.status, 200);
    assert.equal(w.hub.budget.usage().workers.used, 1, 'the task waiting for its worker holds a place');
    assert.equal((await spawn(w, 'supervisor')).status, 429, 'so a spawn of hers finds none');
    await w.tasks!.tick();
    const spawnId = node.calls.find((c) => c.method === 'session.spawn')!.params.spawnId as string;
    assert.equal(typeof spawnId, 'string', "her task's worker carries an id the node keeps");
    node.send({ t: 'session', session: worker('s-task', { spawnId }) });
    await node.heard();
    const task = (filed.body.task as { id: number }).id;
    assert.equal((await call(w, 'supervisor', `/api/tasks/${task}/cancel`, {})).status, 200);
    assert.deepEqual([...w.hub.budget.workers().live], ['s-task'], 'canceled, its worker still runs, and is still hers');
    const again = await call(w, 'supervisor', '/api/tasks', { objective: 'o', output: 'f', nodeId: 'n1', cwd: '/w/a2', done: { kind: 'owner' }, key: 'k2' });
    assert.equal(again.status, 429, 'no filing past her workers');
    assert.match(String(again.body.error), /A worker counts until it has ended: Fleet ends a task's own within half a minute of the task's end, .* one the supervisor may not drive only the owner can stop$/);
    assert.equal(w.db.tasks.list({ active: true }).length, 0, 'nothing queued that would hold a folder or a slot from the owner');
    // As that says: with "drives every worker" off she cannot free the place herself; Fleet's next tick does.
    const { base } = await owner(w);
    assert.equal((await fetch(`http://${base}/api/sessions/s-task`, { method: 'DELETE', headers: { authorization: `Bearer ${loadSecrets(w.dir, {}).secrets.apiToken}` } })).status, 403);
    assert.ok(!node.calls.some((c) => c.method === 'session.kill'), 'her stop never reached the node');
    await w.tasks!.tick();
    await arrived(node, 'session.kill');
    node.send({ t: 'session', session: worker('s-task', { spawnId, state: 'exited' }) });
    await node.heard();
    assert.equal((await call(w, 'supervisor', '/api/tasks', { objective: 'o', output: 'f', nodeId: 'n1', cwd: '/w/a2', done: { kind: 'owner' }, key: 'k2' })).status, 200);
  } finally { await w.done(); }
});

test('a handoff that starts an exited worker again is a start and a worker of hers; one she may not afford is refused', async () => {
  const w = await world(undefined, null, undefined, { supervisor: { workers: 1, startsPerHour: 10 } });
  try {
    w.db.setSetting(DRIVE_ALL, 'true');
    // The stand-in's own session s-n1 is exited, on a2.
    const node = await w.node('exited', { accounts, results: { 'session.spawn': worker('s-new'), 'session.handoff': worker('s-n1', { accountId: 'a1' }) } });
    assert.equal((await spawn(w, 'supervisor')).status, 200);
    node.send({ t: 'session', session: worker('s-new', { spawnId: node.calls[0].params.spawnId as string }) });
    await node.heard();
    const refused = await call(w, 'supervisor', '/api/sessions/s-n1/handoff', { accountId: 'a1' });
    assert.equal(refused.status, 429);
    assert.ok(!node.calls.some((c) => c.method === 'session.handoff'), 'the node was never asked');
    node.send({ t: 'session', session: worker('s-new', { state: 'exited' }) });
    await node.heard();
    assert.equal((await call(w, 'supervisor', '/api/sessions/s-n1/handoff', { accountId: 'a1' })).status, 200);
    assert.deepEqual([...w.hub.budget.workers().live], ['s-n1'], 'restarted by her, it is hers');
    assert.equal(w.hub.budget.usage().startsLastHour.used, 2);
  } finally { await w.done(); }
});

test("studio calls a day: paint, edit, look and ask count once sent, a failure Gemini billed too; the owner's do not; her status shows the budget", async () => {
  const fail: { status: number | null } = { status: null };
  const w = await world(undefined, null, undefined, { supervisor: { studioPerDay: 4 } }, studio(fail));
  try {
    w.db.budget.spend('studio', new Date(Date.now() - 25 * 60 * 60_000));
    // Refused before any work (unreachable, 502): free. Timed out (504): Gemini usually finishes and bills it.
    fail.status = 502;
    assert.equal((await call(w, 'supervisor', '/api/lysica/ask', { question: 'why?' })).status, 502);
    assert.equal(w.hub.budget.usage().studioLastDay.used, 0);
    fail.status = 504;
    assert.equal((await call(w, 'supervisor', '/api/lysica/ask', { question: 'why?' })).status, 504);
    assert.equal(w.hub.budget.usage().studioLastDay.used, 1);
    fail.status = null;
    const pic = await call(w, 'supervisor', '/api/lysica/images', { prompt: 'a cat' });
    assert.equal(pic.status, 200);
    assert.equal((await call(w, 'supervisor', `/api/lysica/images/${String(pic.body.id)}/edit`, { change: 'a hat' })).status, 200);
    assert.equal((await call(w, 'supervisor', '/api/lysica/look', { ids: [pic.body.id], question: 'what?' })).status, 200);
    assert.equal((await call(w, 'owner', '/api/lysica/ask', { question: 'mine' })).status, 200, "the owner's calls are the owner's");
    for (const [p, body] of [['/api/lysica/images', { prompt: 'x' }], ['/api/lysica/look', { ids: [pic.body.id], question: 'q' }], ['/api/lysica/ask', { question: 'q' }]] as const) {
      const refused = await call(w, 'supervisor', p, body);
      assert.equal(refused.status, 429, p);
      assert.match(String(refused.body.error), /allows 4 studio calls a day \(the next place frees at /);
    }
    const status = await call(w, 'owner', '/api/lysica');
    assert.deepEqual(status.body.budget, { workers: { used: 0, cap: null }, startsLastHour: { used: 0, cap: null }, studioLastDay: { used: 4, cap: 4 } });
  } finally { await w.done(); }
});

test('with no limits the supervisor is not held back, and what it spends is still recorded for a limit set later', async () => {
  const w = await world();
  try {
    await w.node('exited', { accounts, results: { 'session.spawn': worker('s-new') } });
    for (let i = 0; i < 3; i++) assert.equal((await spawn(w, 'supervisor')).status, 200);
    assert.equal(w.hub.budget.usage().startsLastHour.used, 3);
  } finally { await w.done(); }
});

test('until a linked computer has reported its sessions, a start of hers that needs her workers counted waits (503)', async () => {
  const w = await world(undefined, null, undefined, { supervisor: { workers: 2 } });
  try {
    await w.node('exited', { nodeId: 'n2', accounts, results: { 'session.spawn': worker('s-new', { nodeId: 'n2' }) } });
    // n1 is linked at once and sends its inventory once told to.
    let report!: () => void;
    const told = new Promise<void>((r) => { report = r; });
    const linking = w.node('exited', { accounts: [{ id: 'b1', status: 'ready' }], before: () => told });
    await until('n1 to be linked', () => w.hub.linkedNodes().includes('n1'));
    const onN2 = () => call(w, 'supervisor', '/api/sessions', { nodeId: 'n2', cwd: '/w' });
    const early = await onN2();
    assert.equal(early.status, 503, JSON.stringify(early.body));
    assert.match(String(early.body.error), /every online computer has reported its sessions/);
    assert.equal(w.hub.budget.usage().startsLastHour.used, 0, 'nothing recorded');
    report();
    await linking;
    assert.equal((await onN2()).status, 200);
  } finally { await w.done(); }
});

test('a filing and a spawn at once, one place: one is refused; a filing refused, or one already filed, gives its start back', async () => {
  const w = await world(undefined, null, undefined, { supervisor: { workers: 1, startsPerHour: 10 } }, { tasks: true });
  try {
    const node = await w.node('exited', { accounts, delayMs: 300, results: { 'session.spawn': worker('s-new'), 'workdirs.resolve': { cwd: '/w/a' } } });
    const both = await Promise.all([
      call(w, 'supervisor', '/api/tasks', { objective: 'o', output: 'f', nodeId: 'n1', cwd: '/w/a', done: { kind: 'owner' } }),
      arrived(node, 'workdirs.resolve').then(() => spawn(w, 'supervisor')),
    ]);
    assert.deepEqual(both.map((r) => r.status), [200, 429], JSON.stringify(both.map((r) => r.body)));
  } finally { await w.done(); }
  const v = await world(undefined, null, undefined, { supervisor: { workers: 5, startsPerHour: 10 } }, { tasks: true });
  try {
    for (const nodeId of ['n1', 'n2']) await v.node('exited', { nodeId, accounts: [{ id: `${nodeId}-a`, status: 'ready' }], delayMs: 200, results: { 'workdirs.resolve': { cwd: '/w/a' } } });
    const bad = await call(v, 'supervisor', '/api/tasks', { output: 'f', nodeId: 'n1', cwd: '/w/a', done: { kind: 'owner' } });
    assert.equal(bad.status, 400);
    assert.deepEqual([v.hub.budget.usage().workers.used, v.hub.budget.usage().startsLastHour.used], [0, 0], 'a refused filing holds nothing');
    // The same key filed twice at once (on two computers, so no folder is busy): the second is the first.
    const file = (nodeId: string) => call(v, 'supervisor', '/api/tasks', { objective: 'o', output: 'f', nodeId, cwd: '/w/a', done: { kind: 'owner' }, key: 'same' });
    const twice = await Promise.all([file('n1'), file('n2')]);
    assert.deepEqual(twice.map((r) => r.status), [200, 200], JSON.stringify(twice.map((r) => r.body)));
    assert.equal(twice.filter((r) => r.body.existing).length, 1, 'the second is the first');
    assert.deepEqual([v.hub.budget.usage().workers.used, v.hub.budget.usage().startsLastHour.used], [1, 1], 'one task filed: one start, one place');
  } finally { await v.done(); }
});

test('a handoff of hers that fails while the session is still exited gives its start back, and the session is not hers', async () => {
  const w = await world(undefined, null, undefined, { supervisor: { workers: 1, startsPerHour: 10 } });
  try {
    w.db.setSetting(DRIVE_ALL, 'true');
    await w.node('exited', { accounts, refuse: { 'session.handoff': 'the account is gone' } });
    const early = await call(w, 'supervisor', '/api/sessions/s-n1/handoff', { accountId: 'nope' });
    assert.equal(early.status, 409, 'refused by the hub before the node is asked');
    assert.deepEqual([w.hub.budget.usage().workers.used, w.hub.budget.usage().startsLastHour.used], [0, 0]);
    const failed = await call(w, 'supervisor', '/api/sessions/s-n1/handoff', { accountId: 'a1' });
    assert.notEqual(failed.status, 200);
    assert.deepEqual([w.hub.budget.usage().workers.used, w.hub.budget.usage().startsLastHour.used], [0, 0]);
    assert.equal(w.db.budget.workers(['session:s-n1']).size, 0);
  } finally { await w.done(); }
});

test('a handoff of hers the node did not answer may have started the session: its start stays, and it holds a place', async () => {
  const w = await world(undefined, null, undefined, { supervisor: { workers: 1, startsPerHour: 10 } });
  try {
    w.db.setSetting(DRIVE_ALL, 'true');
    const node = await w.node('exited', { accounts, hold: ['session.handoff'] });
    const pending = call(w, 'supervisor', '/api/sessions/s-n1/handoff', { accountId: 'a1' });
    await arrived(node, 'session.handoff');
    node.close();
    assert.notEqual((await pending).status, 200);
    assert.deepEqual([w.hub.budget.usage().workers.used, w.hub.budget.usage().startsLastHour.used], [1, 1], 'the node may have started it');
    assert.equal((await spawn(w, 'supervisor')).status, 429, 'its place is held while n1 is away');
    await w.node('busy', { accounts, results: { 'session.spawn': worker('s-new') } });
    assert.deepEqual([...w.hub.budget.workers().live], ['s-n1'], 'it did: hers');
    assert.equal((await spawn(w, 'supervisor')).status, 429);
  } finally { await w.done(); }
});

test('her worker counts while its link is down and after a restart of the hub, as last recorded', async () => {
  const w = await world(undefined, null, undefined, { supervisor: { workers: 5 } });
  const dir = w.dir;
  try {
    const node = await w.node('exited', { accounts, results: { 'session.spawn': worker('s-new') } });
    assert.equal((await spawn(w, 'supervisor')).status, 200);
    node.send({ t: 'session', session: worker('s-new', { spawnId: node.calls[0].params.spawnId as string }) });
    await node.heard();
    assert.ok(w.db.budget.running().every((r) => r.leftAt === null));
    node.close();
    await node.left();
    assert.ok(w.db.budget.running().every((r) => r.leftAt !== null), 'it counts as last seen from when the link closed');
    assert.deepEqual([...w.hub.budget.workers().live], ['s-new']);
  } finally { await w.done(true); }
  const v = await world(dir, null, undefined, { supervisor: { workers: 5 } });
  try {
    assert.deepEqual([...v.hub.budget.workers().live], ['s-new'], 'no node linked yet: as last recorded');
  } finally { await v.done(); }
});

test('a handoff the node fails after it started the session again on its own account keeps her start: the session is hers', async () => {
  const w = await world(undefined, null, undefined, { supervisor: { workers: 1, startsPerHour: 5 } });
  try {
    w.db.setSetting(DRIVE_ALL, 'true');
    const node = await w.node('exited', { accounts, hold: ['session.handoff'], results: { 'session.spawn': worker('s-new') } });
    const pending = call(w, 'supervisor', '/api/sessions/s-n1/handoff', { accountId: 'a1' });
    await arrived(node, 'session.handoff');
    // As the node does when it cannot copy the conversation: the session runs again, then the error.
    const id = node.held.find((c) => c.method === 'session.handoff')!;
    node.session('busy');
    node.send({ t: 'rpc.result', id: id.id, ok: false, error: 'handoff failed: could not copy the conversation' });
    assert.notEqual((await pending).status, 200);
    assert.deepEqual([w.hub.budget.usage().workers.used, w.hub.budget.usage().startsLastHour.used], [1, 1]);
    assert.deepEqual([...w.hub.budget.workers().live], ['s-n1']);
    assert.equal((await spawn(w, 'supervisor')).status, 429);
  } finally { await w.done(); }
});

test('a hub given the public port counts her workers on nodes the hub before it had linked from then (V-4)', async () => {
  const w = await world();
  try {
    await w.node('exited', { accounts });
    w.db.budget.worker('spawn:z'); w.db.budget.worker('spawn:y');
    w.db.budget.seen(['spawn:z'], 'n7', 's-z', true);
    w.db.budget.seen(['spawn:y'], 'n1', 's-y', true);
    w.hub.activate();
    const left = Object.fromEntries(w.db.budget.running().map((r) => [r.nodeId, r.leftAt]));
    assert.notEqual(left.n7, null, 'stamped once it serves');
    assert.equal(left.n1, null, 'n1 is linked to it: not left');
  } finally { await w.done(); }
});

// The supervisor's budget (V-4) on a real hub and server with a stand-in node: its workers at once (spawned, restarted
// by a handoff, its tasks' own; a spawn the node answers late still counted), its starts an hour (spawns, filings and
// restarts, counted across a restart of the hub) and its studio calls a day (paint, edit, look, ask; only once Gemini
// answered). A spend in flight holds its place, a refused one gives it back; the owner is never limited, and with no
// limits nothing changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { GeminiError, type Gemini } from '@fleet/gemini';
import type { SessionInfo } from '@fleet/protocol';
import { loadSecrets } from '../auth/index.ts';
import { MediaStore } from '../lysica/index.ts';
import { DRIVE_ALL } from '../rules/index.ts';
import type { Db } from '../store/index.ts';
import { owner, sleep, world } from './world.testkit.ts';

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

/** A studio whose calls answer, or fail with Gemini's 503 while `fail.on` is set. */
function studio(fail = { on: false }) {
  const answer = async <T>(v: T): Promise<T> => { if (fail.on) throw new GeminiError(503, 'Gemini is busy'); return v; };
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
    await sleep(100);
    const spawns = () => node.calls.filter((c) => c.method === 'session.spawn');
    assert.equal((await spawn(w, 'supervisor')).status, 200);
    const spawnId = spawns()[0].params.spawnId;
    assert.equal(typeof spawnId, 'string', 'her spawn carries an id the node keeps with the session');
    // The node reports her session with that id: it is hers by it.
    node.send({ t: 'session', session: worker('s-new', { spawnId: spawnId as string }) });
    await sleep(100);
    const refused = await spawn(w, 'supervisor');
    assert.equal(refused.status, 429);
    assert.match(String(refused.body.error), /allows 1 workers of its own at once, and 1 are running, starting or waiting in its tasks/);
    assert.equal(spawns().length, 1, 'the node was never asked');
    assert.equal((await spawn(w, 'owner')).status, 200, "the owner's spawn is not the supervisor's");
    assert.equal(spawns()[1].params.spawnId, undefined, "the owner's spawn is not marked as hers");
    node.send({ t: 'session', session: worker('s-new', { spawnId: spawnId as string, state: 'exited' }) });
    await sleep(100);
    assert.equal((await spawn(w, 'supervisor')).status, 200);
  } finally { await w.done(); }
});

test('a spawn in flight holds its place (two at once, one place: one refused); a refused one gives it back; a late one is still hers', async () => {
  const w = await world(undefined, null, undefined, { supervisor: { workers: 1 } });
  try {
    const node = await w.node('exited', { accounts, delayMs: 300, results: { 'session.spawn': worker('s-new') } });
    await sleep(100);
    const both = await Promise.all([1, 2].map(() => spawn(w, 'supervisor')));
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 429]);
    assert.equal(node.calls.filter((c) => c.method === 'session.spawn').length, 1);
  } finally { await w.done(); }
  const v = await world(undefined, null, undefined, { supervisor: { workers: 1, startsPerHour: 5 } });
  try {
    await v.node('exited', { accounts, refuse: { 'session.spawn': 'no such cwd' } });
    await sleep(100);
    assert.equal((await spawn(v, 'supervisor')).status, 400);
    assert.deepEqual([v.hub.budget.usage().workers.used, v.hub.budget.usage().startsLastHour.used], [0, 0], 'a start the node refused holds nothing');
  } finally { await v.done(); }
  // The link is lost mid-spawn: the node may have started it. Its place stays held, and when the node reports the
  // session (by the spawn id it kept), it is hers.
  const x = await world(undefined, null, undefined, { supervisor: { workers: 3 } });
  try {
    const node = await x.node('exited', { accounts, hold: ['session.spawn'] });
    await sleep(100);
    const pending = spawn(x, 'supervisor');
    await sleep(100);
    const spawnId = node.calls.find((c) => c.method === 'session.spawn')!.params.spawnId as string;
    node.close();
    assert.notEqual((await pending).status, 200);
    assert.equal(x.hub.budget.usage().workers.used, 1, 'held while the node may still start it');
    const back = await x.node('exited', { accounts });
    back.send({ t: 'session', session: worker('s-late', { spawnId }) });
    await sleep(100);
    assert.deepEqual([...x.hub.budget.workers().live], ['s-late']);
  } finally { await x.done(); }
});

test('starts an hour: spawns and filings count, across a restart of the hub; an hour-old one does not; the refusal says when', async () => {
  const w = await world(undefined, null, undefined, { supervisor: { startsPerHour: 3 } }, { tasks: true });
  const dir = w.dir;
  try {
    w.db.budget.spend('start', new Date(Date.now() - 61 * 60_000));
    await w.node('exited', { accounts, results: { 'session.spawn': worker('s-new'), 'workdirs.resolve': { cwd: '/w/a' } } });
    await sleep(100);
    assert.equal((await spawn(w, 'supervisor')).status, 200);
    const filed = await call(w, 'supervisor', '/api/tasks', { objective: 'o', output: 'f', nodeId: 'n1', cwd: '/w/a', done: { kind: 'owner' } });
    assert.equal(filed.status, 200, JSON.stringify(filed.body));
  } finally { await w.done(true); }
  const v = await world(dir, null, undefined, { supervisor: { startsPerHour: 3 } }, { tasks: true });
  try {
    await v.node('exited', { accounts, results: { 'session.spawn': worker('s-new'), 'workdirs.resolve': { cwd: '/w/b' } } });
    await sleep(100);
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

test('her tasks: a filing holds a worker place (refused when none is left), and its worker stays hers after the task ends', async () => {
  const w = await world(undefined, null, undefined, { supervisor: { workers: 1 } }, { tasks: true });
  try {
    const node = await w.node('exited', { accounts, results: { 'workdirs.resolve': { cwd: '/w/a' }, 'session.spawn': worker('s-task') } });
    await sleep(100);
    const filed = await call(w, 'supervisor', '/api/tasks', { objective: 'o', output: 'f', nodeId: 'n1', cwd: '/w/a', done: { kind: 'owner' } });
    assert.equal(filed.status, 200);
    assert.equal(w.hub.budget.usage().workers.used, 1, 'the task waiting for its worker holds a place');
    assert.equal((await spawn(w, 'supervisor')).status, 429, 'so a spawn of hers finds none');
    await w.tasks!.tick();
    const spawnId = node.calls.find((c) => c.method === 'session.spawn')!.params.spawnId as string;
    assert.equal(typeof spawnId, 'string', "her task's worker carries an id the node keeps");
    node.send({ t: 'session', session: worker('s-task', { spawnId }) });
    await sleep(100);
    const task = (filed.body.task as { id: number }).id;
    assert.equal((await call(w, 'supervisor', `/api/tasks/${task}/cancel`, {})).status, 200);
    assert.deepEqual([...w.hub.budget.workers().live], ['s-task'], 'canceled, its worker still runs, and is still hers');
    const again = await call(w, 'supervisor', '/api/tasks', { objective: 'o', output: 'f', nodeId: 'n1', cwd: '/w/a2', done: { kind: 'owner' }, key: 'k2' });
    assert.equal(again.status, 429, 'no filing past her workers');
    assert.equal(w.db.tasks.list({ active: true }).length, 0, 'nothing queued that would hold a folder or a slot from the owner');
  } finally { await w.done(); }
});

test('a handoff that starts an exited worker again is a start and a worker of hers; one she may not afford is refused', async () => {
  const w = await world(undefined, null, undefined, { supervisor: { workers: 1, startsPerHour: 10 } });
  try {
    w.db.setSetting(DRIVE_ALL, 'true');
    // The stand-in's own session s-n1 is exited, on a2.
    const node = await w.node('exited', { accounts, results: { 'session.spawn': worker('s-new'), 'session.handoff': worker('s-n1', { accountId: 'a1' }) } });
    await sleep(100);
    assert.equal((await spawn(w, 'supervisor')).status, 200);
    node.send({ t: 'session', session: worker('s-new', { spawnId: node.calls[0].params.spawnId as string }) });
    await sleep(100);
    const refused = await call(w, 'supervisor', '/api/sessions/s-n1/handoff', { accountId: 'a1' });
    assert.equal(refused.status, 429);
    assert.ok(!node.calls.some((c) => c.method === 'session.handoff'), 'the node was never asked');
    node.send({ t: 'session', session: worker('s-new', { state: 'exited' }) });
    await sleep(100);
    assert.equal((await call(w, 'supervisor', '/api/sessions/s-n1/handoff', { accountId: 'a1' })).status, 200);
    assert.deepEqual([...w.hub.budget.workers().live], ['s-n1'], 'restarted by her, it is hers');
    assert.equal(w.hub.budget.usage().startsLastHour.used, 2);
  } finally { await w.done(); }
});

test("studio calls a day: paint, edit, look and ask count once Gemini answered; the owner's do not; her status shows the budget", async () => {
  const fail = { on: false };
  const w = await world(undefined, null, undefined, { supervisor: { studioPerDay: 4 } }, studio(fail));
  try {
    w.db.budget.spend('studio', new Date(Date.now() - 25 * 60 * 60_000));
    fail.on = true;
    assert.equal((await call(w, 'supervisor', '/api/lysica/ask', { question: 'why?' })).status, 503);
    fail.on = false;
    const pic = await call(w, 'supervisor', '/api/lysica/images', { prompt: 'a cat' });
    assert.equal(pic.status, 200);
    assert.equal((await call(w, 'supervisor', `/api/lysica/images/${String(pic.body.id)}/edit`, { change: 'a hat' })).status, 200);
    assert.equal((await call(w, 'supervisor', '/api/lysica/look', { ids: [pic.body.id], question: 'what?' })).status, 200);
    assert.equal((await call(w, 'owner', '/api/lysica/ask', { question: 'mine' })).status, 200, "the owner's calls are the owner's");
    assert.equal((await call(w, 'supervisor', '/api/lysica/ask', { question: 'why?' })).status, 200);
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
    await sleep(100);
    for (let i = 0; i < 3; i++) assert.equal((await spawn(w, 'supervisor')).status, 200);
    assert.equal(w.hub.budget.usage().startsLastHour.used, 3);
  } finally { await w.done(); }
});

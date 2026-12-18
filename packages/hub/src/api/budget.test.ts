// The supervisor's budget (V-4) on a real hub and server with a stand-in node: its workers at once, its starts an hour
// (counted from the audit log, so a restarted hub remembers them) and its studio calls a day; a spend in flight holds
// its place; the owner is never limited, and with no limits nothing changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { GeminiError, type Gemini } from '@fleet/gemini';
import type { SessionInfo } from '@fleet/protocol';
import { loadSecrets } from '../auth/index.ts';
import { MediaStore } from '../lysica/index.ts';
import { owner, sleep, world } from './world.testkit.ts';

const t = new Date().toISOString();
const worker = (id: string, over: Partial<SessionInfo> = {}): SessionInfo => ({
  id, nodeId: 'n1', accountId: 'a1', name: id, cwd: '/w', role: 'worker', state: 'busy', createdAt: t, updatedAt: t, cols: 80, rows: 24, autoRotate: false, grant: 'observe', ...over,
});
const accounts = [{ id: 'a1', status: 'ready' }];

type World = Awaited<ReturnType<typeof world>>;
/** POSTs (or GETs, without a body) as the owner (cookie) or as the supervisor (the API token). */
async function call(w: World, as: 'owner' | 'supervisor', p: string, body?: Record<string, unknown>): Promise<{ status: number; body: Record<string, unknown> }> {
  const { base, cookie } = await owner(w);
  const headers: Record<string, string> = as === 'owner' ? { cookie, origin: `http://${base}` } : { authorization: `Bearer ${loadSecrets(w.dir, {}).secrets.apiToken}` };
  const r = await fetch(`http://${base}${p}`, body ? { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) } : { headers });
  return { status: r.status, body: await r.json() as Record<string, unknown> };
}

/** A studio whose `ask` answers, or fails with Gemini's 503 while `fail.on` is set. */
function studio(fail = { on: false }) {
  const gemini = { ask: async () => { if (fail.on) throw new GeminiError(503, 'Gemini is busy'); return { text: 'an answer', sources: [] }; } } as unknown as Gemini;
  return (_hub: unknown, db: ConstructorParameters<typeof MediaStore>[1], dir: string) => ({ gemini, media: new MediaStore(path.join(dir, 'media'), db), voice: 'Leda', keeper: null });
}

test('the supervisor runs at most its workers at once; the owner is not limited, and one ending frees a place', async () => {
  const w = await world(undefined, null, undefined, { supervisor: { workers: 1 } });
  try {
    const node = await w.node('exited', { accounts, results: { 'session.spawn': worker('s-new') } });
    await sleep(100);
    const spawns = () => node.calls.filter((c) => c.method === 'session.spawn').length;
    assert.equal((await call(w, 'supervisor', '/api/sessions', { nodeId: 'n1', cwd: '/w' })).status, 200);
    const refused = await call(w, 'supervisor', '/api/sessions', { nodeId: 'n1', cwd: '/w' });
    assert.equal(refused.status, 429);
    assert.match(String(refused.body.error), /allows 1 workers of its own at once, and 1 are running or starting/);
    assert.equal(spawns(), 1, 'the node was never asked');
    assert.equal((await call(w, 'owner', '/api/sessions', { nodeId: 'n1', cwd: '/w' })).status, 200, "the owner's spawn is not the supervisor's");
    // The owner's session is not hers: only s-new counts, and once it exits she may start another.
    node.send({ t: 'session', session: worker('s-new', { state: 'exited' }) });
    await sleep(100);
    assert.equal((await call(w, 'supervisor', '/api/sessions', { nodeId: 'n1', cwd: '/w' })).status, 200);
  } finally { await w.done(); }
});

test('a spawn in flight holds its place: two at once with one place left, one is refused; a refused start gives it back', async () => {
  const w = await world(undefined, null, undefined, { supervisor: { workers: 1 } });
  try {
    const node = await w.node('exited', { accounts, delayMs: 300, results: { 'session.spawn': worker('s-new') } });
    await sleep(100);
    const both = await Promise.all([1, 2].map(() => call(w, 'supervisor', '/api/sessions', { nodeId: 'n1', cwd: '/w' })));
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 429]);
    assert.equal(node.calls.filter((c) => c.method === 'session.spawn').length, 1);
  } finally { await w.done(); }
  const v = await world(undefined, null, undefined, { supervisor: { workers: 1 } });
  try {
    await v.node('exited', { accounts, refuse: { 'session.spawn': 'no such cwd' } });
    await sleep(100);
    assert.equal((await call(v, 'supervisor', '/api/sessions', { nodeId: 'n1', cwd: '/w' })).status, 400);
    assert.equal(v.hub.budget.usage().workers.used, 0, 'a start the node refused holds nothing');
  } finally { await v.done(); }
});

test('starts an hour count spawns from the audit log: an hour-old one does not, a restarted hub remembers, the refusal says when', async () => {
  const w = await world(undefined, null, undefined, { supervisor: { startsPerHour: 2 } });
  let dir = w.dir;
  try {
    w.db.addEvent({ at: new Date(Date.now() - 61 * 60_000).toISOString(), kind: 'audit.spawn', actor: 'supervisor', data: {} });
    await w.node('exited', { accounts, results: { 'session.spawn': worker('s-new') } });
    await sleep(100);
    assert.equal((await call(w, 'supervisor', '/api/sessions', { nodeId: 'n1', cwd: '/w' })).status, 200);
    dir = w.dir;
  } finally { await w.done(true); }
  const v = await world(dir, null, undefined, { supervisor: { startsPerHour: 2 } });
  try {
    await v.node('exited', { accounts, results: { 'session.spawn': worker('s-new') } });
    await sleep(100);
    assert.equal((await call(v, 'supervisor', '/api/sessions', { nodeId: 'n1', cwd: '/w' })).status, 200);
    assert.equal(v.hub.budget.usage().startsLastHour.used, 2, 'the spawn before the restart counts, the hour-old one does not');
    const first = v.db.auditEvents().filter((e) => e.kind === 'audit.spawn' && e.actor === 'supervisor').map((e) => e.at).sort()[1];
    const refused = await call(v, 'supervisor', '/api/sessions', { nodeId: 'n1', cwd: '/w' });
    assert.equal(refused.status, 429);
    assert.match(String(refused.body.error), /allows 2 starts \(sessions and tasks\) an hour/);
    assert.ok(String(refused.body.error).includes(new Date(Date.parse(first) + 60 * 60_000).toISOString()), 'it says when the oldest start leaves the hour');
    assert.equal((await call(v, 'owner', '/api/sessions', { nodeId: 'n1', cwd: '/w' })).status, 200);
  } finally { await v.done(); }
});

test("studio calls a day: the supervisor's are counted (a failed one is not), the owner's are not, and her status shows the budget", async () => {
  const fail = { on: false };
  const w = await world(undefined, null, undefined, { supervisor: { studioPerDay: 1 } }, studio(fail) as never);
  try {
    w.db.addEvent({ at: new Date(Date.now() - 25 * 60 * 60_000).toISOString(), kind: 'audit.lysica.ask', actor: 'supervisor', data: {} });
    fail.on = true;
    assert.equal((await call(w, 'supervisor', '/api/lysica/ask', { question: 'why?' })).status, 503);
    fail.on = false;
    assert.equal((await call(w, 'supervisor', '/api/lysica/ask', { question: 'why?' })).status, 200);
    const refused = await call(w, 'supervisor', '/api/lysica/ask', { question: 'and now?' });
    assert.equal(refused.status, 429);
    assert.match(String(refused.body.error), /allows 1 studio calls a day \(the next place frees at /);
    assert.equal((await call(w, 'owner', '/api/lysica/ask', { question: 'mine' })).status, 200, "the owner's calls are the owner's");
    const status = await call(w, 'owner', '/api/lysica');
    assert.deepEqual(status.body.budget, { workers: { used: 0, cap: null }, startsLastHour: { used: 0, cap: null }, studioLastDay: { used: 1, cap: 1 } });
  } finally { await w.done(); }
});

test('with no limits the supervisor is not held back and nothing is counted in flight', async () => {
  const w = await world();
  try {
    await w.node('exited', { accounts, results: { 'session.spawn': worker('s-new') } });
    await sleep(100);
    for (let i = 0; i < 3; i++) assert.equal((await call(w, 'supervisor', '/api/sessions', { nodeId: 'n1', cwd: '/w' })).status, 200);
    assert.equal(w.hub.budget.hold('supervisor', 'spawn'), null);
  } finally { await w.done(); }
});

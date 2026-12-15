// A real hub and server handing over to a new release (ADR-006): what reaches it late is sent on (1012), and right
// after it takes the port it treats every session as typed in, since it cannot know whether the owner was typing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { PROTOCOL_VERSION, type SessionInfo } from '@fleet/protocol';
import { EventEmitter } from 'node:events';
import net from 'node:net';
import { Auth, loadSecrets } from '../auth/index.ts';
import { attachKeeper } from '../keeper/index.ts';
import { Hub } from '../fleet/index.ts';
import { Db } from '../store/index.ts';
import { createServer } from './server.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** What `p` gives within `ms`, else 'still waiting': the wait's own timeout also answers false, so "ended" needs a clock. */
const soon = <T,>(p: Promise<T>, ms = 1000) => Promise.race([p, sleep(ms).then(() => 'still waiting' as const)]);

async function world(shared?: string, release: string | null = null) {
  const dir = shared ?? fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-handover-'));
  const db = new Db(dir);
  const hub = new Hub(db, { publicUrl: 'http://hub', allowedPermissionModes: [], rotateResumePrompt: 'continue', humanActiveMs: 200, heartbeatMs: 60_000, release });
  const server = createServer(hub, new Auth(loadSecrets(dir, { FLEET_NODE_TOKEN: 'node-token' }).secrets), dir);
  const routed: string[] = [];
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  /** Dials /ws/node as a node; resolves with the close code, or 'open' if the hub kept the link for 300 ms. */
  const dial = () => new Promise<number | 'open'>((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/node`, { headers: { authorization: 'Bearer node-token' } });
    const t = setTimeout(() => { ws.close(); resolve('open'); }, 300);
    ws.on('close', (code) => { clearTimeout(t); resolve(code); });
    ws.on('error', () => undefined);
  });
  /**
   * A stand-in node with one session in `state`; it answers every RPC (but those in `hold`) and remembers the calls.
   * `hello` adds to its hello (its release, a keeper), `results` answers a method, `accounts` are its accounts.
   */
  type StandIn = { calls: Array<{ method: string; params: Record<string, unknown> }>; welcome: Record<string, unknown>; session(st: SessionInfo['state']): void; forget(): void; close(): void };
  const node = (state: SessionInfo['state'], o: { nodeId?: string; autoPong?: boolean; hello?: Record<string, unknown>; results?: Record<string, unknown>; hold?: string[]; accounts?: Array<{ id: string; status: string }>; inventoryDelayMs?: number } = {}) => new Promise<StandIn>((resolve) => {
    const nodeId = o.nodeId ?? 'n1';
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/node`, { headers: { authorization: 'Bearer node-token' }, autoPong: o.autoPong ?? true });
    const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
    const t = new Date().toISOString();
    const info = (st: SessionInfo['state']): SessionInfo => ({ id: `s-${nodeId}`, nodeId, accountId: 'a2', name: 'w', cwd: '/w', role: 'worker', state: st, createdAt: t, updatedAt: t, cols: 80, rows: 24, autoRotate: true, grant: 'observe' });
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', protocol: PROTOCOL_VERSION, nodeId, name: nodeId, hostname: 'h', os: 'test', version: '0', claudeVersion: null, roots: [], ...o.hello })));
    const accounts = (o.accounts ?? []).map((a) => ({ nodeId, name: a.id, configDir: `/c/${a.id}`, ...a }));
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw)) as { t: string; id?: number; method?: string; params?: Record<string, unknown> };
      if (m.t === 'welcome') {
        const inventory = () => {
          ws.send(JSON.stringify({ t: 'inventory', accounts, sessions: [info(state)] }));
          resolve({ calls, welcome: m, session: (st) => ws.send(JSON.stringify({ t: 'session', session: info(st) })),
            forget: () => ws.send(JSON.stringify({ t: 'inventory', accounts, sessions: [] })), close: () => ws.close() });
        };
        if (o.inventoryDelayMs) setTimeout(inventory, o.inventoryDelayMs); else inventory();
      } else if (m.t === 'rpc') {
        calls.push({ method: m.method ?? '', params: m.params ?? {} });
        if (o.hold?.includes(m.method ?? '')) return;
        ws.send(JSON.stringify({ t: 'rpc.result', id: m.id, ok: true, result: o.results?.[m.method ?? ''] ?? { accepted: true } }));
      }
    });
    ws.on('error', () => undefined);
  });
  // A link's close reaches the hub a moment later (it records the node offline): the database stays open for it.
  const done = async (keep = false) => { hub.closeAll(); server.closeAllConnections(); await new Promise((r) => server.close(r)); await sleep(200); db.close(); if (!keep) fs.rmSync(dir, { recursive: true, force: true }); };
  return { dir, hub, db, server, dial, node, done };
}

test('a node that reaches a hub already handing over is sent on with 1012, so it redials the new hub at once', async () => {
  const w = await world();
  try {
    assert.equal(await w.dial(), 'open', 'in service: the link stays');
    w.hub.standby();
    assert.equal(w.hub.handingOver, true);
    assert.equal(await w.dial(), 1012);
    w.hub.activate();
    assert.equal(await w.dial(), 'open', 'back in service after a rollback');
  } finally { await w.done(); }
});

test('right after it takes the port, a hub treats every session as typed in, for the typing window', async () => {
  const w = await world();
  try {
    assert.equal(w.hub.humanIsActive('s1'), false);
    w.hub.activate();
    assert.equal(w.hub.humanIsActive('s1'), true, 'the owner may have been typing on the hub before');
    await sleep(250);
    assert.equal(w.hub.humanIsActive('s1'), false);
    w.hub.markHuman('s1');
    assert.equal(w.hub.humanIsActive('s1'), true);
  } finally { await w.done(); }
});

test('a rotation\'s resume prompt outlives the hub that rotated: the hub that replaced it sends it once the session is idle', async () => {
  const old = await world();
  const next = await world(old.dir);
  try {
    const n1 = await old.node('busy');
    old.hub.queueResume('s-n1', 'continue');
    const sending = old.hub.sendResume('s-n1');
    await sleep(600);
    old.hub.standby();
    assert.equal(await sending, null, 'replaced before the session was idle: left to the next hub');
    n1.close();
    next.hub.activate();
    const n2 = await next.node('busy');
    await sleep(700);
    assert.deepEqual(n2.calls, [], 'not while it is busy');
    n2.session('idle');
    for (let i = 0; i < 40 && n2.calls.length === 0; i++) await sleep(100);
    assert.deepEqual(n2.calls, [{ method: 'session.submit', params: { sessionId: 's-n1', text: 'continue' } }]);
    assert.equal(next.db.setting('rotation.pendingResumes'), '{}', 'sent once, then forgotten');
    n2.close();
  } finally { await old.done(true); await next.done(); }
});

test('a session a hub before this one is rotating is not rotated again; a rotation long over holds nothing up', async () => {
  const w = await world();
  try {
    const n1 = await w.node('busy');
    const tried = () => w.db.sessionEvents('s-n1').some((e) => e.kind === 'rotation.unavailable');
    w.hub.queueResume('s-n1', 'continue'); // the old hub's handoff, still under way on the node
    n1.session('limited');
    await sleep(400);
    assert.equal(tried(), false, 'not rotated twice');
    n1.session('idle');
    w.db.setSetting('rotation.pendingResumes', JSON.stringify({ 's-n1': { text: 'continue', until: Date.now() - 1 } }));
    n1.session('limited');
    for (let i = 0; i < 20 && !tried(); i++) await sleep(100);
    assert.equal(tried(), true, 'an entry past its time does not stop the next rotation (here: no spare account)');
    n1.close();
  } finally { await w.done(); }
});

test('a hub on standby serves a connection its keeper routes to it (a rollback under way), then closes it', async () => {
  const w = await world();
  const proc = Object.assign(new EventEmitter(), { send: () => true });
  attachKeeper(w.hub, w.server, proc);
  // The keeper's public port, as a plain listener that hands every connection to the hub over the "channel".
  // (Over a real channel the hub gets a fresh socket for the handle; here it is the accepted one itself.)
  const front = net.createServer((socket) => proc.emit('message', { t: 'conn' }, socket));
  await new Promise<void>((r) => front.listen(0, '127.0.0.1', r));
  const get = () => new Promise<string>((resolve) => {
    const req = http.get({ host: '127.0.0.1', port: (front.address() as AddressInfo).port, path: '/api/me', agent: false, timeout: 3000 }, (res) => { res.resume(); resolve(`${res.statusCode} ${res.headers.connection}`); });
    req.on('error', (e) => resolve(`error: ${e.message}`));
    req.on('timeout', () => req.destroy(new Error('timeout')));
  });
  try {
    proc.emit('message', { t: 'standby' });
    assert.equal(await get(), '401 close', 'served, and its connection closed after the response');
    proc.emit('message', { t: 'active' });
    assert.match(await get(), /^401 /);
  } finally { await new Promise((r) => front.close(r)); await w.done(); }
});

test('a node that went to sleep is linked but silent: the canary does not count it among the nodes to get back', async () => {
  const w = await world();
  try {
    const awake = await w.node('idle', { nodeId: 'awake' });
    const asleep = await w.node('idle', { nodeId: 'asleep', autoPong: false });
    assert.deepEqual(w.hub.linkedNodes().sort(), ['asleep', 'awake']);
    assert.deepEqual(await w.hub.respondingNodes(500), ['awake']);
    awake.close();
    asleep.close();
  } finally { await w.done(); }
});

test('a hub on standby starts no rotation: a session running out during the hand-over is the new hub\'s to rotate', async () => {
  const w = await world();
  try {
    const n1 = await w.node('busy');
    const tried = () => w.db.sessionEvents('s-n1').some((e) => e.kind === 'rotation.unavailable');
    n1.session('limited'); // on its way as the hub goes to standby: the link closes only after it is read
    w.hub.standby();
    await sleep(500);
    assert.equal(w.hub.sessions.get('s-n1')?.state, 'limited', 'the update reached the hub on standby');
    assert.equal(tried(), false, 'not rotated by the hub being replaced');
    assert.equal(w.db.setting('rotation.pendingResumes') ?? '{}', '{}', 'no prompt queued for a hub that already looked');
    n1.close();
  } finally { await w.done(); }
});

test('a rotation a hub before this one left behind is taken up once its time is up, if the session is still limited', async () => {
  const w = await world();
  try {
    const n1 = await w.node('busy');
    const tried = () => w.db.sessionEvents('s-n1').some((e) => e.kind === 'rotation.unavailable');
    // The old hub's handoff failed after it went to standby: its entry stays, and the session is still limited here.
    w.db.setSetting('rotation.pendingResumes', JSON.stringify({ 's-n1': { text: 'continue', until: Date.now() + 300 } }));
    n1.session('limited');
    await sleep(200);
    assert.equal(tried(), false, 'not while that rotation may still finish');
    for (let i = 0; i < 40 && !tried(); i++) await sleep(100);
    assert.equal(tried(), true, 'rotated once its time was up (here: no spare account)');
    n1.close();
  } finally { await w.done(); }
});

test('rolled back to, a hub resumes its rollout once the nodes it still had to move are back, and moves them', async () => {
  const R = 'f'.repeat(40);
  const w = await world(undefined, R);
  w.hub.releases.keeper = { release: async () => ({ release: R, current: true }) };
  const asNode = { hello: { release: 'a'.repeat(40), keeper: true }, results: { 'node.update': { started: true } } };
  try {
    const n1 = await w.node('idle', asNode);
    assert.equal(n1.welcome.release, R, 'the welcome says what the hub runs');
    w.hub.releases.committed(R, null);
    await sleep(300);
    assert.equal(w.hub.releases.info().rollout?.nodes[0]?.state, 'updating');
    w.hub.standby(); // the owner released again: a new hub took the port, and this one hands its nodes over
    await sleep(300);
    n1.close();
    await sleep(200);
    w.hub.activate(); // the new hub failed its canary: rolled back to this one
    await sleep(300); // the node redials a moment later
    const again = await w.node('idle', asNode);
    for (let i = 0; i < 30 && w.hub.releases.info().rollout?.state !== 'running'; i++) await sleep(100);
    const r = w.hub.releases.info().rollout;
    assert.deepEqual(r?.nodes.map((n) => `${n.name}:${n.state}`), ['n1:updating'], `not skipped as offline: ${JSON.stringify(r)}`);
    for (let i = 0; i < 20 && !again.calls.some((c) => c.method === 'node.update'); i++) await sleep(100);
    assert.equal(again.calls.filter((c) => c.method === 'node.update').length, 1, 'asked again');
    w.hub.standby(); // ends the rollout's wait for the node's outcome
    again.close();
  } finally { await w.done(); }
});

test('rolled back to, a hub rotates a session that ran out while it was on standby', async () => {
  const w = await world();
  try {
    const tried = () => w.db.sessionEvents('s-n1').some((e) => e.kind === 'rotation.unavailable');
    const n1 = await w.node('busy');
    n1.session('limited'); // runs out as the hub goes to standby: the new hub would rotate it
    w.hub.standby();
    await sleep(500);
    assert.equal(tried(), false, 'not by the hub on standby');
    n1.close();
    await sleep(200);
    w.hub.activate(); // the new hub died before it could: this one has the port again, and the node redials
    const again = await w.node('limited');
    for (let i = 0; i < 30 && !tried(); i++) await sleep(100);
    assert.equal(tried(), true, 'rotated once its node was back (here: no spare account)');
    again.close();
  } finally { await w.done(); }
});

test('rolled back to before the hand-over closed a node\'s link, a hub rotates a session that ran out on that link', async () => {
  const w = await world();
  try {
    const n1 = await w.node('busy', { accounts: [{ id: 'a2', status: 'depleted' }, { id: 'a3', status: 'ready' }], hold: ['workdirs.list'] });
    void w.hub.rpc('n1', 'workdirs.list', { query: '' }, 60_000).catch(() => undefined); // in flight: the link stays open
    await sleep(100);
    w.hub.standby();
    n1.session('limited'); // runs out during the hand-over: missed here
    await sleep(500);
    assert.equal(n1.calls.some((c) => c.method === 'session.handoff'), false, 'not by the hub on standby');
    w.hub.activate(); // the new hub died within the 5 s: rolled back here, and the link never closed
    for (let i = 0; i < 30 && !n1.calls.some((c) => c.method === 'session.handoff'); i++) await sleep(100);
    assert.ok(n1.calls.some((c) => c.method === 'session.handoff'), 'rotated: no inventory will come on a link that stayed open');
    n1.session('idle'); // on its new account: the hub sends the resume prompt and the rotation is complete
    const complete = () => w.db.sessionEvents('s-n1').some((e) => e.kind === 'rotation.complete');
    for (let i = 0; i < 30 && !complete(); i++) await sleep(100);
    assert.ok(complete(), 'and carried on');
    n1.close();
  } finally { await w.done(); }
});

test('a rotation whose handoff the hand-over cut short is not reported failed by the hub on standby', async () => {
  const w = await world();
  try {
    const n1 = await w.node('busy', { accounts: [{ id: 'a2', status: 'depleted' }, { id: 'a3', status: 'ready' }], hold: ['session.handoff'] });
    n1.session('limited');
    for (let i = 0; i < 30 && !n1.calls.some((c) => c.method === 'session.handoff'); i++) await sleep(100);
    assert.ok(n1.calls.some((c) => c.method === 'session.handoff'), 'the handoff is under way on the node');
    w.hub.standby(); // the link closes after the call's 5 s: the node may still finish it
    await sleep(5600);
    const kinds = w.db.sessionEvents('s-n1').map((e) => e.kind);
    assert.equal(kinds.includes('rotation.failed'), false, `the node may finish it: ${kinds.join(', ')}`);
    assert.notEqual(w.db.setting('rotation.pendingResumes') ?? '{}', '{}', 'its resume prompt is left to the hub that has the port');
    n1.close();
  } finally { await w.done(); }
});

test('a node link opened before the hand-over that says hello after it is sent on (1012), not welcomed', async () => {
  const w = await world();
  try {
    const port = (w.server.address() as AddressInfo).port;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/node`, { headers: { authorization: 'Bearer node-token' } });
    await new Promise((r) => ws.once('open', r));
    w.hub.standby();
    const got: string[] = [];
    ws.on('message', (raw) => got.push(String(raw)));
    const code = new Promise<number>((r) => ws.once('close', r));
    ws.send(JSON.stringify({ t: 'hello', protocol: PROTOCOL_VERSION, nodeId: 'late', name: 'late', hostname: 'h', os: 'test', version: '0', claudeVersion: null, roots: [] }));
    assert.equal(await code, 1012);
    assert.deepEqual(got, [], 'no welcome');
    assert.equal(w.hub.nodes.get('late')?.online ?? false, false);
  } finally { await w.done(); }
});

test('keystrokes in a terminal hold a supervisor release back; a prompt sent whole (the chat with Lysica) does not', async () => {
  const R = 'f'.repeat(40);
  const w = await world(undefined, R);
  w.hub.releases.keeper = { release: async () => ({ release: R, current: false }) };
  try {
    const n1 = await w.node('idle');
    const base = `127.0.0.1:${(w.server.address() as AddressInfo).port}`;
    const { password } = loadSecrets(w.dir, { FLEET_NODE_TOKEN: 'node-token' }).secrets;
    const login = await fetch(`http://${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
    w.hub.releases.allowSupervisor(true);
    const sent = await fetch(`http://${base}/api/sessions/s-n1/prompt`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'release main, please' }) });
    assert.equal(sent.status, 200);
    assert.equal((await w.hub.releases.request('main', 'supervisor')).release, R, 'asked by a prompt: she may release');
    const ws = new WebSocket(`ws://${base}/ws`, { headers: { cookie } });
    await new Promise((r) => ws.once('open', r));
    ws.send(JSON.stringify({ t: 'input', sessionId: 's-n1', data: 'x' }));
    for (let i = 0; i < 20 && !n1.calls.some((c) => c.method === 'session.input'); i++) await sleep(50);
    await assert.rejects(w.hub.releases.request('main', 'supervisor'), (e: Error & { status?: number }) => e.status === 409 && /owner is typing/.test(e.message));
    ws.close();
    n1.close();
  } finally { await w.done(); }
});

test('rolled back to, a hub reads a missed rotation from the node\'s inventory: one the other hub did is not done again', async () => {
  const w = await world();
  try {
    const accounts = [{ id: 'a2', status: 'depleted' }, { id: 'a3', status: 'ready' }];
    const n1 = await w.node('busy', { accounts });
    n1.session('limited'); // runs out as the hub goes to standby: missed here, rotated by the new hub
    w.hub.standby();
    await sleep(300);
    n1.close();
    await sleep(200);
    w.hub.activate(); // the new hub failed its watch after rotating it: rolled back here
    // Its hello comes first; its inventory, saying the session is idle on its new account, 250 ms later.
    const again = await w.node('idle', { accounts, inventoryDelayMs: 250 });
    await sleep(1500);
    assert.deepEqual(again.calls.map((c) => c.method).filter((m) => m === 'session.handoff' || m === 'session.submit'), [], 'not handed off a second time');
    again.close();
  } finally { await w.done(); }
});

test('a hub stopping ends its long polls at once (timedOut), and a wait asked while it stops does not start unless it holds already', async () => {
  const w = await world();
  try {
    w.hub.sessions.set('s1', { id: 's1', nodeId: 'n1', state: 'busy' } as SessionInfo);
    const waiting = w.hub.waitSession('s1', (s) => s.state === 'idle', 60_000);
    await sleep(50);
    w.hub.closeAll();
    assert.equal(await soon(waiting), false, 'answered timedOut at once, so the caller asks again (the next hub)');
    assert.equal(await soon(w.hub.waitSession('s1', (s) => s.state === 'idle', 60_000), 100), false, 'asked while it stops: at once');
    assert.equal(await soon(w.hub.waitSession('s1', (s) => s.state === 'busy', 60_000), 100), true, 'a condition that holds already is answered as it is');
  } finally { w.hub.sessions.delete('s1'); await w.done(); }
});

test('a standby ends the waits already open; a wait asked on standby waits as usual, until the stop', async () => {
  const w = await world();
  try {
    w.hub.sessions.set('s1', { id: 's1', nodeId: 'n1', state: 'busy' } as SessionInfo);
    const idle = (s: SessionInfo) => s.state === 'idle';
    const open = w.hub.waitSession('s1', idle, 60_000);
    await sleep(50);
    w.hub.standby();
    assert.equal(await soon(open), false, 'ended by the standby: the caller asks the new hub');
    assert.equal(await soon(w.hub.waitSession('s1', (s) => s.state === 'busy', 60_000)), true, 'a condition that holds is answered on standby too');
    let settled: boolean | null = null;
    const onStandby = w.hub.waitSession('s1', idle, 60_000).then((v) => { settled = v; return v; });
    await sleep(100);
    assert.equal(settled, null, 'asked on standby, it waits: a rollback may make this hub the active one again');
    w.hub.closeAll();
    assert.equal(await soon(onStandby), false, 'the stop ends it');
  } finally { w.hub.sessions.delete('s1'); await w.done(); }
});

test('a caller that hangs up ends its wait, whether before it is asked or while it waits', async () => {
  const w = await world();
  try {
    w.hub.sessions.set('s1', { id: 's1', nodeId: 'n1', state: 'busy' } as SessionInfo);
    const idle = (s: SessionInfo) => s.state === 'idle';
    const gone = new AbortController();
    gone.abort();
    assert.equal(await soon(w.hub.waitSession('s1', idle, 60_000, gone.signal)), false, 'already gone');
    const leaving = new AbortController();
    const waiting = w.hub.waitSession('s1', idle, 60_000, leaving.signal);
    await sleep(50);
    leaving.abort();
    assert.equal(await soon(waiting), false, 'at once, not at its timeout');
    assert.equal(w.hub.bus.listenerCount('session:s1'), 0, 'nothing left listening');
  } finally { w.hub.sessions.delete('s1'); await w.done(); }
});

test('a caller hanging up on POST /api/sessions/:id/wait ends the wait on the hub', async () => {
  const w = await world();
  try {
    await w.node('busy');
    const base = `127.0.0.1:${(w.server.address() as AddressInfo).port}`;
    const { password } = loadSecrets(w.dir, { FLEET_NODE_TOKEN: 'node-token' }).secrets;
    const login = await fetch(`http://${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
    for (let i = 0; i < 40 && !w.hub.sessions.has('s-n1'); i++) await sleep(25);
    assert.ok(w.hub.sessions.has('s-n1'), 'the node listed its session');
    const caller = new AbortController();
    const asked = fetch(`http://${base}/api/sessions/s-n1/wait`, { method: 'POST', signal: caller.signal, headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ until: 'idle', timeoutMs: 60_000 }) }).catch(() => 'hung up');
    for (let i = 0; i < 40 && w.hub.bus.listenerCount('session:s-n1') === 0; i++) await sleep(25);
    assert.equal(w.hub.bus.listenerCount('session:s-n1'), 1, 'the wait is open');
    caller.abort();
    assert.equal(await asked, 'hung up');
    for (let i = 0; i < 40 && w.hub.bus.listenerCount('session:s-n1') > 0; i++) await sleep(25);
    assert.equal(w.hub.bus.listenerCount('session:s-n1'), 0, 'not held for its timeout');
  } finally { await w.done(); }
});

test('a session its node no longer lists ends the waits on it at once', async () => {
  const w = await world();
  try {
    const n1 = await w.node('busy');
    for (let i = 0; i < 40 && !w.hub.sessions.has('s-n1'); i++) await sleep(25);
    assert.ok(w.hub.sessions.has('s-n1'), 'the node listed its session');
    const waiting = w.hub.waitSession('s-n1', (s) => s.state === 'idle', 60_000);
    await sleep(50);
    assert.equal(w.hub.bus.listenerCount('session:s-n1'), 1, 'the wait is open');
    n1.forget();
    assert.equal(await soon(waiting, 5000), false, 'removed: answered at once (the inventory crosses a socket), not at the timeout');
    assert.equal(w.hub.sessions.has('s-n1'), false);
  } finally { await w.done(); }
});

/** The owner's cookie for `w`'s hub, and its address. */
async function owner(w: Awaited<ReturnType<typeof world>>): Promise<{ base: string; cookie: string }> {
  const base = `127.0.0.1:${(w.server.address() as AddressInfo).port}`;
  const { password } = loadSecrets(w.dir, { FLEET_NODE_TOKEN: 'node-token' }).secrets;
  const login = await fetch(`http://${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
  return { base, cookie: (login.headers.get('set-cookie') ?? '').split(';')[0] };
}

test('what POST /wait answers when it ends early: the session as it is now on a standby or a stop, as it was when it began if removed', async () => {
  for (const end of ['standby', 'stop', 'removed'] as const) {
    const w = await world();
    try {
      const n1 = await w.node('busy');
      const { base, cookie } = await owner(w);
      for (let i = 0; i < 40 && !w.hub.sessions.has('s-n1'); i++) await sleep(25);
      assert.ok(w.hub.sessions.has('s-n1'), 'the node listed its session');
      const asked = fetch(`http://${base}/api/sessions/s-n1/wait`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ until: 'exited', timeoutMs: 60_000 }) })
        .then(async (r) => (await r.json()) as { timedOut: boolean; session?: SessionInfo });
      for (let i = 0; i < 40 && w.hub.bus.listenerCount('session:s-n1') === 0; i++) await sleep(25);
      assert.equal(w.hub.bus.listenerCount('session:s-n1'), 1, `${end}: the wait is open`);
      n1.session('idle'); // a change that does not end the wait
      for (let i = 0; i < 40 && w.hub.sessions.get('s-n1')?.state !== 'idle'; i++) await sleep(25);
      if (end === 'standby') w.hub.standby();
      else if (end === 'stop') w.hub.closeAll();
      else n1.forget();
      const got = await soon(asked, 5000);
      assert.notEqual(got, 'still waiting', `${end}: answered at once`);
      const r = got as { timedOut: boolean; session?: SessionInfo };
      assert.equal(r.timedOut, true, end);
      assert.equal(r.session?.state, end === 'removed' ? 'busy' : 'idle', `${end}: the session ${end === 'removed' ? 'as it was when the wait began' : 'as it is now'}`);
    } finally { await w.done(); }
  }
});


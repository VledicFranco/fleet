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

async function world(shared?: string) {
  const dir = shared ?? fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-handover-'));
  const db = new Db(dir);
  const hub = new Hub(db, { publicUrl: 'http://hub', allowedPermissionModes: [], rotateResumePrompt: 'continue', humanActiveMs: 200, heartbeatMs: 60_000 });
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
  /** A stand-in node with one session in `state`; it answers every RPC and remembers the calls. */
  const node = (state: SessionInfo['state'], o: { nodeId?: string; autoPong?: boolean } = {}) => new Promise<{ calls: Array<{ method: string; params: Record<string, unknown> }>; session(st: SessionInfo['state']): void; close(): void }>((resolve) => {
    const nodeId = o.nodeId ?? 'n1';
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/node`, { headers: { authorization: 'Bearer node-token' }, autoPong: o.autoPong ?? true });
    const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
    const t = new Date().toISOString();
    const info = (st: SessionInfo['state']): SessionInfo => ({ id: `s-${nodeId}`, nodeId, accountId: 'a2', name: 'w', cwd: '/w', role: 'worker', state: st, createdAt: t, updatedAt: t, cols: 80, rows: 24, autoRotate: true, grant: 'observe' });
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', protocol: PROTOCOL_VERSION, nodeId, name: nodeId, hostname: 'h', os: 'test', version: '0', claudeVersion: null, roots: [] })));
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw)) as { t: string; id?: number; method?: string; params?: Record<string, unknown> };
      if (m.t === 'welcome') {
        ws.send(JSON.stringify({ t: 'inventory', accounts: [], sessions: [info(state)] }));
        resolve({ calls, session: (st) => ws.send(JSON.stringify({ t: 'session', session: info(st) })), close: () => ws.close() });
      } else if (m.t === 'rpc') {
        calls.push({ method: m.method ?? '', params: m.params ?? {} });
        ws.send(JSON.stringify({ t: 'rpc.result', id: m.id, ok: true, result: { accepted: true } }));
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


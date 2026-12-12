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
  const node = (state: SessionInfo['state']) => new Promise<{ calls: Array<{ method: string; params: Record<string, unknown> }>; session(st: SessionInfo['state']): void; close(): void }>((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/node`, { headers: { authorization: 'Bearer node-token' } });
    const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
    const t = new Date().toISOString();
    const info = (st: SessionInfo['state']): SessionInfo => ({ id: 's1', nodeId: 'n1', accountId: 'a2', name: 'w', cwd: '/w', role: 'worker', state: st, createdAt: t, updatedAt: t, cols: 80, rows: 24, autoRotate: true, grant: 'observe' });
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', protocol: PROTOCOL_VERSION, nodeId: 'n1', name: 'alpha', hostname: 'h', os: 'test', version: '0', claudeVersion: null, roots: [] })));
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
    old.hub.queueResume('s1', 'continue');
    const sending = old.hub.sendResume('s1');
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
    assert.deepEqual(n2.calls, [{ method: 'session.submit', params: { sessionId: 's1', text: 'continue' } }]);
    assert.equal(next.db.setting('rotation.pendingResumes'), '{}', 'sent once, then forgotten');
    n2.close();
  } finally { await old.done(true); await next.done(); }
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

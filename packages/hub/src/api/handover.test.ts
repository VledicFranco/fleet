// A real hub and server handing over to a new release (ADR-006): what reaches it late is sent on (1012), and right
// after it takes the port it treats every session as typed in, since it cannot know whether the owner was typing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { Auth, loadSecrets } from '../auth/index.ts';
import { Hub } from '../fleet/index.ts';
import { Db } from '../store/index.ts';
import { createServer } from './server.ts';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function world() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-handover-'));
  const db = new Db(dir);
  const hub = new Hub(db, { publicUrl: 'http://hub', allowedPermissionModes: [], rotateResumePrompt: 'continue', humanActiveMs: 200, heartbeatMs: 60_000 });
  const server = createServer(hub, new Auth(loadSecrets(dir, { FLEET_NODE_TOKEN: 'node-token' }).secrets), dir);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  /** Dials /ws/node as a node; resolves with the close code, or 'open' if the hub kept the link for 300 ms. */
  const dial = () => new Promise<number | 'open'>((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws/node`, { headers: { authorization: 'Bearer node-token' } });
    const t = setTimeout(() => { ws.close(); resolve('open'); }, 300);
    ws.on('close', (code) => { clearTimeout(t); resolve(code); });
    ws.on('error', () => undefined);
  });
  const done = async () => { hub.closeAll(); server.closeAllConnections(); await new Promise((r) => server.close(r)); db.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return { hub, dial, done };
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

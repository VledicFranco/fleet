// What a node says as it links, against a stand-in hub: its hello alone, until the hub took it in. A hub whose database takes no write
// closes the link on the hello, again and again, and what waited for it here must not be spent on that.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { NodeToHub } from '@fleet/protocol';
import { saveState } from '../store/index.ts';
import { Daemon } from './daemon.ts';

test('a hub that does not take a computer in gets its hello and nothing else, and the events that waited stay for the one that does: it has the inventory first, then each of them once, and then what the owner uses the computer for', async (t) => {
  t.mock.method(console, 'error', () => {});
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-welcome-')));
  const outbox = path.join(dir, 'outbox.json');
  const event = (kind: string) => ({ t: 'event', event: { at: '2026-01-01T00:00:00Z', kind, data: {} } });
  saveState(path.join(dir, 'state.json'), { nodeId: 'node_t', accounts: [], sessions: [] });
  fs.writeFileSync(outbox, JSON.stringify([event('hook.One'), event('hook.Two')]));

  const hub = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(hub, 'listening');
  const links: Array<{ ws: WebSocket; said: string[] }> = [];
  hub.on('connection', (ws) => {
    const said: string[] = [];
    links.push({ ws, said });
    ws.on('message', (raw) => { const m = JSON.parse(String(raw)) as NodeToHub; said.push(m.t === 'event' ? m.event.kind : m.t); });
  });
  const until = async (what: string, ok: () => boolean) => { for (const end = Date.now() + 60_000; !ok(); await new Promise((r) => setTimeout(r, 10))) if (Date.now() > end) throw new Error(`timed out waiting for ${what}: ${JSON.stringify(links.map((l) => l.said))}`); };
  /** All that is on its way from the node is here once it answers a ping. */
  const heard = async (k: number) => { links[k].ws.ping(); await once(links[k].ws, 'pong'); return links[k].said; };
  const d = new Daemon({ name: 't', dataDir: dir, hubUrl: `ws://127.0.0.1:${(hub.address() as AddressInfo).port}`, nodeToken: 'x', roots: [dir], claudeBin: path.join(dir, 'none'), maxSessions: 1, version: '0' });
  try {
    await d.start();
    await until('its hello', () => links[0]?.said.length > 0);
    assert.deepEqual(await heard(0), ['hello']);
    links[0].ws.close(1012, 'not taken in'); // as with 4500, but dialled again at once
    await until('its next hello', () => links[1]?.said.length > 0);
    assert.deepEqual(await heard(1), ['hello']);
    assert.equal(fs.existsSync(outbox), true, 'still on disk');
    links[1].ws.send(JSON.stringify({ t: 'welcome', from: 'a hub whose welcome this node cannot read' }));
    await until('what waited', () => links[1].said.length > 4);
    assert.deepEqual(await heard(1), ['hello', 'inventory', 'hook.One', 'hook.Two', 'presence']);
    links[1].ws.send(JSON.stringify({ t: 'welcome', hubVersion: '0', release: null }));
    assert.deepEqual(await heard(1), ['hello', 'inventory', 'hook.One', 'hook.Two', 'presence'], 'once');
    assert.equal(fs.existsSync(outbox), false);
  } finally {
    await d.shutdown();
    for (const c of hub.clients) c.terminate();
    await new Promise((r) => hub.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

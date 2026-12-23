// The hub link itself, against a stand-in hub: what it says of a message it cannot read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import { HubLink } from './hub-link.ts';

test('what the hub says that this node cannot read is logged once, by its kind and field, and the link goes on', async (t) => {
  const lines: string[] = [];
  t.mock.method(console, 'error', (...a: unknown[]) => { lines.push(a.join(' ')); });
  const hub = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(hub, 'listening');
  hub.on('connection', (ws) => {
    for (const m of [{ t: 'rpc', id: 'secret', method: 'x' }, { t: 'rpc', id: 'secret', method: 'x' }, { t: 'nap', until: 'secret' }, { t: 'term.sub', sessionId: 's' }]) ws.send(JSON.stringify(m));
  });
  const heard: unknown[] = [];
  const link = new HubLink(`ws://127.0.0.1:${(hub.address() as AddressInfo).port}`, 'token', { onOpen: () => undefined, onWelcome: () => heard.push('welcomed'), onMessage: (m) => heard.push(m), onClose: () => undefined });
  try {
    link.connect();
    for (const end = Date.now() + 10_000; heard.length < 2 && Date.now() < end; await new Promise((r) => setTimeout(r, 10)));
    assert.deepEqual(heard, ['welcomed', { t: 'term.sub', sessionId: 's' }], 'its first word tells that it took this node in, read or not');
    assert.deepEqual(lines, [
      '[fleet-node] the hub sent what this version cannot read, so it is left out: rpc (id)',
      '[fleet-node] the hub sent what this version cannot read, so it is left out: nap (a kind it does not know)',
    ]);
  } finally {
    link.close();
    for (const c of hub.clients) c.terminate();
    await new Promise((r) => hub.close(r));
  }
});

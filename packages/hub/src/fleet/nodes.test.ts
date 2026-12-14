// NodeLinks: a link replaced by a newer one for the same node says nothing more (a late, out-of-date inventory on it
// must not reach the hub).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { WebSocket } from 'ws';
import { NodeLinks } from './nodes.ts';

class FakeWs extends EventEmitter {
  closed: number | null = null;
  send(): void {}
  ping(): void {}
  terminate(): void { this.close(1006); }
  close(code: number): void { this.closed = code; this.emit('close'); }
  say(m: unknown): void { this.emit('message', Buffer.from(JSON.stringify(m)), false); }
}

const hello = { t: 'hello', protocol: 1, nodeId: 'n1', name: 'n1', hostname: 'h', os: 'linux', version: '0', claudeVersion: null, roots: [] };

test('a replaced node link is ignored: only the current link reports', () => {
  const said: string[] = [];
  const links = new NodeLinks({ hello: () => said.push('hello'), message: (_n, m) => said.push(m.t), frame: () => {}, closed: () => said.push('closed') }, 60_000, (n) => n);
  const a = new FakeWs();
  const b = new FakeWs();
  links.accept(a as unknown as WebSocket);
  try {
    a.say(hello);
    links.accept(b as unknown as WebSocket);
    // a's close is not delivered at once by a real socket: keep it open to model a buffered late message.
    a.close = (code: number) => { a.closed = code; };
    b.say(hello);
    assert.equal(a.closed, 4409);
    a.say({ t: 'inventory', accounts: [], sessions: [] });
    assert.deepEqual(said, ['hello', 'hello'], 'the old link\'s late inventory is dropped');
    b.say({ t: 'inventory', accounts: [], sessions: [] });
    assert.deepEqual(said, ['hello', 'hello', 'inventory']);
  } finally {
    for (const w of [a, b]) w.emit('close');
  }
});

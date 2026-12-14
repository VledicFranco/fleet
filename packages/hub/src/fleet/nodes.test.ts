// NodeLinks: a link replaced by a newer one for the same node reports nothing more (a late, out-of-date inventory or
// screen on it must not reach the hub), yet answers on it still settle its calls, and those left fail when it closes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { WebSocket } from 'ws';
import { NodeLinks } from './nodes.ts';

class FakeWs extends EventEmitter {
  closed: number | null = null;
  readyState = 1;
  sent: { id?: number }[] = [];
  send(m: string): void { this.sent.push(JSON.parse(m) as { id?: number }); }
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

test('a replaced link\'s frames are dropped, its answers still settle its calls, and its waiting calls fail when it closes', async () => {
  const frames: number[] = [];
  const links = new NodeLinks({ hello: () => {}, message: () => {}, frame: () => frames.push(1), closed: () => {} }, 60_000, (n) => n);
  const a = new FakeWs();
  const b = new FakeWs();
  links.accept(a as unknown as WebSocket);
  try {
    a.say(hello);
    const answered = links.rpc('n1', 'session.kill', { sessionId: 's' }, 60_000);
    const unanswered = links.rpc('n1', 'session.kill', { sessionId: 't' }, 60_000);
    const [first, second] = a.sent.filter((m) => typeof m.id === 'number');
    links.accept(b as unknown as WebSocket);
    a.close = (code: number) => { a.closed = code; };
    b.say(hello);
    a.emit('message', Buffer.from([1, 2]), true);
    assert.deepEqual(frames, [], 'no screen from the replaced link');
    a.say({ t: 'rpc.result', id: first.id, ok: true, result: { ok: true } });
    assert.deepEqual(await answered, { ok: true }, 'the answer on its way settles the call');
    a.emit('close');
    await assert.rejects(unanswered, (e: Error & { status?: number }) => e.status === 503, 'fails at once, no timeout');
    assert.equal(typeof second.id, 'number');
  } finally {
    for (const w of [a, b]) w.emit('close');
  }
});

// The loopback receiver of Claude Code's hooks: a whole hook reaches its session, one cut off on its way is reported lost, a wrong secret reaches nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { startHookReceiver, type HookTarget } from './receiver.ts';

function target() {
  const got: string[] = [];
  const t: HookTarget = { secret: 's3cret', handleHook: (p) => got.push(`hook ${String(p.hook_event_name)}`), hookLost: () => got.push('lost'), handleStatusline: () => got.push('statusline') };
  return { t, got };
}

/** Sends a request by hand, and closes the socket after `cut` bytes of its body when given. */
function send(port: number, path: string, secret: string, body: string, cut?: number): Promise<void> {
  return new Promise((done) => {
    const c = net.connect(port, '127.0.0.1', () => {
      c.write(`POST ${path} HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${secret}\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n`);
      if (cut === undefined) c.write(body); else { c.write(body.slice(0, cut)); setTimeout(() => c.destroy(), 30); }
    });
    c.on('data', () => c.end());
    c.on('close', () => done());
    c.on('error', () => done());
  });
}
const until = async (f: () => boolean) => { for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 10)); };

test('a permission asked for, or a hook not yet named, that is cut off on its way is reported lost; a whole one, another hook, a statusline and one with a wrong secret are not', async () => {
  const { t, got } = target(), r = await startHookReceiver((id) => (id === 'abc' ? t : undefined));
  try {
    const body = JSON.stringify({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'npm test' } });
    await send(r.port, '/hook/abc', 's3cret', body);
    await until(() => got.length === 1);
    await send(r.port, '/hook/abc', 's3cret', body, 20);
    await until(() => got.length === 2);
    // Cut off after it said that it is a permission asked for, as a large Write would be.
    await send(r.port, '/hook/abc', 's3cret', body, '{"hook_event_name":"PermissionRequest","tool_name"'.length);
    await until(() => got.length === 3);
    await send(r.port, '/statusline/abc', 's3cret', '{"model":', 5);
    // Cut off after it said it is another hook than a permission asked for: it tells of no dialog.
    await send(r.port, '/hook/abc', 's3cret', JSON.stringify({ hook_event_name: 'Stop', last_assistant_message: 'done' }), 30);
    await send(r.port, '/hook/abc', 'wrong', body, 20);
    await new Promise((res) => setTimeout(res, 100));
    assert.deepEqual(got, ['hook PermissionRequest', 'lost', 'lost']);
  } finally { r.close(); }
});

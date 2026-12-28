// The loopback receiver of Claude Code's hooks: a whole hook reaches its session before its reply leaves, a permission cut off on its way or that the
// session could not take in is reported lost, a wrong secret reaches nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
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

test('a permission that the session could not take in, malformed or failing there, is reported lost; another hook or a statusline that fails is not', async () => {
  const got: string[] = [];
  const t: HookTarget = {
    secret: 's3cret', hookLost: () => got.push('lost'),
    handleHook: (p) => { got.push(`hook ${String(p.hook_event_name)}`); if (p.tool_name === 'Fails') throw new Error('it failed'); },
    handleStatusline: () => { got.push('statusline'); throw new Error('it failed'); },
  };
  const r = await startHookReceiver((id) => (id === 'abc' ? t : undefined));
  try {
    for (const body of [
      JSON.stringify({ hook_event_name: 'PermissionRequest', tool_name: 'Fails', tool_input: {} }),
      '{"hook_event_name":"PermissionRequest","tool_name":"Bash",}',
      '["PermissionRequest"]',
      JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Fails', tool_input: {} }),
      '{"hook_event_name":"Stop",}',
    ]) await send(r.port, '/hook/abc', 's3cret', body);
    await send(r.port, '/statusline/abc', 's3cret', '{"model":{}}');
    await new Promise((res) => setTimeout(res, 100));
    // (Failing in the session, malformed, and a body that does not even say what it is.)
    assert.deepEqual(got, ['hook PermissionRequest', 'lost', 'lost', 'lost', 'hook PostToolUse', 'statusline']);
  } finally { r.close(); }
});

test('the session hears of a hook before its reply leaves: Claude Code, in another process, has the reply only once the session took it in', async () => {
  let handled = 0;
  const t: HookTarget = {
    secret: 's3cret', hookLost: () => {}, handleStatusline: () => {},
    handleHook: () => { const end = Date.now() + 300; while (Date.now() < end) { /* the session is busy */ } handled = Date.now(); },
  };
  const r = await startHookReceiver((id) => (id === 'abc' ? t : undefined));
  try {
    const client = `const r = require('node:http').request({ port: ${r.port}, host: '127.0.0.1', path: '/hook/abc', method: 'POST', headers: { authorization: 'Bearer s3cret' } }, (res) => { res.resume(); res.on('end', () => process.stdout.write(String(Date.now()))); }); r.end('{"hook_event_name":"PermissionRequest"}');`;
    const replied = await new Promise<number>((done, fail) => {
      const c = spawn(process.execPath, ['-e', client]);
      let out = '';
      c.stdout.on('data', (d) => (out += String(d)));
      c.on('error', fail);
      c.on('exit', () => done(Number(out)));
    });
    assert.ok(handled > 0 && replied >= handled, `replied ${replied - handled} ms after the session took it in`);
  } finally { r.close(); }
});

test('W-2 AC-3: the hook asked before a browser tool is answered only once the browser is free, with what the node says then; it tells the session nothing, and a wrong secret reaches nothing', async () => {
  const { t, got } = target();
  const asked: string[] = [];
  let free!: (answer: object | null) => void;
  const r = await startHookReceiver((id) => (id === 'abc' ? t : undefined), undefined, (id) => { asked.push(id); return new Promise((done) => { free = done; }); });
  const post = (secret: string) => fetch(`http://127.0.0.1:${r.port}/hold/abc`, { method: 'POST', headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' }, body: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'mcp__playwright__browser_click' }) });
  try {
    assert.equal((await post('wrong')).status, 404);
    assert.deepEqual(asked, []);
    let answer: unknown;
    const waiting = post('s3cret').then(async (res) => { answer = await res.json(); });
    await until(() => asked.length === 1);
    await new Promise((res) => setTimeout(res, 50)); // what must not happen: an answer before the browser is free
    assert.equal(answer, undefined, 'the tool waits');
    free(null);
    await waiting;
    assert.deepEqual(answer, {}, 'free: the tool goes on');
    const refused = post('s3cret').then((res) => res.json());
    await until(() => asked.length === 2);
    free({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'held' } });
    assert.deepEqual(await refused, { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'held' } });
    assert.deepEqual(got, [], 'the session heard of no hook: its own PreToolUse hook tells it of the call');
  } finally { r.close(); }
});

test('a paragraph that Claude Code waits to draw is answered before its session does anything with it, with nothing that would change it; another hook is taken in first', async () => {
  const order: string[] = [];
  const t: HookTarget = { secret: 's3cret', hookLost: () => order.push('lost'), handleStatusline: () => undefined, handleHook: (p) => { order.push(`${String(p.hook_event_name)} ${answered() ? 'answered' : 'waits'}`); throw new Error('it failed'); } };
  // What of its answer was handed over when the session heard of it.
  let answered = () => false;
  const real = http.ServerResponse.prototype.end;
  let ended = 0;
  http.ServerResponse.prototype.end = function (this: http.ServerResponse, ...a: unknown[]) { ended++; return (real as (...x: unknown[]) => http.ServerResponse).apply(this, a); } as typeof real;
  const r = await startHookReceiver(() => t);
  try {
    for (const name of ['MessageDisplay', 'PreToolUse']) {
      ended = 0;
      answered = () => ended > 0;
      const said = await fetch(`http://127.0.0.1:${r.port}/hook/abc`, { method: 'POST', headers: { authorization: 'Bearer s3cret' }, body: JSON.stringify({ hook_event_name: name, message_id: 'm', index: 0, final: true, delta: 'One.' }) });
      assert.deepEqual([said.status, await said.text(), ended], [200, '{}', 1]);
    }
    assert.deepEqual(order, ['MessageDisplay answered', 'PreToolUse waits']);
  } finally { http.ServerResponse.prototype.end = real; r.close(); }
});

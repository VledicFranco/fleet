// What Lysica is told as her conversation starts, on her computer (A-17): who the hub is asked for, and that no hub, old,
// away or slow, keeps her from starting. Then the whole way a hook takes: Claude Code's command, the receiver, the desk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { hookRelayScript } from '@fleet/claude';
import type { DigestAsk, HubToNode } from '@fleet/protocol';
import { startHookReceiver } from '../hooks/index.ts';
import { DigestDesk, DIGEST_WAIT_MS } from './digest.ts';

const start = (over: Record<string, unknown> = {}) => ({ hook_event_name: 'SessionStart', source: 'clear', ...over });
const welcome = (digest?: boolean) => ({ t: 'welcome', heartbeatMs: 1000, ...(digest === undefined ? {} : { digest }) }) as unknown as HubToNode;
/** Longer than any test here takes, and short enough that a question nobody should have asked fails its test soon. */
const LONG = 30_000;

function desk(waitMs = LONG) {
  const asked: DigestAsk[] = [];
  const d = new DigestDesk({ role: (id) => (id === 'l1' ? 'supervisor' : id === 'w1' ? 'worker' : undefined), send: (a) => { asked.push(a); } }, waitMs);
  return { d, asked };
}

test('A-17 AC-1: the hub is asked as her conversation starts, and its answer is what Claude Code adds to it', async () => {
  const { d, asked } = desk();
  d.heard(welcome(true));
  const first = d.forStart('l1', start());
  const second = d.forStart('l1', start({ source: 'resume', seconds_since_last_response: 90 }));
  assert.deepEqual(asked, [{ t: 'digest.ask', id: 1, sessionId: 'l1', source: 'clear' }, { t: 'digest.ask', id: 2, sessionId: 'l1', source: 'resume', idleSeconds: 90 }]);
  d.heard({ t: 'digest', id: 2, text: null });
  d.heard({ t: 'digest', id: 9, text: 'for nobody' });
  d.heard({ t: 'digest', id: 1, text: 'Where you were' });
  assert.deepEqual(await first, { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: 'Where you were' } });
  assert.equal(await second, null, 'the hub had nothing to say');
});

test('only for Lysica: no worker\'s start, and no other hook of hers, asks anything', async () => {
  const { d, asked } = desk();
  d.heard(welcome(true));
  assert.equal(await d.forStart('w1', start()), null);
  assert.equal(await d.forStart('nobody', start()), null);
  assert.equal(await d.forStart('l1', { hook_event_name: 'SessionEnd', reason: 'clear' }), null);
  assert.deepEqual(asked, []);
});

test('she starts at once without a hub that answers: none yet, an older one (a rollback), or a link that broke', async (c) => {
  c.mock.timers.enable({ apis: ['setTimeout'] }); // no time passes here: nothing waits out the wait
  const { d, asked } = desk();
  assert.equal(await d.forStart('l1', start()), null, 'no hub yet');
  d.heard(welcome());
  assert.equal(await d.forStart('l1', start()), null, 'an older hub does not say it answers');
  assert.equal(d.answers, false, 'nor is it sent the whole of a long prompt (session/signals.ts)');
  d.heard(welcome(true));
  assert.equal(d.answers, true);
  d.unlinked();
  assert.equal(d.answers, false);
  assert.equal(await d.forStart('l1', start()), null, 'the link is down');
  assert.deepEqual(asked, []);
  d.heard(welcome(true));
  let started: unknown = 'held';
  void d.forStart('l1', start()).then((x) => { started = x; });
  assert.equal(asked.length, 1);
  d.unlinked();
  await new Promise((r) => setImmediate(r));
  assert.equal(started, null, 'the link broke before the answer: at once, not once the wait is over');
});

test('a hub that is slow does not hold her up: after a moment she starts without it, and its late answer goes nowhere', async (c) => {
  c.mock.timers.enable({ apis: ['setTimeout'] });
  const { d, asked } = desk(DIGEST_WAIT_MS);
  d.heard(welcome(true));
  let started: unknown = 'held';
  void d.forStart('l1', start()).then((x) => { started = x; });
  /** Everything the clock let happen has happened. */
  const settled = () => new Promise((r) => setImmediate(r));
  c.mock.timers.tick(DIGEST_WAIT_MS - 1);
  await settled();
  assert.equal(started, 'held', 'while the hub may still answer');
  c.mock.timers.tick(1);
  await settled();
  assert.equal(started, null, 'and not a moment longer');
  const error = console.error;
  const said: string[] = [];
  console.error = (...a: unknown[]) => { said.push(a.join(' ')); };
  try {
    d.heard({ t: 'digest', id: asked[0].id, text: null });
    assert.deepEqual(said, [], 'it had nothing to tell her');
    d.heard({ t: 'digest', id: asked[0].id, text: 'WHERE SHE WAS' });
  } finally { console.error = error; }
  assert.equal(said.length, 1);
  assert.match(said[0], /digest came too late .*the commander started without it/, 'so the owner\'s log says why she asks again');
  assert.doesNotMatch(said[0], /WHERE SHE WAS/, 'never its words');
});

test('V-10 AC-1: this computer\'s log names no commander: only the hub knows who she is now', (c) => {
  const { d } = desk();
  const log = c.mock.method(console, 'error', () => {});
  d.heard(welcome(true));
  d.heard({ t: 'digest', id: 1, text: 'too late' });
  assert.deepEqual(log.mock.calls.map((x) => x.arguments.join(' ')), [`[fleet-node] the hub's digest came too late (waited ${LONG} ms): the commander started without it`]);
});

/** Loaded before the relay: its own limit is by the clock, which a busy computer reaches first. So it says the limit it asks for, and gets a minute. */
const PATIENT = `data:text/javascript,${encodeURIComponent('const { timeout } = AbortSignal; AbortSignal.timeout = (ms) => { process.stderr.write(String(ms)); return timeout.call(AbortSignal, 60_000); };')}`;

/** Runs the hook's command as Claude Code does: the event on its input; what it printed. */
async function relay(url: string, secret: string, event: object): Promise<{ code: number | null; out: string }> {
  const [ran, limit] = await new Promise<[{ code: number | null; out: string }, string]>((resolve, reject) => {
    const p = spawn(process.execPath, ['--import', PATIENT, hookRelayScript, url, secret], { stdio: 'pipe' });
    let out = '', said = '';
    p.stdout.setEncoding('utf8').on('data', (c: string) => { out += c; });
    p.stderr.setEncoding('utf8').on('data', (c: string) => { said += c; });
    p.on('error', reject).on('close', (code) => resolve([{ code, out }, said]));
    p.stdin.end(JSON.stringify(event));
  });
  assert.ok(DIGEST_WAIT_MS < Number(limit), `the hub's answer is waited for less long than the relay waits (it said ${limit}), so it still gets through`);
  return ran;
}

test('A-17 AC-1: the hook\'s command prints the digest whole for Claude Code, and nothing for any other event, a refusal or no receiver', async () => {
  const took: unknown[] = [];
  const text = `Where you were «ñ» ${'x'.repeat(9000)}`;
  const { d } = desk();
  d.heard(welcome(true));
  const r = await startHookReceiver((id) => (id === 'l1' ? { secret: 's3', handleHook: (p) => { took.push(p.hook_event_name); }, hookLost: () => { took.push('lost'); }, handleStatusline: () => {} } : undefined), (id, hook) => {
    assert.deepEqual(took, ['SessionStart'], 'the session took the hook before anyone is asked');
    const answer = d.forStart(id, hook);
    d.heard({ t: 'digest', id: 1, text });
    return answer;
  });
  const url = `http://127.0.0.1:${r.port}/hook/l1`;
  try {
    const got = await relay(url, 's3', start());
    assert.equal(got.code, 0);
    assert.deepEqual(JSON.parse(got.out), { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } });
    assert.deepEqual(await relay(url, 's3', { hook_event_name: 'SessionEnd' }), { code: 0, out: '' });
    assert.deepEqual(await relay(url, 'wrong', start()), { code: 0, out: '' });
    assert.deepEqual(took, ['SessionStart', 'SessionEnd']);
  } finally { r.close(); }
  assert.deepEqual(await relay(url, 's3', start()), { code: 0, out: '' }, 'the computer\'s Fleet is down: Claude Code starts all the same');
});

test('an answer that fails, or a malformed event, still answers the hook', async () => {
  const r = await startHookReceiver(() => ({ secret: 's', handleHook: () => { throw new Error('bad'); }, hookLost: () => {}, handleStatusline: () => {} }), async () => { throw new Error('down'); });
  const post = (body: string) => fetch(`http://127.0.0.1:${r.port}/hook/l1`, { method: 'POST', headers: { authorization: 'Bearer s' }, body }).then(async (x) => [x.status, await x.text()]);
  try {
    assert.deepEqual(await post(JSON.stringify(start())), [200, '{}']);
    assert.deepEqual(await post('{not json'), [200, '{}']);
    assert.deepEqual(await post('null'), [200, '{}']);
  } finally { r.close(); }
});

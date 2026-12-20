// Lysica's digest (A-17) on a real hub, over her computer's link and over her tool's route: what the owner said a moment
// before the reset is in it, what she wrote after reading a worker comes back without its words, and reading it counts.
// The text itself: digest/*.test.ts. With a real node and a conversation really reset: packages/e2e/tests/digest.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadSecrets } from '../auth/index.ts';
import { owner, until, world } from './world.testkit.ts';

type World = Awaited<ReturnType<typeof world>>;

/** A computer with a worker (`s-n1`) and Lysica (`l1`), and what each of them, and the owner, does. */
async function fleet(w: World) {
  const n = await w.node('idle', { results: { 'workdirs.resolve': { cwd: '/steered' } } });
  n.session('idle', { id: 'l1', name: 'Lysica', role: 'supervisor' });
  await until('the hub to know Lysica', () => w.hub.sessions.has('l1'));
  let asked = 0;
  const hook = (event: string, data: Record<string, unknown>, sessionId = 'l1') => n.send({ t: 'event', event: { at: new Date().toISOString(), nodeId: 'n1', sessionId, kind: `hook.${event}`, data } });
  const { base, cookie } = await owner(w);
  const call = async (as: 'owner' | 'lysica', p: string, body?: Record<string, unknown>) => {
    const headers: Record<string, string> = as === 'owner' ? { cookie, origin: `http://${base}` } : { authorization: `Bearer ${loadSecrets(w.dir, {}).secrets.apiToken}` };
    const r = await fetch(`http://${base}/api${p}`, body ? { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) } : { headers });
    return { status: r.status, body: await r.json() as Record<string, never> & { text: string } };
  };
  return {
    n, hook, call,
    /** The question her computer asks as a conversation starts; the events sent before it are heard before it. */
    start: async (source: string, sessionId = 'l1') => {
      hook('SessionStart', { source }, sessionId);
      const id = ++asked;
      n.send({ t: 'digest.ask', id, sessionId, source });
      await until('the hub\'s answer', () => n.told.some((m) => m.id === id));
      return n.told.find((m) => m.id === id)!.text;
    },
  };
}

test('A-17 AC-1, AC-2: the hub says it answers, and tells her after a /clear what the owner said just before it; a worker is told nothing', async () => {
  const w = await world(undefined, null, undefined, {}, { digest: true });
  try {
    const f = await fleet(w);
    assert.equal(f.n.welcome.digest, true);
    f.hook('SessionStart', { source: 'startup' });
    f.hook('UserPromptSubmit', { prompt: 'Book the window seats' });
    f.hook('Stop', { lastMessage: 'I will' });
    assert.equal((await f.call('owner', '/workstreams', { objective: 'Two weeks away in March', done: 'we are back' })).status, 200);
    const text = await f.start('clear');
    assert.match(text ?? '', /## What the owner last said to you, newest first \(1\)\n- \S+ \S+Z: «Book the window seats»/);
    assert.match(text ?? '', /workstream 1: «Two weeks away in March»/);
    assert.doesNotMatch(text ?? '', /I will/, 'her own reply is nobody\'s record');
    assert.equal(await f.start('clear', 's-n1'), null);
  } finally { await w.done(); }
});

test('A-17 AC-3: what she wrote after reading a worker comes back after a /clear without its words; what she wrote before, or after it, with them', async () => {
  const w = await world(undefined, null, undefined, {}, { digest: true, tasks: true });
  try {
    const f = await fleet(w);
    /** A workstream, a plan for it and a prompt for the observe-only worker, in her words. */
    const writes = async (word: string, id: number) => {
      assert.equal((await f.call('lysica', '/workstreams', { objective: `${word} objective`, done: 'it ends' })).status, 200);
      assert.equal((await f.call('lysica', `/workstreams/${id}`, { next: `${word} step` })).status, 200);
      assert.equal((await f.call('lysica', '/sessions/s-n1/prompt', { text: `${word} prompt` })).status, 202);
    };
    const heard = (kind: string, n: number) => until(`${n} ${kind}`, () => w.db.sessionEvents('l1').filter((e) => e.kind === kind).length >= n);
    f.hook('SessionStart', { source: 'startup' });
    await heard('hook.SessionStart', 1);
    await writes('early', 1);
    f.hook('PostToolUse', { tool: 'mcp__fleet__fleet_read_screen' });
    await heard('hook.PostToolUse', 1);
    await writes('steered', 2);
    const filed = await f.call('lysica', '/tasks', { objective: 'steered task', output: 'x', nodeId: 'n1', cwd: '/steered', done: { kind: 'owner' } });
    assert.equal(filed.status, 200);
    const text = (await f.start('clear')) ?? '';
    for (const word of ['objective', 'step', 'prompt']) assert.match(text, new RegExp(`«early ${word}»`));
    assert.doesNotMatch(text, /steered/);
    assert.match(text, /workstream 2: words held back; next: words held back/);
    assert.match(text, /suggestion 2, [^\n]*: words held back/);
    assert.match(text, /task 1, [^\n]*: words held back/);
    await writes('late', 3);
    const again = (await f.start('clear')) ?? '';
    for (const word of ['objective', 'step', 'prompt']) assert.match(again, new RegExp(`«late ${word}»`), 'the digest alone leaves her words trusted');
    assert.doesNotMatch(again, /steered/);
  } finally { await w.done(); }
});

test('A-17: her tool gets the same digest and its reading counts; the owner may look without a trace; a hub that builds none says so', async () => {
  const w = await world(undefined, null, undefined, {}, { digest: true });
  const none = await world();
  try {
    const f = await fleet(w);
    await f.call('owner', '/workstreams', { objective: 'Two weeks away in March', done: 'we are back' });
    const reads = () => w.db.sessionEvents('l1').filter((e) => e.kind === 'memory.read').map((e) => e.data);
    assert.match((await f.call('owner', '/lysica/digest')).body.text, /Two weeks away in March/);
    assert.deepEqual(reads(), []);
    assert.match((await f.call('lysica', '/lysica/digest')).body.text, /Two weeks away in March/);
    assert.deepEqual(reads(), [{ floor: 'principal' }]);
    const bare = await owner(none);
    assert.equal((await fetch(`http://${bare.base}/api/lysica/digest`, { headers: { cookie: bare.cookie } })).status, 503);
  } finally { await w.done(); await none.done(); }
});

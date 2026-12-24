// Lysica's digest (A-17) on a real hub, over her computer's link and over her tool's route: what the owner said a moment
// before the reset is in it, and nobody else's words as theirs; what she wrote after reading a worker comes back without
// its words, and reading it counts. Who sent each prompt she takes, on a real hub: prompt-senders.test.ts.
// The text itself: digest/*.test.ts. With a real node and a conversation really reset: packages/e2e/tests/digest.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LYSICA_RETIRED, LYSICA_SUPERSEDING } from '../fleet/index.ts';
import { fleet, type World } from './digest.testkit.ts';
import { owner, until, world } from './world.testkit.ts';

test('A-17 AC-1, AC-2: the hub says it answers, and tells her after a /clear what the owner said just before it; a worker is told nothing', async () => {
  const w = await world(undefined, null, undefined, {}, { digest: true });
  try {
    const f = await fleet(w);
    assert.equal(f.n.welcome.digest, true);
    f.hook('SessionStart', { source: 'startup' });
    await f.says('Book the window seats');
    f.hook('Stop', { lastMessage: 'I will' });
    assert.equal((await f.call('owner', '/workstreams', { objective: 'Two weeks away in March', done: 'we are back' })).status, 200);
    const text = await f.start('clear');
    assert.match(text ?? '', /## What the owner last said to you, newest first \(1\)\n- \S+ \S+Z: «Book the window seats»/);
    assert.match(text ?? '', /workstream 1: «Two weeks away in March»/);
    assert.doesNotMatch(text ?? '', /I will/, 'her own reply is nobody\'s record');
    assert.equal(await f.start('clear', 's-n1'), null);
  } finally { await w.done(); }
});
test('A-17 AC-3: a tool that fails hands her its output too: what she writes after one is held back', async () => {
  const w = await world(undefined, null, undefined, {}, { digest: true });
  try {
    const f = await fleet(w);
    f.hook('SessionStart', { source: 'startup' });
    f.hook('PreToolUse', { tool: 'Bash', input: 'npm test' }); // it exits 1: Claude Code runs PostToolUseFailure, never PostToolUse
    await f.heard('hook.PreToolUse', 1);
    assert.equal((await f.call('lysica', '/workstreams', { objective: 'steered objective', done: 'it ends' })).status, 200);
    const text = (await f.start('clear')) ?? '';
    assert.match(text, /workstream 1: words held back/);
    assert.doesNotMatch(text, /steered/);
  } finally { await w.done(); }
});

test('A-17 AC-1, AC-3: her Fleet tools need no looking up, and what she writes with them comes back in words after a /clear; once she looked tools up (ToolSearch: other servers\' words), it is held back', async () => {
  const w = await world(undefined, null, undefined, {}, { digest: true, tasks: true });
  try {
    const f = await fleet(w);
    f.hook('SessionStart', { source: 'startup' });
    await f.says('Plan two weeks away');
    f.hook('PreToolUse', { tool: 'mcp__fleet__fleet_workstream_open', input: '' });
    await f.heard('hook.PreToolUse', 1);
    for (const [p, body] of [
      ['/workstreams', { objective: 'early objective', done: 'it ends' }], ['/workstreams/1', { next: 'early step' }], ['/workstreams/1/entries', { kind: 'decision', text: 'early decision' }],
      ['/tasks', { objective: 'early task', output: 'x', nodeId: 'n1', cwd: '/steered', done: { kind: 'owner' } }],
    ] as const) assert.equal((await f.call('lysica', p, body)).status, 200, p);
    assert.equal(((await f.call('lysica', '/workstreams/1')).body.workstream as { integrity?: string }).integrity, 'model', 'her words, from a conversation nothing steered: never the owner\'s');
    assert.equal((await f.call('lysica', '/sessions/s-n1/prompt', { text: 'early prompt' })).status, 202);
    const text = (await f.start('clear')) ?? '';
    for (const word of ['objective', 'step', 'decision', 'task', 'prompt']) assert.match(text, new RegExp(`«early ${word}»`));
    assert.doesNotMatch(text, /: words held back/);
    f.hook('PreToolUse', { tool: 'ToolSearch', input: 'slack' });
    await f.heard('hook.PreToolUse', 2);
    assert.equal((await f.call('lysica', '/workstreams', { objective: 'steered objective', done: 'it ends' })).status, 200);
    const after = (await f.start('clear')) ?? '';
    assert.match(after, /workstream 2: words held back/);
    assert.doesNotMatch(after, /steered objective/);
  } finally { await w.done(); }
});

test('A-17 AC-3: what she writes while her computer\'s link is down is held back: the hooks it holds may tell of a read', async () => {
  const w = await world(undefined, null, undefined, {}, { digest: true });
  try {
    const f = await fleet(w);
    f.hook('SessionStart', { source: 'startup' });
    await f.heard('hook.SessionStart', 1);
    await f.unlinked();
    // She reads a worker over her tool, and its PreToolUse waits on her computer; then she writes.
    assert.equal((await f.call('lysica', '/workstreams', { objective: 'steered objective', done: 'it ends' })).status, 200);
    await f.relinked();
    f.hook('PreToolUse', { tool: 'mcp__fleet__fleet_read_screen', input: '' });
    await f.heard('hook.PreToolUse', 1);
    const text = (await f.start('clear')) ?? '';
    assert.match(text, /workstream 1: words held back/);
    assert.doesNotMatch(text, /steered/);
  } finally { await w.done(); }
});

/**
 * Lysica (`l1` on `n1`) and another supervisor session (`l-old` on `n2`), which `read` outside text or not, whose computer
 * is `away` or not, and which the keeper `replaced` (fleet/keeper.ts: a start superseded it, or it is retired) or not.
 */
async function another(w: World, o: { read: boolean; away: boolean; replaced: 'superseded' | 'retired' | null }) {
  const f = await fleet(w);
  const n2 = await w.node('idle', { nodeId: 'n2' });
  n2.session('idle', { id: 'l-old', name: 'Lysica', role: 'supervisor' });
  await until('the hub to know her earlier session', () => w.hub.sessions.get('l-old')?.state === 'idle');
  const hook = (kind: string, data: Record<string, unknown>) => n2.send({ t: 'event', event: { at: new Date().toISOString(), nodeId: 'n2', sessionId: 'l-old', kind: `hook.${kind}`, data } });
  hook('SessionStart', { source: 'startup' });
  if (o.read) hook('PostToolUse', { tool: 'mcp__fleet__fleet_read_screen' });
  await until('her earlier session\'s hooks', () => w.db.sessionEvents('l-old').filter((e) => e.kind.startsWith('hook.')).length === (o.read ? 2 : 1));
  if (o.away) { n2.close(); await until('the hub to count n2 offline', () => w.hub.nodes.get('n2')?.online === false); }
  // What the keeper writes once it has started her elsewhere (fleet/keeper.ts: spawn, then supersede).
  if (o.replaced === 'superseded') w.db.setSetting(LYSICA_SUPERSEDING, JSON.stringify([{ id: 'l-old', nodeId: 'n2' }]));
  if (o.replaced === 'retired') w.db.setSetting(LYSICA_RETIRED, JSON.stringify(['l-old']));
  f.hook('SessionStart', { source: 'startup' });
  await f.heard('hook.SessionStart', 1);
  return f;
}

test('A-17 AC-3: once her computer has been away long enough that Fleet started her on another, what she writes there comes back in words; a supervisor session not replaced on a computer that is away holds them back', async () => {
  for (const [o, back] of [
    [{ read: false, away: true, replaced: 'superseded' }, true],
    [{ read: true, away: true, replaced: 'retired' }, true], // what it read before it went away is no part of her new conversation
    [{ read: false, away: true, replaced: null }, false], // every session the hub cannot tell her from must be vouched for
    [{ read: true, away: false, replaced: 'retired' }, false], // one replaced still counts while its computer reports it: it runs until stopped
    [{ read: false, away: false, replaced: 'retired' }, true],
  ] as const) {
    const w = await world(undefined, null, undefined, {}, { digest: true });
    try {
      const f = await another(w, o);
      assert.equal((await f.call('lysica', '/workstreams', { objective: 'Plan the March trip', done: 'we are back' })).status, 200);
      const text = (await f.start('clear')) ?? '';
      assert.match(text, back ? /workstream 1: «Plan the March trip»/ : /workstream 1: words held back/, JSON.stringify(o));
    } finally { await w.done(); }
  }
});

test('A-17 AC-3: a read of what Fleet keeps counts on every running session of hers, one the keeper replaced too, and is refused while the hub can vouch for none of the others', async () => {
  const w = await world(undefined, null, undefined, {}, { digest: true });
  try {
    const f = await another(w, { read: false, away: false, replaced: 'retired' });
    assert.equal((await f.call('lysica', '/lysica/digest')).status, 200);
    const reads = () => ['l1', 'l-old'].map((id) => w.db.sessionEvents(id).filter((e) => e.kind === 'memory.read').length);
    assert.deepEqual(reads(), [1, 1], 'the replaced one runs until the keeper has stopped it, and may be the one that asked');
    // Refused, she tells the owner why: the words must not send them waiting for a computer that is not coming back.
    await f.her('exited');
    const ended = await f.call('lysica', '/lysica/digest');
    assert.deepEqual([ended.status, /runs again/.test(ended.body.error), /reconnecting/.test(ended.body.error)], [503, true, false], 'every computer is online: no session that may be her runs');
    await f.her('idle');
    await f.unlinked();
    const away = await f.call('lysica', '/lysica/digest');
    assert.deepEqual([away.status, /reconnecting/.test(away.body.error)], [503, true], 'her own computer is away: a /clear it holds would land after the read and hide it');
    assert.deepEqual(reads(), [1, 1]);
  } finally { await w.done(); }
});

test('A-17 AC-3: a supervisor session that has exited vouches for no read: while her computer is away, what Fleet keeps is refused', async () => {
  const w = await world(undefined, null, undefined, {}, { digest: true });
  try {
    const f = await fleet(w);
    const n2 = await w.node('idle', { nodeId: 'n2' });
    n2.session('exited', { id: 'other', name: 'Planner', role: 'supervisor' });
    await until('the hub to know the exited one', () => w.hub.sessions.get('other')?.state === 'exited');
    assert.equal((await f.call('lysica', '/lysica/digest')).status, 200);
    await f.unlinked();
    assert.equal((await f.call('lysica', '/lysica/digest')).status, 503, 'only hers could have asked, and her computer is away');
    assert.equal(w.db.sessionEvents('other').filter((e) => e.kind === 'memory.read').length, 0);
  } finally { await w.done(); }
});

test('A-17 AC-3: a resume after a /clear may go on with the conversation from before it: what she writes there is held back after the next /clear', async () => {
  const w = await world(undefined, null, undefined, {}, { digest: true });
  try {
    const f = await fleet(w);
    f.hook('SessionStart', { source: 'startup' });
    f.hook('PostToolUse', { tool: 'mcp__fleet__fleet_read_screen' });
    f.hook('SessionStart', { source: 'clear' });
    f.hook('SessionStart', { source: 'resume' });
    await f.heard('hook.SessionStart', 3);
    assert.equal((await f.call('lysica', '/workstreams', { objective: 'steered objective', done: 'it ends' })).status, 200);
    const text = (await f.start('clear')) ?? '';
    assert.match(text, /workstream 1: words held back/);
    assert.doesNotMatch(text, /steered/);
  } finally { await w.done(); }
});

test('A-17 AC-1, AC-3: a decision on a workstream\'s timeline is among the last ones: the owner\'s with its words, hers only if nothing from outside had been read', async () => {
  const w = await world(undefined, null, undefined, {}, { digest: true });
  try {
    const f = await fleet(w);
    const decides = async (as: 'owner' | 'lysica', text: string, more = {}) => assert.equal((await f.call(as, '/workstreams/1/entries', { kind: 'decision', text, ...more })).status, 200);
    f.hook('SessionStart', { source: 'startup' });
    await f.heard('hook.SessionStart', 1);
    await f.call('owner', '/workstreams', { objective: 'Two weeks away in March', done: 'we are back' });
    await decides('owner', 'We fly, we do not drive');
    await decides('lysica', 'Window seats it is');
    f.hook('PostToolUse', { tool: 'mcp__fleet__fleet_read_screen' });
    await f.heard('hook.PostToolUse', 1);
    await decides('lysica', 'steered decision');
    await decides('lysica', 'steered by a page', { outside: true });
    assert.equal((await f.call('owner', '/workstreams', { objective: 'Pack light', done: 'packed' })).status, 200);
    assert.equal('integrity' in (await f.call('owner', '/workstreams/2')).body.workstream, false, 'nothing is kept with the owner\'s words, while hers are untrusted too');
    const text = (await f.start('clear')) ?? '';
    const said = text.split('\n\n').find((s) => s.startsWith('## Last decisions'))!.replace(/\d{4}-\d\d-\d\d/g, 'DAY');
    assert.equal(said, '## Last decisions (3)\n- workstream 1, DAY, you: words held back\n- workstream 1, DAY, you: «Window seats it is»\n- workstream 1, DAY, the owner: «We fly, we do not drive»');
    assert.doesNotMatch(text, /steered/);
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
    f.hook('SessionStart', { source: 'startup' });
    await f.heard('hook.SessionStart', 1);
    await writes('early', 1);
    f.hook('PostToolUse', { tool: 'mcp__fleet__fleet_read_screen' });
    await f.heard('hook.PostToolUse', 1);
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
  let opened: World | undefined;
  try {
    const none = opened = await world();
    const f = await fleet(w);
    await f.call('owner', '/workstreams', { objective: 'Two weeks away in March', done: 'we are back' });
    const reads = () => w.db.sessionEvents('l1').filter((e) => e.kind === 'memory.read').map((e) => e.data);
    assert.match((await f.call('owner', '/lysica/digest')).body.text, /Two weeks away in March/);
    assert.deepEqual(reads(), []);
    assert.match((await f.call('lysica', '/lysica/digest')).body.text, /Two weeks away in March/);
    assert.deepEqual(reads(), [{ floor: 'principal' }]);
    const bare = await owner(none);
    assert.equal((await fetch(`http://${bare.base}/api/lysica/digest`, { headers: { cookie: bare.cookie } })).status, 503);
  } finally { try { await w.done(); } finally { await opened?.done(); } }
});

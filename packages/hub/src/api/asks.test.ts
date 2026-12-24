import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { MCP_STATES_ONLY, type Actor, type SessionInfo } from '@fleet/protocol';
import { UNFILTERED_READ } from '../rules/index.ts';
import type { CardDesk } from '../cards/index.ts';
import { apiRouter, hubFeatures, routerOf } from './features.ts';
import { called, ctx, ev, gateHub, shadows } from './gate.testkit.ts';
import type { Ctx } from './router.ts';

test('A-3 AC-2: the hub takes Lysica\'s yes only to the question her fenced read showed her; a no, and the owner\'s answer, stay free', async () => {
  const { hub } = gateHub([ev('hook.SessionStart', { source: 'startup' })]);
  const worker = hub.sessions.get('w1')!;
  const asking = (at: string) => Object.assign(worker, { state: 'awaiting-permission', pendingPermission: { tool: 'Bash', summary: 'rm -rf ~/build', brief: 'rm', at } });
  asking('t1');
  const typed: unknown[] = [];
  const rpc = hub.rpc.bind(hub);
  Object.assign(hub, { rpc: async (n: string, method: string, params: { choice?: number }) => { if (method === 'session.answer') typed.push(params.choice); return rpc(n, method as never, params as never); } });
  const r = apiRouter(hub);
  const answer = async (actor: Actor, choice: number) => {
    try { await r.match('POST', '/api/sessions/w1/answer')!.route.h(ctx(actor, '/api/sessions/w1/answer', ['w1'], { choice })); return 'typed'; } catch (e) { return `${(e as { status?: number }).status}: ${(e as Error).message}`; }
  };
  const asks = (actor: Actor) => r.match('GET', '/api/sessions/w1/asks')!.route.h(ctx(actor, '/api/sessions/w1/asks', ['w1']));
  const blind = '409: Read what it asks with fleet_last_message first, then decide: a yes is taken only to the question that read showed you';

  assert.deepEqual([await answer('supervisor', 1), await answer('supervisor', 2)], [blind, blind], 'her status told only that it waits, and for Bash: no yes without the words');
  assert.deepEqual(typed, [], 'refused before the node was asked');
  assert.deepEqual([await answer('supervisor', 3), await answer('human', 1)], ['typed', 'typed'], 'a no is always taken, and the owner answers what their page shows');
  assert.deepEqual(await asks('human'), { asks: worker.pendingPermission }, 'the owner may read it too');
  assert.equal(await answer('supervisor', 1), blind, 'but only her own read lets her say yes');

  assert.deepEqual(await asks('supervisor'), { asks: worker.pendingPermission }, 'the question whole, for fleet_last_message to fence');
  assert.deepEqual([await answer('supervisor', 1), await answer('supervisor', 2)], ['typed', blind], 'once her answer was typed, another yes needs another read');
  asking('t2');
  assert.equal(await answer('supervisor', 1), blind, 'the same words asked again are another question: read it again');
  await asks('supervisor');
  assert.equal(await answer('supervisor', 1), 'typed');
  assert.deepEqual(typed, [3, 1, 1, 1]);
  // A node of an older release says no `at`: the same words asked again look like the one she answered, so the answer ends it.
  Object.assign(worker, { pendingPermission: { tool: 'Bash', summary: 'rm -rf ~/build', brief: 'rm' } });
  await asks('supervisor');
  assert.equal(await answer('supervisor', 1), 'typed');
  assert.equal(await answer('supervisor', 1), blind, 'asked again in the same words, after her answer: read again');

  Object.assign(worker, { state: 'idle', pendingPermission: undefined });
  assert.equal(await answer('supervisor', 1), '409: It asks for nothing now', 'no question the hub knows of, so none that a read showed her (A-23)');
  assert.deepEqual(await asks('supervisor'), { asks: null });
  asking('t3');
  await asks('supervisor');
  Object.assign(hub, { humanIsActive: () => true });
  assert.equal(await answer('supervisor', 1), '409: human is typing in this session', 'the owner typing still wins first');
});

/** A worker of gateHub's that asks about `rm -rf ~/build` (`at`), with what the node is asked to type and answer recorded. */
function asking(g: ReturnType<typeof gateHub>) {
  const worker = g.hub.sessions.get('w1')!;
  const ask = (at: string) => Object.assign(worker, { state: 'awaiting-permission', pendingPermission: { tool: 'Bash', summary: 'rm -rf ~/build', brief: 'rm', at } });
  const sent: unknown[] = [];
  const rpc = g.hub.rpc.bind(g.hub);
  Object.assign(g.hub, {
    rpc: async (n: string, method: string, params: { choice?: number; data?: string }) => {
      if (method === 'session.answer') sent.push(['answer', params.choice]);
      if (method === 'session.input') sent.push(['input', params.data]); // whose they are, and the question with them: the A-23 test below
      return rpc(n, method as never, params as never);
    },
    type: async (_s: SessionInfo, data: string) => { sent.push(['owner', data]); return { ok: true }; },
    state: () => ({ sessions: [...g.hub.sessions.values()], events: [] }),
    waitSession: async () => true,
  });
  return { worker, ask, sent };
}

/** What a call of a route answered: `typed` (it went ahead), or its status and error. */
const outcome = async (call: () => unknown): Promise<string> => {
  try { await call(); return 'typed'; } catch (e) { return `${(e as { status?: number }).status}: ${(e as Error).message}`; }
};
const NO_WORDS = '409: It asks for a permission whose words its computer has not told: only the owner says yes to it; a no is taken';
const UNREAD = '409: Read what it asks with fleet_last_message first, then decide: a yes is taken only to the question that read showed you';

test('A-3 AC-2: at a permission, Lysica\'s keys are taken as her yes is: Enter, 1 or raw text only once her fenced read showed her the question; Esc alone always; the owner\'s keys stay free', async () => {
  const g = gateHub([ev('hook.SessionStart', { source: 'startup' })]);
  const { worker, ask, sent } = asking(g);
  const r = apiRouter(g.hub);
  const keys = (actor: Actor, body: Record<string, unknown>) => outcome(() => r.match('POST', '/api/sessions/w1/keys')!.route.h(ctx(actor, '/api/sessions/w1/keys', ['w1'], body)));
  const asks = () => r.match('GET', '/api/sessions/w1/asks')!.route.h(ctx('supervisor', '/api/sessions/w1/asks', ['w1']));
  const typedKeys = () => g.audits.filter((a) => a.action === 'keys').length;
  ask('t1');

  const yeses = [{ keys: ['1'] }, { keys: ['enter'] }, { data: '1' }, { data: '\r' }, { keys: ['down', 'enter'] }, { keys: ['esc', 'enter'] }, { keys: ['2'] }, { keys: ['\x1b', '1'] }];
  for (const body of yeses) assert.equal(await keys('supervisor', body), UNREAD, JSON.stringify(body));
  assert.deepEqual([sent, typedKeys()], [[], 0], 'refused before the node was asked, and nothing was audited as typed');
  assert.deepEqual([await keys('supervisor', { keys: ['esc'] }), await keys('supervisor', { data: '\x1b' }), await keys('human', { keys: ['enter'] })], ['typed', 'typed', 'typed'], 'her no, by name or raw, and the owner\'s keys');
  assert.deepEqual(sent, [['input', '\x1b'], ['input', '\x1b'], ['owner', '\r']]);

  await asks();
  assert.deepEqual([await keys('supervisor', { keys: ['down'] }), await keys('supervisor', { keys: ['enter'] })], ['typed', 'typed'], 'the question her read showed her: her keys go');
  ask('t2');
  assert.equal(await keys('supervisor', { keys: ['1'] }), UNREAD, 'another question: read it again');
  Object.assign(worker, { state: 'awaiting-permission', pendingPermission: undefined });
  assert.equal(await keys('supervisor', { keys: ['1'] }), NO_WORDS, 'a question the hub holds no words of: no read can show it, so no yes of hers goes (A-23)');
  Object.assign(worker, { state: 'idle', pendingPermission: undefined });
  assert.equal(await keys('supervisor', { keys: ['1', 'enter'] }), 'typed', 'no question: text and its Enter, as at any prompt');
  ask('t3');
  Object.assign(g.hub, { humanIsActive: () => true });
  assert.equal(await keys('supervisor', { keys: ['esc'] }), '409: human is typing in this session', 'the owner typing still wins first');
  assert.deepEqual(sent.slice(3), [['input', '\x1b[B'], ['input', '\r'], ['input', '1\r']]);
});

test('A-3 AC-2: her answer reaches the node with the question it was judged by, so one that came since is never what her yes answers; the owner\'s is sent as they sent it', async () => {
  const g = gateHub([ev('hook.SessionStart', { source: 'startup' })]);
  const worker = g.hub.sessions.get('w1')!;
  const q1 = { tool: 'Bash', summary: 'rm -rf ~/build', brief: 'rm', at: 't1' };
  Object.assign(worker, { state: 'awaiting-permission', pendingPermission: q1 });
  const params: unknown[] = [];
  const rpc = g.hub.rpc.bind(g.hub);
  Object.assign(g.hub, { rpc: async (n: string, method: string, p: unknown) => { if (method === 'session.answer') params.push(p); return rpc(n, method as never, p as never); } });
  const r = apiRouter(g.hub);
  const answer = (actor: Actor, body: Record<string, unknown>) => outcome(() => r.match('POST', '/api/sessions/w1/answer')!.route.h(ctx(actor, '/api/sessions/w1/answer', ['w1'], body)));
  await r.match('GET', '/api/sessions/w1/asks')!.route.h(ctx('supervisor', '/api/sessions/w1/asks', ['w1']));

  // Her client sent no `asked`: the node judges the yes against the question the hub checked her read by, so if another
  // came in its place while the hub's report of it was on its way, the node refuses instead of typing into it.
  assert.equal(await answer('supervisor', { choice: 1 }), 'typed');
  assert.deepEqual(params, [{ sessionId: 'w1', choice: 1, asked: q1 }], 'her yes carries the question her read showed her');
  assert.equal(await answer('supervisor', { choice: 3 }), 'typed', 'her no is always taken');
  assert.deepEqual(params.at(-1), { sessionId: 'w1', choice: 3 }, 'and goes as the owner\'s does: judged by no read, it allows nothing, so a question that came since takes it too');
  await r.match('GET', '/api/sessions/w1/asks')!.route.h(ctx('supervisor', '/api/sessions/w1/asks', ['w1']));
  assert.equal(await answer('supervisor', { choice: 1, asked: q1 }), 'typed');
  assert.deepEqual(params.at(-1), { sessionId: 'w1', choice: 1, asked: q1 }, 'what she sent, when she sent it');
  // The owner's answer is theirs, as their page sent it: without `asked`, the node judges it by what it holds.
  assert.equal(await answer('human', { choice: 1 }), 'typed');
  assert.deepEqual(params.at(-1), { sessionId: 'w1', choice: 1 });
});

test('A-3 AC-2: her keys at a permission she read reach the node as she sent them, and those that can answer it end her read; an arrow does not, nor do the owner\'s', async () => {
  const g = gateHub([ev('hook.SessionStart', { source: 'startup' })]);
  const worker = g.hub.sessions.get('w1')!;
  const q1 = { tool: 'Bash', summary: 'rm -rf ~/build', brief: 'rm', at: 't1' };
  Object.assign(worker, { state: 'awaiting-permission', pendingPermission: q1 });
  const params: unknown[] = [];
  const rpc = g.hub.rpc.bind(g.hub);
  Object.assign(g.hub, {
    rpc: async (n: string, method: string, p: unknown) => { if (method === 'session.input') params.push(p); return rpc(n, method as never, p as never); },
    type: async (_s: SessionInfo, data: string) => { params.push(['owner', data]); return { ok: true }; },
  });
  const r = apiRouter(g.hub);
  const keys = (actor: Actor, body: Record<string, unknown>) => outcome(() => r.match('POST', '/api/sessions/w1/keys')!.route.h(ctx(actor, '/api/sessions/w1/keys', ['w1'], body)));
  const read = () => r.match('GET', '/api/sessions/w1/asks')!.route.h(ctx('supervisor', '/api/sessions/w1/asks', ['w1']));
  await read();

  assert.deepEqual([await keys('supervisor', { keys: ['down'] }), await keys('supervisor', { data: '1' })], ['typed', 'typed']);
  assert.deepEqual(params, [{ sessionId: 'w1', data: '\x1b[B', by: 'supervisor', asked: q1 }, { sessionId: 'w1', data: '1', by: 'supervisor', asked: q1 }], 'as hers, with the question they were judged by (A-23)');
  // Her `1` took an option: an answer. The same question still on the hub's card (the node's report on its way, or the same call
  // asked again beside it) takes no second yes of hers without another read.
  for (const body of [{ keys: ['enter'] }, { keys: ['shift-tab'] }, { data: '2' }]) assert.equal(await keys('supervisor', body), UNREAD, JSON.stringify(body));
  await read();
  assert.equal(await keys('supervisor', { keys: ['enter'] }), 'typed');
  assert.deepEqual(params.at(-1), { sessionId: 'w1', data: '\r', by: 'supervisor', asked: q1 });
  assert.equal(await keys('supervisor', { keys: ['enter'] }), UNREAD, 'an Enter takes an option too');
  await read();
  assert.equal(await keys('supervisor', { keys: ['esc'] }), 'typed');
  assert.deepEqual(params.at(-1), { sessionId: 'w1', data: '\x1b', by: 'supervisor', asked: q1 });
  assert.equal(await keys('supervisor', { keys: ['1'] }), UNREAD, 'and it ends her read as any answer does');
  await read();
  assert.equal(await keys('human', { keys: ['enter'] }), 'typed');
  assert.deepEqual(params.at(-1), ['owner', '\r'], 'the owner\'s keys are typed as theirs');
  assert.equal(await keys('supervisor', { keys: ['down', 'enter'] }), 'typed', 'and end no read of hers: the question still stands');
});

test('A-3 AC-2 across versions: an MCP from before A-3 says yes to any question in the fleet\'s state it was served, the fetch that finds the session included; a read with the header shows none', async () => {
  const g = gateHub([ev('hook.SessionStart', { source: 'startup' })]);
  const { ask, sent } = asking(g);
  const r = apiRouter(g.hub);
  const as = (said: Partial<Pick<Ctx, 'mcp'>>, method: string, path: string, body: Record<string, unknown> = {}) =>
    r.match(method, path)!.route.h({ ...ctx('supervisor', path, path.split('/').slice(3, 4), body), ...said });
  const older: Partial<Pick<Ctx, 'mcp'>> = {};
  const a3: Partial<Pick<Ctx, 'mcp'>> = { mcp: MCP_STATES_ONLY };
  const answer = (said: Partial<Pick<Ctx, 'mcp'>>) => outcome(() => as(said, 'POST', '/api/sessions/w1/answer', { choice: 1 }));
  ask('t1');

  // fleet_answer_permission from before A-3: it finds the session in the fleet's state, then answers.
  await as(older, 'GET', '/api/fleet');
  assert.equal(await answer(older), 'typed', 'the fetch that found the session counts as showing it (ADR-024, point 4), and as outside text');
  assert.equal(g.recorded.filter((e) => e.kind === UNFILTERED_READ).length, 1);
  ask('t2');
  await as(a3, 'GET', '/api/fleet');
  assert.equal(await answer(a3), UNREAD, 'A-3\'s status shows no words: its read shows her nothing');
  await as(older, 'POST', '/api/sessions/w1/wait', { until: 'permission', timeoutMs: 0 });
  assert.equal(await answer(older), 'typed', 'an older fleet_wait showed it whole too');
  ask('t3');
  await as(a3, 'POST', '/api/sessions/w1/wait', { until: 'permission', timeoutMs: 0 });
  assert.equal(await outcome(() => as(a3, 'POST', '/api/sessions/w1/keys', { keys: ['1'] })), UNREAD);
  await as(older, 'GET', '/api/fleet');
  assert.equal(await outcome(() => as(older, 'POST', '/api/sessions/w1/keys', { keys: ['1'] })), 'typed');
  assert.deepEqual(sent, [['answer', 1], ['answer', 1], ['input', '1']]);
  // The owner's page reads the fleet without the header too: it shows her nothing.
  ask('t4');
  await r.match('GET', '/api/fleet')!.route.h(ctx('human', '/api/fleet', []));
  assert.equal(await answer(older), UNREAD);
});

test('A-3 AC-2: what her read showed her is hers for that conversation only: a fresh start of a supervisor session forgets it, and a removed session its own; a worker\'s start, a resume or a compaction forgets nothing', async () => {
  const g = gateHub([ev('hook.SessionStart', { source: 'startup' })]);
  Object.assign(g.hub, { bus: new EventEmitter() });
  const { ask } = asking(g);
  const features = hubFeatures(g.hub);
  const sessions = features.find((f) => f.name === 'sessions')!;
  sessions.start!();
  const r = routerOf(features);
  const read = () => r.match('GET', '/api/sessions/w1/asks')!.route.h(ctx('supervisor', '/api/sessions/w1/asks', ['w1']));
  const answer = () => outcome(() => r.match('POST', '/api/sessions/w1/answer')!.route.h(ctx('supervisor', '/api/sessions/w1/answer', ['w1'], { choice: 1 })));
  const start = (sessionId: string, source: string) => g.hub.bus.emit('event', { ...ev('hook.SessionStart', { source }), sessionId });
  let at = 0;
  /** A new question, read by her, then what `happens`; then her yes. */
  const after = async (happens: () => void) => { ask(`t${++at}`); await read(); happens(); return answer(); };

  for (const source of ['startup', 'clear']) assert.equal(await after(() => start('l1', source)), UNREAD, `a ${source} of hers: a fresh conversation read nothing`);
  assert.equal(await after(() => start('l9', 'clear')), UNREAD, 'a session the hub does not know counts as hers');
  assert.equal(await after(() => g.hub.bus.emit('session.removed', 'w1')), UNREAD, 'its session removed');
  for (const [id, first] of [['l1', 'resume'], ['l2', 'startup']]) { // (l1 was cleared: it resumes one before)
    start(id, first);
    for (const source of ['resume', 'compact']) assert.equal(await after(() => start(id, source)), 'typed', `a ${source} keeps her conversation, begun by a ${first}`);
  }
  assert.equal(await after(() => start('w1', 'startup')), 'typed', 'a worker starting is no conversation of hers');
  // A resume after a /clear may bring back the conversation from before it (a /resume typed in her terminal, a node of an older release), which never held what was read since.
  start('l1', 'clear');
  assert.equal(await after(() => start('l1', 'resume')), UNREAD, 'read after a /clear, then a resume that may be of the conversation from before it');
  assert.equal(await after(() => start('l1', 'resume')), 'typed', 'read in the resumed conversation: a second resume keeps it');
  assert.equal(await after(() => { start('l1', 'compact'); start('l1', 'resume'); }), 'typed', 'a compaction is no /clear');
  start('l1', 'clear');
  start('l1', 'startup');
  assert.equal(await after(() => start('l1', 'resume')), UNREAD, 'nor does a restart with nothing said since the /clear, which begins its conversation anew, make a later resume one of that');
  assert.equal(await after(() => start('l1', 'resume')), 'typed');
  assert.equal(await after(() => start('l8', 'resume')), UNREAD, 'a session of hers this hub heard no start of: it cannot tell');
  sessions.serve!();
  assert.equal(await after(() => start('l1', 'resume')), UNREAD, 'nor one whose starts it did not hear while another hub served');
  sessions.stop!();
  assert.equal(await after(() => start('l1', 'clear')), 'typed', 'stopped, it follows nothing');
});

test('A-3 AC-2: what her read showed her ends once its session no longer asks it, whoever answered and however: the same words asked again by an older node need another read; a change that leaves it asking keeps it; a hub that takes the port starts empty', async () => {
  const g = gateHub([ev('hook.SessionStart', { source: 'startup' })]);
  Object.assign(g.hub, { bus: new EventEmitter() });
  const { worker, ask, sent } = asking(g);
  const features = hubFeatures(g.hub);
  const sessions = features.find((f) => f.name === 'sessions')!;
  sessions.start!();
  const r = routerOf(features);
  const read = () => r.match('GET', '/api/sessions/w1/asks')!.route.h(ctx('supervisor', '/api/sessions/w1/asks', ['w1']));
  const keys = (actor: Actor, k: string[]) => outcome(() => r.match('POST', '/api/sessions/w1/keys')!.route.h(ctx(actor, '/api/sessions/w1/keys', ['w1'], { keys: k })));
  const answer = (choice: number) => outcome(() => r.match('POST', '/api/sessions/w1/answer')!.route.h(ctx('supervisor', '/api/sessions/w1/answer', ['w1'], { choice })));
  // A node of an older release: no `at`, so the same words asked again look like the question she read.
  const askOld = () => Object.assign(worker, { state: 'awaiting-permission', pendingPermission: { tool: 'Bash', summary: 'rm -rf ~/build', brief: 'rm' } });
  /** The node reports the session as the hub then holds it: the hub's bus says something changed (fleet/hub.ts setSession). */
  const reported = (patch: Partial<SessionInfo>) => { Object.assign(worker, patch); g.hub.bus.emit('changed'); };

  askOld();
  await read();
  assert.equal(await keys('supervisor', ['1']), 'typed', 'her keys to the question she read');
  reported({ state: 'busy', pendingPermission: null });
  askOld();
  assert.deepEqual([await keys('supervisor', ['1']), await answer(1)], [UNREAD, UNREAD], 'answered by her keys, then asked again in the same words: another question');
  await read();
  reported({ state: 'idle', pendingPermission: null }); // the owner answered it, in its terminal
  askOld();
  assert.equal(await answer(1), UNREAD, 'answered by the owner: what she read ended with it');

  ask('t1');
  await read();
  assert.equal(await keys('supervisor', ['down']), 'typed');
  reported({ state: 'awaiting-permission' }); // the same question, still asked
  assert.equal(await keys('supervisor', ['enter']), 'typed', 'a change that leaves the question standing keeps what she read');

  ask('t2');
  await read();
  sessions.serve!(); // this hub takes the port: a rollback serves again with what it held before the hand-over
  assert.equal(await answer(1), UNREAD, 'a hub that takes the port has seen none of her reads');
  await read();
  assert.equal(await answer(1), 'typed');

  reported({ state: 'awaiting-permission', pendingPermission: null });
  assert.deepEqual([await answer(1), await keys('supervisor', ['enter'])], [NO_WORDS, NO_WORDS], 'a question the hub holds no words of: no yes of hers (A-23)');
  assert.deepEqual([await answer(3), await keys('supervisor', ['esc'])], ['typed', 'typed'], 'her no is still taken');
  assert.deepEqual(sent, [['input', '1'], ['input', '\x1b[B'], ['input', '\r'], ['answer', 1], ['answer', 3], ['input', '\x1b']]);
  sessions.stop!();
});

test('A-23 AC-3: at a permission the hub sends on only up or down and one answer of hers, to the question a read showed her; one it holds no words of gets none but the no; the owner\'s go', async () => {
  const g = gateHub([ev('hook.SessionStart', { source: 'startup' })]);
  const { worker, ask, sent } = asking(g);
  const r = apiRouter(g.hub);
  const keys = (actor: Actor, k: string[]) => outcome(() => r.match('POST', '/api/sessions/w1/keys')!.route.h(ctx(actor, '/api/sessions/w1/keys', ['w1'], { keys: k })));
  const read = () => r.match('GET', '/api/sessions/w1/asks')!.route.h(ctx('supervisor', '/api/sessions/w1/asks', ['w1']));
  const many = [['1', 'enter'], ['enter', 'enter'], ['down', 'enter', 'down'], ['shift-tab'], ['tab'], ['yes'], ['yes', 'enter'], ['esc', '1'], ['\x1b[13u']];
  ask('t1');
  await read();
  for (const k of many) assert.match(await keys('supervisor', k), /^409: It asks to choose: send only up or down, then at most one enter or digit/, JSON.stringify(k));
  assert.deepEqual(sent, []);
  for (const k of [['down'], ['up', 'down', 'enter'], ['2']]) { await read(); assert.equal(await keys('supervisor', k), 'typed', JSON.stringify(k)); }
  assert.equal(await keys('supervisor', ['down']), UNREAD, 'answered, it needs another read for any key but the no');
  for (const k of many) assert.equal(await keys('human', k), 'typed', JSON.stringify(k));
  Object.assign(worker, { pendingPermission: undefined });
  for (const k of [['1'], ['down'], ['enter']]) assert.equal(await keys('supervisor', k), NO_WORDS);
  assert.equal(await keys('supervisor', ['esc']), 'typed');
  assert.deepEqual(sent.filter((x) => (x as string[])[0] === 'input'), [['input', '\x1b[B'], ['input', '\x1b[A\x1b[B\r'], ['input', '2'], ['input', '\x1b']]);
});

test('A-3 AC-2 and AC-4: a yes the hub refuses is typed nowhere and is no hold of the gate\'s: no gate.shadow; the yes it takes after her read is audited as any write', async () => {
  const g = gateHub([ev('hook.SessionStart', { source: 'startup' }), ...called('fleet_last_message')]);
  const { ask, sent } = asking(g);
  const r = apiRouter(g.hub);
  const route = (method: string, path: string, body: Record<string, unknown> = {}) => outcome(() => r.match(method, path)!.route.h(ctx('supervisor', path, ['w1'], body)));
  ask('t1');

  assert.deepEqual([
    await route('POST', '/api/sessions/w1/answer', { choice: 1 }),
    await route('POST', '/api/sessions/w1/keys', { keys: ['enter'] }),
    await route('POST', '/api/sessions/w1/answer', { choice: 1, asked: { tool: 'Bash', summary: 'rm -rf ~/build', at: 't0' } }),
  ], [UNREAD, UNREAD, '409: It no longer asks that: look at what it asks now']);
  assert.deepEqual([shadows(g.audits), sent], [[], []], 'refused, and nothing on record as a write the gate would hold');
  await route('GET', '/api/sessions/w1/asks');
  assert.equal(await route('POST', '/api/sessions/w1/answer', { choice: 1 }), 'typed');
  assert.deepEqual(shadows(g.audits), [{ action: 'answer', taint: 'untrusted', would: 'hold', why: 'tainted', mcp: null }], 'her conversation read a worker\'s words: the yes that went ahead is the one the gate would hold');
});

test('A-3: her yes reaches the node with the question the hub checked her read by, its `at` included, where the `asked` she sent leaves it out: the same call asked again since is never what her yes answers', async () => {
  const g = gateHub([ev('hook.SessionStart', { source: 'startup' })]);
  const worker = g.hub.sessions.get('w1')!;
  const q1 = { tool: 'Bash', summary: 'rm -rf ~/build', brief: 'rm', at: 't1' };
  Object.assign(worker, { state: 'awaiting-permission', pendingPermission: q1 });
  const params: unknown[] = [];
  const rpc = g.hub.rpc.bind(g.hub);
  Object.assign(g.hub, { rpc: async (n: string, method: string, p: unknown) => { if (method === 'session.answer') params.push(p); return rpc(n, method as never, p as never); } });
  const r = apiRouter(g.hub);
  const answer = (actor: Actor, body: Record<string, unknown>) => outcome(() => r.match('POST', '/api/sessions/w1/answer')!.route.h(ctx(actor, '/api/sessions/w1/answer', ['w1'], body)));
  const read = () => r.match('GET', '/api/sessions/w1/asks')!.route.h(ctx('supervisor', '/api/sessions/w1/asks', ['w1']));
  await read();

  assert.equal(await answer('supervisor', { choice: 1, asked: { tool: 'Bash', summary: 'rm -rf ~/build' } }), 'typed');
  assert.deepEqual(params, [{ sessionId: 'w1', choice: 1, asked: q1 }], 'the question her read showed her, at t1: the node refuses it where the same words were asked again since');
  await read();
  assert.equal(await answer('supervisor', { choice: 2, asked: { tool: 'Bash', summary: 'rm -rf ~/build', at: 't1' } }), 'typed');
  assert.deepEqual(params.at(-1), { sessionId: 'w1', choice: 2, asked: q1 }, 'with its `at`, the same');
  // Her no and the owner's answer are judged by nothing the hub holds: what they sent goes.
  assert.equal(await answer('supervisor', { choice: 3, asked: { tool: 'Bash', summary: 'rm -rf ~/build' } }), 'typed');
  assert.deepEqual(params.at(-1), { sessionId: 'w1', choice: 3, asked: { tool: 'Bash', summary: 'rm -rf ~/build' } });
  assert.equal(await answer('human', { choice: 1, asked: { tool: 'Bash', summary: 'rm -rf ~/build' } }), 'typed');
  assert.deepEqual(params.at(-1), { sessionId: 'w1', choice: 1, asked: { tool: 'Bash', summary: 'rm -rf ~/build' } });
});

test('A-3 AC-2 with H-9: the owner\'s yes on a decision card of hers, read back, is no read of a worker\'s question; and her keys that waited for a note of Fleet\'s are judged by what the session asks once it is in', async () => {
  const g = gateHub([ev('hook.SessionStart', { source: 'startup' })]);
  const { ask, sent } = asking(g);
  const card = { id: 'c1', what: 'May the builder run rm -rf ~/build?', state: 'answered', answer: { option: 'yes', by: 'human', at: 't' }, forYou: true };
  const r = apiRouter(g.hub, { cards: { read: () => card, list: () => [card] } as unknown as CardDesk });
  const hers = (method: string, path: string, params: string[], body: Record<string, unknown> = {}) => outcome(() => r.match(method, path)!.route.h({ ...ctx('supervisor', path, params, body), mcp: MCP_STATES_ONLY } as Ctx));
  const answer = () => hers('POST', '/api/sessions/w1/answer', ['w1'], { choice: 1 });
  const keys = () => hers('POST', '/api/sessions/w1/keys', ['w1'], { keys: ['enter'] });
  ask('t1');
  assert.deepEqual([await hers('GET', '/api/cards/c1', ['c1']), await hers('GET', '/api/cards', [])], ['typed', 'typed']);
  for (const yes of [answer, keys]) assert.match(await yes(), /^409: Read what it asks with fleet_last_message first/);
  assert.deepEqual(sent, [], 'nothing reached the node');
  assert.equal(await hers('GET', '/api/sessions/w1/asks', ['w1']), 'typed');
  assert.equal(await answer(), 'typed', 'the read alone opens it');
  // A note is on its way into the session, which asks nothing yet; a question comes while her keys wait for it.
  Object.assign(g.hub.sessions.get('w1')!, { state: 'idle', pendingPermission: undefined });
  let noteIn = (): void => {};
  g.hub.telling.set('w1', new Promise<void>((done) => { noteIn = done; }));
  const waiting = keys();
  ask('t2');
  noteIn();
  assert.match(await waiting, /^409: Read what it asks with fleet_last_message first/);
  assert.deepEqual(sent, [['answer', 1]], 'her keys never went in');
});

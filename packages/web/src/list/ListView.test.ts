// The list: what needs the owner first, in its own words. Its last events: what comes from outside and only waits for Lysica takes no place there; what she decided does. Each says
// whose session it was in, but what she did in her own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { commands } from '../commander.testkit.ts';
import { wsManager } from '../data/index.ts';
import { parseRoute, taskPath, whenText } from '../kit/index.ts';
import { answered, brought, draw, hub, newPage, put } from '../page.testkit.ts';
import { ListView } from './index.ts';

/** What the hub sends the page. */
let says = (_: object): void => undefined;
put('WebSocket', class {
  onmessage = (_: { data: string }) => undefined as void;
  constructor() { says = (msg) => { this.onmessage({ data: JSON.stringify(msg) }); }; }
  close() { /* closed */ }
});

test('what needs the owner is first, whatever it does besides, and says what it wants; then what works, then the rest, the newest first', async () => {
  newPage();
  hub.set('/api/tasks', () => ({ tasks: [] }));
  const at = (m: number) => `2026-01-01T00:0${m}:00Z`;
  const s = (id: string, state: string, minute: number, more: object = {}) => ({ id, name: id, role: 'worker', state, nodeId: 'n', accountId: 'a', cwd: `/w/${id}`, updatedAt: at(minute), createdAt: at(0), lastMessage: `${id} has finished`, ...more });
  const sessions = [s('rests', 'idle', 9), s('works', 'busy', 1), s('told', 'idle', 0), s('away', 'busy', 8, { nodeId: 'gone' }), s('card', 'idle', 2), s('asks', 'awaiting-permission', 0, { pendingPermission: { tool: 'Bash', summary: 'npm test' } }), s('older', 'idle', 3)];
  const card = { id: 'c', what: 'Publish it?', why: 'It is ready.', undo: 'One click.', recommend: 'a', options: [{ id: 'a', label: 'Publish', cost: 'nothing' }, { id: 'b', label: 'Wait', cost: 'nothing' }],
    asker: { kind: 'session', name: 'card', sessionId: 'card', nodeId: 'n' }, by: 'human', createdAt: at(0), until: at(9), state: 'open' };
  wsManager.start();
  await act(async () => says({ t: 'fleet', nodes: [{ id: 'n', name: 'desk', online: true, sessions: [], roots: [] }, { id: 'gone', name: 'far', online: false, sessions: [], roots: [] }], accounts: [], sessions, suggestions: [{ id: 1, sessionId: 'told', text: 'go on', status: 'pending', createdAt: at(1) }], hub: null, events: [] }));
  await act(async () => says({ t: 'cards', cards: [card] }));
  const p = await draw(createElement(ListView));
  const list = p.text('list-view') ?? '';
  assert.deepEqual(sessions.map((x) => x.id).sort((a, b) => list.indexOf(a) - list.indexOf(b)), ['asks', 'card', 'told', 'works', 'away', 'rests', 'older']);
  const row = (id: string) => p.text(`session-row-${id}`) ?? '';
  for (const [id, wants] of [['asks', 'Wants to use Bash: npm test'], ['card', 'Asks you: Publish it?'], ['told', '1 suggestion from Lysica waiting']]) {
    assert.ok(row(id).includes(wants), row(id));
    assert.ok(!row(id).includes('has finished'), 'the last answer gives way to it');
  }
  assert.match(row('rests'), /idle.*rests has finished/s);
  await p.close();
  wsManager.stop();
});

test('a terminal is previewed once there is something to see there: not Claude Code\'s start screen of a session nothing was ever asked of', async () => {
  newPage();
  hub.set('/api/tasks', () => ({ tasks: [] }));
  const s = (id: string, more: object) => ({ id, name: id, role: 'worker', state: 'idle', nodeId: 'n', accountId: 'a', cwd: '/w', updatedAt: '2026-01-01T00:00:00Z', createdAt: '2026-01-01T00:00:00Z', lastPrompt: null, lastMessage: null, preview: `screen of ${id}`, ...more });
  const shown = { asked: { lastPrompt: 'Count them' }, answered: { lastMessage: 'Four' }, works: { state: 'busy' }, gate: { state: 'gate', gate: 'trust' }, held: { firstPrompt: { text: 'Count them', why: 'it was not taken' } } };
  wsManager.start();
  await act(async () => says({ t: 'fleet', nodes: [{ id: 'n', name: 'desk', online: true, sessions: [], roots: [] }], accounts: [], suggestions: [], hub: null, events: [], sessions: [s('new', {}), ...Object.entries(shown).map(([id, more]) => s(id, more))] }));
  const p = await draw(createElement(ListView));
  const list = p.text('list-view')!;
  assert.deepEqual(['new', ...Object.keys(shown)].filter((id) => list.includes(`screen of ${id}`)), Object.keys(shown));
  assert.match(p.text('session-row-new')!, /^newidle/, 'its row says what it is');
  await p.close();
  wsManager.stop();
});

test('a burst of events from outside pushes nothing out of the last events; a decision about one is there', async () => {
  newPage();
  hub.set('/api/tasks', () => ({ tasks: [] }));
  const event = (id: number, kind: string) => ({ id, at: '2026-01-01T00:00:00Z', kind, actor: 'system', sessionId: null, data: { event: id, source: 'webhook.ci' } });
  const burst = Array.from({ length: 20 }, (_, i) => event(i + 2, 'event.kept'));
  wsManager.start();
  await act(async () => says({ t: 'fleet', nodes: [], accounts: [], sessions: [], suggestions: [], hub: null, events: [event(1, 'audit.event.triage'), ...burst] }));
  const p = await draw(createElement(ListView));
  const list = p.text('list-view') ?? '';
  assert.match(list, /Decided about something from outside/);
  assert.doesNotMatch(list, /Something from outside waits/);
  const at = '2026-01-01T00:00:00Z';
  assert.equal(p.text(new Date(at).toLocaleString()), whenText(at), 'when, as the owner would say it, over the exact moment');
  await p.close();
  wsManager.stop();
});

test('a first prompt that went in takes no place in the last events; one that nobody knows to be in does', async () => {
  newPage();
  hub.set('/api/tasks', () => ({ tasks: [] }));
  const first = (id: number, accepted: boolean) => ({ id, at: '2026-01-01T00:00:00Z', kind: 'session.initial-prompt', actor: 'system', data: { accepted } });
  wsManager.start();
  await act(async () => says({ t: 'fleet', nodes: [], accounts: [], sessions: [], suggestions: [], hub: null, events: [first(1, true), first(2, false)] }));
  const p = await draw(createElement(ListView));
  const shown = p.text('list-view')!;
  assert.deepEqual([shown.includes('First prompt sent'), shown.includes('First prompt was typed, but nothing says that Claude has it')], [false, true]);
  await p.close();
  wsManager.stop();
});

test('what she did in her own session names her once; in a worker\'s that is called as she is now, or Lysica, both names stand', async () => {
  newPage();
  hub.set('/api/tasks', () => ({ tasks: [] }));
  const session = (id: string, name: string, role = 'worker') => ({ id, name, role, state: 'exited', nodeId: 'n', accountId: 'a', cwd: '/w', updatedAt: '' });
  const sessions = [session('her', 'Lysica', 'supervisor'), session('w1', 'Lysica'), session('w2', 'Aurora')];
  const events = sessions.map((s, i) => ({ id: i + 1, at: '2026-01-01T00:00:00Z', kind: 'audit.kill', actor: 'supervisor', sessionId: s.id, data: {} }));
  const rows = async () => {
    wsManager.start();
    await act(async () => says({ t: 'fleet', nodes: [], accounts: [], sessions, suggestions: [], hub: null, events }));
    const p = await draw(createElement(ListView));
    // Each line ends with when it was.
    const said = (p.text('list-view') ?? '').split(whenText('2026-01-01T00:00:00Z')).filter((l) => l.includes('Stopped a session')).map((l) => l.split('Stopped a session')[1]);
    await p.close();
    wsManager.stop();
    return said;
  };
  assert.deepEqual(await rows(), ['AuroraLysica', 'LysicaLysica', 'Lysica'], 'the newest first');
  await commands('aurora');
  try { assert.deepEqual(await rows(), ['AuroraAurora', 'LysicaAurora', 'Aurora']); } finally { await commands('lysica'); }
});

test('A-25 AC-5: a task that ended has its row until the owner has seen that, solved and not solved in two shapes, with nothing due any more', async () => {
  newPage();
  const at = new Date(Date.now()).toISOString(), task = (id: number, status: string, reason: string | null) => ({ id, objective: `Task ${id}`, status, reason, done: { kind: 'file', path: 'out.md' }, sessionId: null, nodeId: 'n', cwd: '/w', attempts: 2, maxAttempts: 2, deadlineAt: at, updatedAt: at, finishedAt: at });
  hub.set('/api/tasks', (_, q) => ({ tasks: q.get('unseen') === '1' ? [task(4, 'solved', null), task(5, 'residual', 'check_failed')] : [] }));
  wsManager.start();
  await act(async () => says({ t: 'fleet', nodes: [], accounts: [], sessions: [], suggestions: [], hub: null, events: [] }));
  const p = await draw(createElement(ListView));
  await answered();
  const [solved, not] = p.text('tasks-panel')!.split('Task 5');
  assert.match(solved, /Task 4solved.*try 2\/2 · ended just now$/);
  assert.match(not, /^ended unsolved.*try 2\/2 · ended just now · the check kept failing$/);
  assert.equal(p.with('tasks-panel', 'data-unsolved'), 1, 'in the shape of its own (mission/ended.test.ts)');
  await p.close();
  wsManager.stop();
});

test('A-25 AC-5: opened from the card of a task that ended, the list has its row in sight with why, also once the owner has seen it; and only then', async () => {
  const at = new Date(0).toISOString(), task = (id: number, status: string, reason: string | null) => ({ id, objective: `Task ${id}`, status, reason, done: { kind: 'file', path: 'out.md' }, sessionId: null, nodeId: 'n', cwd: '/w', attempts: 2, maxAttempts: 2, deadlineAt: at, updatedAt: at, finishedAt: at });
  const rows = async (props: { task?: number }, toSee: object[]) => {
    newPage();
    hub.set('/api/tasks', () => ({ tasks: toSee }));
    hub.set('/api/tasks/5', () => task(5, 'residual', 'check_failed'));
    wsManager.start();
    await act(async () => says({ t: 'fleet', nodes: [], accounts: [], sessions: [], suggestions: [], hub: null, events: [] }));
    const p = await draw(createElement(ListView, props));
    await answered();
    const r = [p.text('tasks-panel')?.match(/Task \d|the check kept failing/g) ?? [], brought.map((x) => x.match(/Task \d/)?.[0])];
    await p.close();
    wsManager.stop();
    return r;
  };
  assert.deepEqual(await rows({ task: 5 }, []), [['Task 5', 'the check kept failing'], ['Task 5']]);
  assert.deepEqual(await rows({ task: 5 }, [task(4, 'solved', null), task(5, 'residual', 'check_failed')]), [['Task 4', 'Task 5', 'the check kept failing'], ['Task 5']], 'once');
  assert.deepEqual(await rows({}, []), [[], []]);
  assert.deepEqual([taskPath(5), '/list', '/list/x'].map((p) => parseRoute(`#${p}`)), [{ name: 'list', task: 5 }, { name: 'list' }, { name: 'list' }]);
});

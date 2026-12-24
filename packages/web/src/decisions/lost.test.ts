// The tray when no reply came to an answer (data/answer.ts): it is said to have failed only where its question is still asked, and it is not given twice.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { AccountInfo, DecisionCard, SessionInfo, TaskInfo } from '@fleet/protocol';
import { ui, wsManager as store } from '../data/index.ts';
import { calls, draw, hub, hubSocket, newPage, sentTwice, wait } from '../page.testkit.ts';
import { Decisions, type PluginActs } from './index.ts';
import { decide } from './decide.testkit.ts';

const session = (name: string, asks: string | null, at = '2026-01-01T00:00:01Z') => ({
  id: name, name, nodeId: 'n', role: 'worker', cwd: '/w', createdAt: '2026-01-01T00:00:00Z', stateAt: at, state: asks ? 'awaiting-permission' : 'busy', pendingPermission: asks ? { tool: 'Bash', summary: asks, at } : null,
}) as unknown as SessionInfo;
const acts: PluginActs = { press: async () => undefined, mend: async () => undefined, openLink: () => undefined };
/** One that is used up, and one that a session of its can move to. */
const accounts = [['a', 'depleted'], ['b', 'ready']].map(([id, status]) => ({ id, name: id, nodeId: 'n', status })) as AccountInfo[];
/** As Mission draws it: there for as long as no panel covers the canvas. */
const tray = (sheet: boolean, ...sessions: SessionInfo[]) => {
  const items = decide({ online: new Set(['n']), sessions, suggestions: new Map(), tasks: [], accounts });
  return createElement(Decisions, { items, count: items.length, lost: false, greeted: true, returns: 0, sheet, open: !sheet, onOpen: () => undefined, plugins: acts });
};
beforeEach(newPage);

test('an answer whose reply was lost: a card that goes was answered and nothing is said; one still asked after the hub is back says so, and takes an answer again', async () => {
  const socket = hubSocket();
  await wait(10);
  store.start();
  const s = session('api', 'npm test');
  const p = await draw(tray(true, s));
  const said = () => ui.get().toasts.filter((x) => /did not go through/.test(x.title)), before = said().length;
  const nodes = [{ id: 'n', online: true }];
  try {
    await socket.opens({ nodes, sessions: [s] });
    for (const counted of [true, false]) {
      await wait(1000);
      hub.set('/api/sessions/api/answer', () => { throw new TypeError('Failed to fetch'); });
      const n = calls.length;
      await p.tap('quick-approve');
      await socket.gone();
      await wait(1000);
      assert.equal(calls.length > n, true);
      assert.equal(said().length, before, 'not known yet, so not said');
      await p.tap('quick-approve');
      assert.equal(calls.filter((c) => c.path.endsWith('/answer')).length, counted ? 1 : 2, 'nor given twice');
      const next = session('api', 'npm run build', '2026-01-01T00:00:09Z');
      await socket.opens({ nodes, sessions: [counted ? session('api', null) : next] });
      if (counted) await p.show(tray(true));
      await wait(7000);
      assert.equal(said().length, counted ? before : before + 1);
      if (counted) { await socket.says({ t: 'session', session: next }); await p.show(tray(true, next)); }
    }
    assert.match(said().at(-1)?.body ?? '', /still asked: answer again/);
    hub.clear();
    await p.tap('quick-approve');
    assert.equal(calls.filter((c) => c.path.endsWith('/answer')).length, 3);
  } finally { store.stop(); await p.close(); }
});

test('an answer that never arrived as the hub died is said to be that, though its card left the tray with its computer, or under a panel; one that counted is not', async () => {
  const socket = hubSocket(), s = session('api', 'npm test');
  const said = () => ui.get().toasts.filter((x) => /did not go through/.test(x.title)).map((x) => x.body);
  await wait(10);
  store.start();
  try {
    for (const [counted, panel] of [[false, false], [false, true], [true, false], [true, true]]) {
      for (const x of ui.get().toasts) ui.dismiss(x.id);
      const p = await draw(tray(true, s)), at = `${counted ? 'counted' : 'never arrived'}${panel ? ', a panel over the tray' : ''}`;
      await socket.opens({ nodes: [{ id: 'n', online: true }], sessions: [s] });
      await wait(1000);
      hub.set('/api/sessions/api/answer', () => { throw new TypeError('Failed to fetch'); });
      await p.tap('quick-approve');
      await socket.gone();
      if (panel) await p.close();
      await wait(1100);
      // It lists what it had: the session with what it asked, without what may not be written down, and its computer away.
      await socket.opens({ nodes: [{ id: 'n', online: false }], sessions: [{ ...s, pendingPermission: { ...s.pendingPermission!, summary: 'npm …' } }] });
      if (!panel) await p.show(tray(true));
      await wait(10_000);
      assert.deepEqual(said(), [], `${at}: nobody can tell`);
      await socket.says({ t: 'node', node: { id: 'n', online: true } });
      await wait(500);
      await socket.says({ t: 'session', session: counted ? session('api', null) : s });
      if (!panel) await p.show(counted ? tray(true) : tray(true, s));
      await wait(8000);
      assert.deepEqual(said(), counted ? [] : ['No answer came back, and it is still asked: answer again.'], at);
      if (!panel) await p.close();
    }
  } finally { store.stop(); }
});

test('an answer that the browser sent twice, for its line was cut before any reply, counted: nothing says that it did not go through, and each has a mark of its own', async () => {
  const task = { id: 7, objective: 'the shop is open', status: 'suspended', cwd: '/w', nodeId: 'n', attempts: 1, maxAttempts: 2, updatedAt: '2026-01-01T00:00:00Z' } as unknown as TaskInfo;
  for (const [button, path, over] of [['quick-approve', 'sessions/api/answer', {}], ['quick-deny', 'sessions/api/answer', {}], ['quick-trust', 'sessions/api/trust', { state: 'gate', gate: 'trust' }], ['quick-handoff', 'sessions/api/handoff', { state: 'limited' }], ['task-confirm', 'tasks/7/confirm', null], ['task-reject', 'tasks/7/confirm', null]] as const) {
    newPage();
    const s = { ...session('api', path.endsWith('answer') ? 'npm test' : null), accountId: 'a', ...over } as SessionInfo;
    const all = decide({ online: new Set(['n']), sessions: over ? [s] : [], suggestions: new Map(), tasks: over ? [] : [task], accounts });
    const p = await draw(createElement(Decisions, { items: all, count: all.length, lost: false, greeted: true, returns: 0, sheet: false, open: true, onOpen: () => undefined, plugins: acts }));
    sentTwice(`/api/${path}`);
    await wait(1000);
    await p.tap(button);
    await wait(8000);
    await p.tap(button);
    await wait(100);
    const marks = calls.filter((c) => c.path === `/api/${path}`).map((c) => c.body.mark);
    assert.deepEqual([ui.get().toasts.filter((x) => x.tone !== 'ok').map((x) => x.body), marks.length, new Set(marks).size], [[], 2, 2], button);
    await p.close();
  }
});

test('an answer to a decision card or a task whose reply was lost: the hub says whether it is still asked', async () => {
  const socket = hubSocket();
  const card = { id: 'c1', what: 'Put it online?', why: 'Its tests pass.', recommend: 'now', undo: 'One click.', options: [{ id: 'now', label: 'Now', cost: 'a minute' }, { id: 'later', label: 'Later', cost: 'nothing' }],
    asker: { kind: 'session', name: 'builder', sessionId: 'builder', nodeId: 'n' }, by: 'human', createdAt: '2026-01-01T00:00:00Z', until: '2026-01-08T00:00:00Z', state: 'open' } as DecisionCard;
  const task = { id: 7, objective: 'the shop is open', status: 'suspended', cwd: '/w', nodeId: 'n', attempts: 1, maxAttempts: 2, updatedAt: '2026-01-01T00:00:00Z' } as unknown as TaskInfo;
  const said = () => ui.get().toasts.filter((x) => /did not go through/.test(x.title)).length;
  await wait(10);
  store.start();
  const lost = () => { throw new TypeError('Failed to fetch'); };
  hub.set('/api/cards/c1/answer', lost);
  hub.set('/api/tasks/7/confirm', lost);
  try {
    for (const counted of [true, false]) for (const [button, items] of [['card-option-now', { cards: [card], tasks: [] }], ['task-confirm', { cards: [], tasks: [task] }]] as const) {
      for (const x of ui.get().toasts) ui.dismiss(x.id);
      const all = decide({ online: new Set(['n']), sessions: [], suggestions: new Map(), cards: [...items.cards], tasks: [...items.tasks] });
      const p = await draw(createElement(Decisions, { items: all, count: all.length, lost: false, greeted: true, returns: 0, sheet: false, open: true, onOpen: () => undefined, plugins: acts }));
      await socket.opens({});
      await socket.says({ t: 'cards', cards: [card] });
      await wait(1000);
      await p.tap(button);
      await socket.gone();
      await wait(1100);
      hub.set('/api/tasks/7', () => ({ ...task, status: counted ? 'solved' : 'suspended' }));
      await socket.opens({});
      await socket.says({ t: 'cards', cards: counted ? [] : [card] });
      await wait(8000);
      assert.equal(said(), counted ? 0 : 1, `${button}, ${counted}`);
      await p.close();
    }
  } finally { store.stop(); }
});

test('how long an answer without a reply has to count is what it takes: a folder\'s yes as long as its computer refuses a second one, a move to another account until Claude Code has started anew', async () => {
  for (const [button, path, over, ms] of [['quick-approve', 'answer', {}, 6000], ['quick-trust', 'trust', { state: 'gate', gate: 'trust' }, 7000], ['quick-handoff', 'handoff', { state: 'limited' }, 20_000]] as const) {
    for (const x of ui.get().toasts) ui.dismiss(x.id);
    newPage();
    const socket = hubSocket(), s = { ...session('api', button === 'quick-approve' ? 'npm test' : null), accountId: 'a', ...over } as SessionInfo, said = () => ui.get().toasts.map((x) => x.title);
    await wait(10);
    store.start();
    const p = await draw(tray(false, s));
    try {
      await socket.opens({ nodes: [{ id: 'n', online: true }], sessions: [s] });
      await wait(1000);
      hub.set(`/api/sessions/api/${path}`, () => { throw new TypeError('Failed to fetch'); });
      await p.tap(button);
      await wait(ms - 500);
      assert.deepEqual([said(), calls.filter((c) => c.path.endsWith(path)).length], [[], 1], button);
      await wait(1500);
      assert.deepEqual(said(), ['Your answer did not go through'], button);
    } finally { store.stop(); await p.close(); }
  }
});

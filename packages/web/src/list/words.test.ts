// The list with another commander: a task's reason Fleet does not know is shown as it came, the word "Lysica" in it is
// not hers to rename (UX.md: a yes shows what it allows as it is); her session's chip says the name she goes by.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { TaskInfo } from '@fleet/protocol';
import { wsManager } from '../data/index.ts';
import { draw, hub, newPage, put } from '../page.testkit.ts';
import { commands } from '../commander.testkit.ts';
import { ListView } from './index.ts';
import { TasksPanel } from './Tasks.tsx';

let says = (_: object): void => undefined;
put('WebSocket', class {
  onmessage = (_: { data: string }) => undefined as void;
  constructor() { says = (msg) => { this.onmessage({ data: JSON.stringify(msg) }); }; }
  close() { /* closed */ }
});

beforeEach(async () => { newPage(); await commands('aurora'); });
afterEach(() => commands('lysica'));

const task = (id: number, reason: string) => ({ id, objective: `Task ${id}`, status: 'queued', reason, done: { kind: 'owner' }, sessionId: null, nodeId: 'n', cwd: '/w', attempts: 1, maxAttempts: 3,
  deadlineAt: '2026-01-02T00:00:00Z', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }) as unknown as TaskInfo;

test('a task\'s reason: Fleet\'s own says her name, one it does not know keeps its words', async () => {
  const p = await draw(createElement(TasksPanel, { tasks: [task(1, 'Lysica\'s notes are locked'), task(2, 'supervisor_budget')], online: new Set(['n']) }));
  const shown = p.text('tasks-panel') ?? '';
  assert.ok(shown.includes('Lysica\'s notes are locked'), shown);
  assert.ok(shown.includes('Aurora\'s budget has no worker free'), shown);
  await p.close();
});

test('an event of her session carries her name on its chip; a session named with the word Lysica keeps its own', async () => {
  hub.set('/api/tasks', () => ({ tasks: [] }));
  const session = (id: string, name: string, role: string) => ({ id, name, role, nodeId: 'n', state: 'idle', cwd: `/w/${id}`, createdAt: '2026-01-01T00:00:00Z' });
  const event = (id: number, sessionId: string) => ({ id, at: '2026-01-01T00:00:00Z', kind: 'audit.prompt', actor: 'human', sessionId, data: {} });
  wsManager.start();
  await act(async () => says({ t: 'fleet', nodes: [], accounts: [], sessions: [session('her', 'Lysica', 'supervisor'), session('notes', 'Lysica-notes', 'worker')], suggestions: [], hub: null, events: [event(1, 'her'), event(2, 'notes')] }));
  const p = await draw(createElement(ListView));
  const list = p.text('list-view') ?? '';
  assert.match(list, /Aurora/, list);
  assert.match(list, /Lysica-notes/, list);
  await p.close();
  wsManager.stop();
});

// The list of tasks shows a reason Fleet does not know as it came, with another commander too: the word "Lysica" in it is
// not hers to rename (UX.md: a yes shows what it allows as it is).
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { TaskInfo } from '@fleet/protocol';
import { draw, newPage } from '../page.testkit.ts';
import { commands } from '../commander.testkit.ts';
import { TasksPanel } from './Tasks.tsx';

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

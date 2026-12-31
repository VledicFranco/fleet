// Fleet's own words on a map card say the commander's name and follow a switch; what the card quotes keeps its words, the
// word "Lysica" in them too (UX.md: a yes shows what it allows as it is).
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { SessionInfo, TaskInfo } from '@fleet/protocol';
import { draw, newPage, withoutStylesheets } from '../page.testkit.ts';
import { commands } from '../commander.testkit.ts';
import type { Card } from './scene.ts';

// The cards import the plugins' views, and with them their stylesheets: imported once those are empty modules.
withoutStylesheets();
const { CardView } = await import('./cards.tsx');

beforeEach(async () => { newPage(); await commands('aurora'); });
afterEach(() => commands('lysica'));

const REASON = 'Lysica\'s notes are locked';
const session = { id: 's1', name: 'notes', nodeId: 'n', role: 'worker', state: 'idle', cwd: '/w/notes', createdAt: '2026-01-01T00:00:00Z', lastMessage: 'done' } as unknown as SessionInfo;
const task = { id: 7, objective: 'Tidy the notes', status: 'queued', reason: REASON, sessionId: null, nodeId: 'n', cwd: '/w', attempts: 1, maxAttempts: 3,
  deadlineAt: '2026-01-02T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' } as unknown as TaskInfo;

test('a task card shows a reason Fleet does not know as it came', async () => {
  const card: Card = { id: 't:7', rows: 1, tone: 'working', kind: 'task', task, domain: null };
  const p = await draw(createElement(CardView, { card }));
  const shown = p.text('task-card') ?? '';
  assert.ok(shown.includes(REASON), `«${REASON}» in «${shown}»`);
  assert.doesNotMatch(shown, /Aurora/);
  await p.close();
});

test('a session card\'s flag says whose suggestions wait, and follows a switch though the card did not change', async () => {
  const card: Card = { id: 's:s1', rows: 1, tone: 'needs-you', kind: 'session', session, account: 'main', suggestions: 1, task: null, domain: null, asks: null, answerWaits: null };
  const p = await draw(createElement(CardView, { card }));
  assert.equal(p.props('suggestion-count').title, 'Aurora\'s suggestions waiting');
  assert.equal(p.text('last-message'), '1 suggestion from Aurora waiting');
  await act(() => commands('lysica'));
  assert.equal(p.props('suggestion-count').title, 'Lysica\'s suggestions waiting');
  assert.equal(p.text('last-message'), '1 suggestion from Lysica waiting');
  await p.close();
});

test('a session card shows what the session asks as it is', async () => {
  const asks = { ...session, state: 'awaiting-permission', pendingPermission: { tool: 'Write', summary: 'create Lysica-notes.txt' } } as SessionInfo;
  const card: Card = { id: 's:s1', rows: 1, tone: 'needs-you', kind: 'session', session: asks, account: 'main', suggestions: 0, task: null, domain: null, asks: null, answerWaits: null };
  const p = await draw(createElement(CardView, { card }));
  assert.equal(p.text('last-message'), 'Wants to use Write: create Lysica-notes.txt');
  await p.close();
});

// Decision cards: what waits for the owner, in which order, with which answers. Pure.
import test from 'node:test';
import assert from 'node:assert/strict';
import type { NodeInfo, SessionInfo, TaskInfo } from '@fleet/protocol';
import { decisions } from './decide.ts';

const session = (name: string, state: SessionInfo['state'], more: Partial<SessionInfo> = {}): SessionInfo => ({
  id: `id-${name}`, name, nodeId: 'n', accountId: 'a', role: 'worker', state, cwd: `/repos/${name}`, updatedAt: '2026-01-01T00:00:00Z', ...more,
} as unknown as SessionInfo);
const task = (id: number, status: TaskInfo['status'], sessionId: string | null = null): TaskInfo => ({
  id, objective: `objective ${id}`, status, sessionId, cwd: '/home/me/notes', attempts: 1, maxAttempts: 3, updatedAt: '2026-01-01T00:00:00Z',
} as unknown as TaskInfo);

test('decisions: one card per thing that waits, blocked agents first, each answer named by its outcome', () => {
  const perm = { tool: 'Write', summary: 'quick.txt' } as SessionInfo['pendingPermission'];
  const out = decisions(
    [session('idle', 'idle'), session('nudge', 'idle'), session('trust', 'gate', { gate: 'trust' }), session('out', 'limited'),
      session('ask', 'awaiting-permission', { pendingPermission: perm }), session('setup', 'gate', { gate: 'other' })],
    new Map([['id-nudge', 2]]),
    [task(1, 'working'), task(2, 'suspended', 'id-idle'), task(3, 'suspended')],
  );
  assert.deepEqual(out.map((d) => [d.kind, d.who]), [
    ['permission', 'ask'], ['limited', 'out'], ['trust', 'trust'], ['gate', 'setup'], ['task', 'Task'], ['task', 'Task'], ['suggestion', 'nudge'],
  ]);
  const answers = (kind: string, n = 0) => out.filter((d) => d.kind === kind)[n].options.map((o) => o.answer);
  assert.deepEqual(answers('permission'), ['approve', 'deny', 'open']);
  assert.deepEqual(answers('limited'), ['handoff', 'open']);
  assert.deepEqual(answers('trust'), ['trust', 'open']);
  assert.deepEqual(answers('gate'), ['open'], 'a setup screen can only be answered in the session');
  assert.deepEqual(answers('suggestion'), ['open']);
  assert.deepEqual(answers('task', 0), ['confirm', 'reject', 'open'], 'a task with a worker offers it');
  assert.deepEqual(answers('task', 1), ['confirm', 'reject']);
  assert.match(out[0].what, /Write: quick\.txt/);
  // Every card that can be answered in place says what the answers do; the others have exactly one primary answer.
  for (const d of out) {
    assert.equal(d.options.filter((o) => o.primary).length, 1, `${d.kind} has one recommended answer`);
    assert.equal(d.effect === null, d.options.length === 1 && d.options[0].answer === 'open');
    assert.ok(d.options.every((o) => !/^(yes|no|ok)$/i.test(o.label)));
  }
  assert.equal(out[0].testId, 'need-ask');
  assert.match(out.find((d) => d.kind === 'task')!.effect!, /^In ~\/notes, try 1\/3\. /);
});

test('decisions: a computer whose Claude Code is blocked comes first, with the reason and what to do; offline it waits', () => {
  const computer = (name: string, more: Partial<NodeInfo>) => ({ id: `id-${name}`, name, online: true, lastSeen: '2026-01-01T00:00:00Z', ...more } as unknown as NodeInfo);
  const why = 'Claude Code 3.0.0 is blocked: set FLEET_CLAUDE_MAJORS=3';
  const out = decisions([session('out', 'limited')], new Map(), [], [computer('fine', { claudeBlocked: null }), computer('old-node', {}), computer('mac', { claudeBlocked: why }), computer('away', { claudeBlocked: why, online: false })]);
  assert.deepEqual(out.map((d) => [d.kind, d.who, d.options.length]), [['computer', 'mac', 0], ['limited', 'out', 2]]);
  assert.equal(out[0].effect, why);
});

test('decisions: nothing waits, no cards; a login session at its own gate is not a decision', () => {
  assert.deepEqual(decisions([session('idle', 'idle'), session('busy', 'busy'), session('login', 'gate', { role: 'login', gate: 'login' })], new Map(), [task(1, 'working')]), []);
});

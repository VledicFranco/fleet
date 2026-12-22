// A session's own git worktree in the page (N-7, ADR-025): New session never falls back to the shared folder, Remove
// always says what became of the copy, a kept one with why and where, and the timeline says it again in plain words, a
// copy that stays or a removal that failed in a warning's tone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FleetEvent, WorktreeFate } from '@fleet/protocol';
import { ui } from '../data/index.ts';
import { calls, hub, newPage } from '../page.testkit.ts';
import { eventDetail, eventText, eventTone } from './events.ts';
import { forgetSession, removeTitle, worktreeProblem, worktreeToast } from './worktree.ts';

const at = { path: '/w/repo/.claude/worktrees/fix-1a2b3c4d', branch: 'fleet/fix-1a2b3c4d' };
const fate = (over: Partial<WorktreeFate>): WorktreeFate => ({ ...at, fate: 'kept', ...over });

test('N-7 AC-3: Remove says when its copy stays, and why', () => {
  assert.deepEqual(worktreeToast(fate({ reason: 'it has 1 change not committed and 2 new files' })), {
    tone: 'warn', title: 'Its separate copy stays', body: `It is in ${at.path}, on ${at.branch}. It has 1 change not committed and 2 new files.`,
  });
  const byHand = `git worktree remove ${at.path}`;
  assert.deepEqual(worktreeToast(fate({ reason: `Fleet could not confirm that the work on ${at.branch} reached main; once it has, remove it by hand: ${byHand}` })), {
    tone: 'warn', title: 'Its separate copy stays', body: `It is in ${at.path}, on ${at.branch}. Fleet could not confirm that the work on ${at.branch} reached main; once it has, remove it by hand: ${byHand}`,
  }, 'a branch keeps its spelling, and a command to copy gets no full stop');
  const rebuilt = 'Folders that git ignores and one command rebuilds (node_modules, dist and the like) go too, with anything put in them by hand.';
  // Decided, not done: git may still keep it, or its branch, so the toast promises neither and points to the timeline.
  assert.deepEqual(worktreeToast(fate({ fate: 'removing' })), { tone: 'ok', title: 'Removing its separate copy too', body: `Git shows nothing uncommitted in it, and its commits are in the main checkout's history. ${rebuilt} The timeline says once it is gone, or why it stays.` });
  assert.equal(worktreeToast(fate({ fate: 'removing', reason: `its branch ${at.branch} stays: its changes reached main by a squash or a rebase` }))?.body,
    `Git shows nothing uncommitted in it. Its branch ${at.branch} stays: its changes reached main by a squash or a rebase. ${rebuilt} The timeline says once it is gone, or why it stays.`, 'a squash: its commits are in no history, and what stays is said');
  assert.doesNotMatch(worktreeToast(fate({ fate: 'removing', reason: `its branch ${at.branch} stays: the main checkout is on a detached HEAD, so no other branch is known to hold its commits` }))?.body ?? '', /would be lost|history/, 'nor is a branch claimed to hold them');
  assert.deepEqual(worktreeToast(fate({ fate: 'removed', reason: `its folder was already gone; its branch ${at.branch} stays` })), { tone: 'info', title: 'Its separate copy is gone', body: `It was in ${at.path}, on ${at.branch}. Its folder was already gone; its branch ${at.branch} stays.` });
  assert.deepEqual(worktreeToast(fate({ fate: 'partly', reason: 'git removed part of it and gave up' })), { tone: 'warn', title: 'Part of its separate copy stays', body: `What is left is in ${at.path}. Git removed part of it and gave up.` });
  assert.equal(worktreeToast(fate({ reason: undefined }))?.body, `It is in ${at.path}, on ${at.branch}.`, 'kept without a reason still says where');
  assert.equal(worktreeToast(undefined), null, 'a session without one, or an older node: nothing to say');
  assert.match(removeTitle({ worktree: { ...at, base: 'a'.repeat(40), repo: '/w/repo' } }) ?? '', /^Its separate copy \(fleet\/fix-1a2b3c4d\) goes with it only when git shows nothing uncommitted in it and its work is in the main checkout's branch\. Folders that git ignores .* go too, .*by hand\. Otherwise it stays, and Fleet says where and why\.$/);
  assert.equal(removeTitle({}), undefined);
});

test('N-7 AC-3: Remove posts once, then toasts what became of its copy; a refusal is thrown for its button to show', async () => {
  newPage();
  const toasts = () => ui.get().toasts.map((t) => [t.tone, t.title]);
  const before = toasts().length;
  hub.set('/api/sessions/s%201/forget', () => ({ ok: true, worktree: fate({ reason: 'it has 3 new files' }) }));
  await forgetSession('s 1');
  assert.deepEqual(calls.map((c) => c.path), ['/api/sessions/s%201/forget']);
  assert.deepEqual(toasts().slice(before), [['warn', 'Its separate copy stays']]);
  hub.set('/api/sessions/s2/forget', () => ({ ok: true }));
  await forgetSession('s2');
  assert.equal(toasts().length, before + 1, 'no worktree: nothing more to say');
  hub.set('/api/sessions/s3/forget', () => { throw new Error('session is still running; kill it first'); });
  await assert.rejects(forgetSession('s3'), /still running/);
  assert.equal(toasts().length, before + 1, 'the refusal is the caller\'s to show, once');
});

test('N-7 AC-1: New session: a worktree asked for on a computer that cannot make one stops the start; it never means the shared folder', () => {
  assert.match(worktreeProblem(true, { name: 'mini' }) ?? '', /^The Fleet on mini is too old/);
  // A node that understands worktrees but whose git cannot make one says why, before the start: never after it.
  assert.equal(worktreeProblem(true, { name: 'mini', worktrees: false, worktreesRefusal: 'git is not installed on this computer' }),
    'mini cannot make a separate copy of the repository: git is not installed on this computer. Switch that off, or fix git there.');
  assert.equal(worktreeProblem(true, { name: 'mini', worktrees: true }), null);
  assert.equal(worktreeProblem(false, { name: 'mini' }), null);
  assert.equal(worktreeProblem(true, undefined), null, 'no computer: the dialog says that first');
});

const event = (kind: string, data: Record<string, unknown>) => ({ id: 1, at: '2026-01-01T00:00:00.000Z', kind, data, nodeId: 'n1', sessionId: 's1', accountId: null, actor: 'system' }) as FleetEvent;
const said = (e: FleetEvent) => [eventText(e), eventTone(e), eventDetail(e)];

test('N-7 AC-3: the timeline says what became of a copy in plain words, a copy that stays as a warning; a removal that failed is never read as done', () => {
  const kept = 'it has 1 change not committed';
  assert.deepEqual(said(event('session.worktree', fate({ fate: 'removed', tip: 'c'.repeat(40) }))), ['A session\'s separate copy went with it', 'ok', '']);
  assert.deepEqual(said(event('session.worktree', fate({ reason: kept }))), ['A session\'s separate copy stays', 'warn', kept]);
  assert.deepEqual(said(event('session.worktree', fate({ fate: 'partly', reason: 'git removed part of it and gave up' }))), ['Part of a session\'s separate copy stays', 'warn', 'git removed part of it and gave up']);
  assert.deepEqual(said(event('session.worktree', { path: at.path })), ['A session\'s separate copy stays', 'warn', ''], 'a fate it does not know is never read as gone');
  assert.deepEqual(said(event('audit.forget', { failed: 'node unreachable', worktree: at.path, branch: at.branch })), ['A removal did not go through', 'warn', 'node unreachable']);
  assert.deepEqual(said(event('audit.forget', { worktree: at.path, branch: at.branch })), ['Removed a session', 'plain', '']);
  assert.deepEqual(said(event('audit.kill', { failed: 'node unreachable' })), ['A stop did not go through', 'warn', 'node unreachable'], 'a failed stop now says why too');
});

test('N-7: a start in its own worktree that git refused for Lysica is on the owner\'s timeline with git\'s own line; a start that went through, as before', () => {
  const git = 'could not make a worktree in /w: fatal: a.bin: smudge filter lfs failed';
  assert.deepEqual(said(event('audit.spawn', { failed: git, worktree: true })), ['A start did not go through', 'warn', git]);
  assert.deepEqual(said(event('audit.spawn', { cwd: '/srv/shop', branch: at.branch })), ['Started a session', 'plain', '/srv/shop']);
});

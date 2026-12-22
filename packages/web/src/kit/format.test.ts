// Plain-words formatting of what a session's row and card show (kit/format.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sessionFolder } from './format.ts';

test('N-7 AC-1: a row names the repository of a session in its own worktree, and the folder of any other', () => {
  const worktree = { path: '/w/repo/.claude/worktrees/fix-1a2b3c4d', branch: 'fleet/fix-1a2b3c4d', base: 'a'.repeat(40), repo: '/w/repo' };
  assert.equal(sessionFolder({ cwd: `${worktree.path}/sub`, worktree }), 'repo');
  assert.equal(sessionFolder({ cwd: '/w/repo' }), 'repo');
  assert.equal(sessionFolder({ cwd: '/w/repo', worktree: null }), 'repo');
  assert.equal(sessionFolder({ cwd: 'C:\\w\\repo\\.claude\\worktrees\\fix-1a2b3c4d', worktree: { ...worktree, repo: 'C:\\w\\repo' } }), 'repo', 'a Windows computer\'s too');
});

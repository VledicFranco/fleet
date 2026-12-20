// The git a worktree is made with, when it fails while something it started still works: the caller hears once that is
// done, or at the limit that it may still be writing, and git's own reason either way, so nothing is cleaned up from under it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { git, GitError } from './git.ts';

/** A git that ends with code 3 at once, leaving a process that writes `mark` after `seconds`. */
const failing = (seconds: number) => ['-c', `alias.x=!echo 'fatal: no such thing' >&2; (sleep ${seconds}; echo done > mark) & exit 3`, 'x'];

test('a git that fails while its work goes on is waited for, or said to be still writing', async () => {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-git-'));
  try {
    const [a, b] = ['a', 'b'].map((n) => path.join(top, n));
    for (const d of [a, b]) { fs.mkdirSync(d); await git(d, ['init', '-q']); }
    const marked = (d: string) => fs.existsSync(path.join(d, 'mark'));
    await Promise.all([
      assert.rejects(git(a, failing(3)), (e: unknown) => e instanceof GitError && !e.running && e.message === 'fatal: no such thing' && marked(a)),
      assert.rejects(git(b, failing(8), { timeout: 1000 }), (e: unknown) => e instanceof GitError && e.running && e.message === 'fatal: no such thing' && !marked(b)),
    ]);
    while (!marked(b)) await new Promise((r) => setTimeout(r, 100)); // it ends by itself, before its folder goes
  } finally { fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});

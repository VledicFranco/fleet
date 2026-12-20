// Work somebody may have begun without claiming it: what this clone's own git knows, with no network.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const FORTNIGHT = 14 * 24 * 3600;
const REFS = ['refs/heads', 'refs/remotes/origin'];
const lines = (r) => r.stdout.split('\n').filter(Boolean);
const run = (args) => spawnSync('git', args, { cwd: import.meta.dirname, encoding: 'utf8' });
/** A git that fails is said: silence here would read as «nobody began it». */
function git(...args) {
  const r = run(args);
  if (r.status !== 0) throw new Error(`cannot read this clone's branches (git ${args[0]}): ${r.error?.message ?? r.stderr.trim()}`);
  return lines(r);
}
/** When a branch's worktree was made, in seconds: the `.git` file git writes there once. 0 with no worktree, or its folder gone. */
const madeAt = (tree) => (tree && fs.statSync(path.join(tree, '.git'), { throwIfNoEntry: false })?.mtimeMs / 1000) || 0;

/**
 * The branches a worktree has checked out (even with no commit of their own yet) or that are not merged into main, when
 * the last commit or the worktree is of the last two weeks; never the one you are on. Older ones are given up. With no
 * `origin/main` every recent one is named.
 */
export function liveBranches(now = Date.now() / 1000) {
  const [mine] = git('branch', '--show-current');
  const known = run(['for-each-ref', '--merged=origin/main', '--format=%(refname)', ...REFS]);
  const merged = new Set(known.status === 0 ? lines(known) : []);
  const live = git('for-each-ref', '--format=%(refname)%09%(committerdate:unix)%09%(worktreepath)', ...REFS).map((l) => l.split('\t'))
    .filter(([ref, at, tree]) => now - Math.max(Number(at), madeAt(tree)) < FORTNIGHT && (!merged.has(ref) || madeAt(tree)))
    .map(([ref]) => ref.replace(/^refs\/(heads|remotes\/origin)\//, ''));
  return [...new Set(live)].filter((b) => b !== mine);
}

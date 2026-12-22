// What the worktree tests share (N-7): a root holding a real repository in a temp folder, git as the tests run it, a link
// (a junction on Windows), what a removed session's worktree comes to (facts, verdict, removal), and a folder outside.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveCwd } from './cwd.ts';
import { gitEnv, type GitRun } from './git.ts';
import { addWorktree, removeWorktree, worktreeFacts, type MadeWorktree } from './worktree.ts';
import { worktreeVerdict } from './worktree-rules.ts';

export const ID = '1a2b3c4d-0000-4000-8000-000000000000';
export const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', env: { ...gitEnv(process.env), GIT_ALLOW_PROTOCOL: 'file' }, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
export const link = (target: string, at: string) => fs.symlinkSync(target, at, process.platform === 'win32' ? 'junction' : 'dir');
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type Add = (cwd?: string, name?: string, id?: string) => Promise<MadeWorktree>;

/** A root holding the repository `repo` (one commit: a.txt, sub/b.txt, a .gitignore) and `plain`, a folder in no repository. */
export async function inRoot(run: (o: { root: string; repo: string; roots: string[]; add: Add }) => Promise<void>, commit = true): Promise<void> {
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-wt-')));
  try {
    const root = path.join(top, 'root');
    const repo = path.join(root, 'repo');
    fs.mkdirSync(path.join(repo, 'sub'), { recursive: true });
    fs.mkdirSync(path.join(root, 'plain'));
    git(root, 'init', '-q', '-b', 'main', repo);
    fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
    fs.writeFileSync(path.join(repo, 'sub', 'b.txt'), 'two\n');
    fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\n.env\n');
    git(repo, 'add', '.');
    if (commit) git(repo, 'commit', '-qm', 'first');
    const add: Add = async (cwd = repo, name = 'Fix the login!', id = ID) => addWorktree({ roots: [root], cwd: await resolveCwd([root], cwd), name, id });
    await run({ root, repo, roots: [root], add });
  } finally { fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 }); }
}

export const branches = (repo: string) => git(repo, 'branch', '--format=%(refname:short)').split('\n');
export const listed = (repo: string) => git(repo, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).length;

/** What becomes of `w` once its session is removed: the facts read, the verdict, and (if it may go) the removal. */
export async function settle(roots: string[], w: MadeWorktree, o: { git?: GitRun } = {}) {
  const facts = await worktreeFacts(w.info, { roots, inside: [], alive: null });
  const verdict = worktreeVerdict(w.info, facts);
  const fate = verdict.remove ? await removeWorktree(w.info, { deleteBranch: verdict.deleteBranch, reason: verdict.reason, git: o.git }) : null;
  return { facts, verdict, fate };
}

/** A folder beside the root, out of every worktree and repository, holding `files` (relative path → text). */
export function outsideWith(root: string, name: string, files: Record<string, string>): string {
  const dir = path.join(path.dirname(root), name);
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), body);
  }
  return dir;
}

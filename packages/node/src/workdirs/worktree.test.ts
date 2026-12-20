// A session's own git worktree (N-7) against real repositories in a temp folder: where it lands, its branch and base,
// what is refused (never a silent use of the shared folder), that nothing leaves the repository or the roots, that names
// and hooks of the repository run nothing, that taking it back never loses a change, and that a checkout past its time or
// cut by the node's stop is ended with everything it started before its half-made folder is taken away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolveCwd } from './cwd.ts';
import { gitEnv } from './git.ts';
import { addWorktree, worktreeName } from './worktree.ts';

const ID = '1a2b3c4d-0000-4000-8000-000000000000';
const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8', env: gitEnv(process.env), stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const link = (target: string, at: string) => fs.symlinkSync(target, at, process.platform === 'win32' ? 'junction' : 'dir');

/** A root holding the repository `repo` (one commit: a.txt, sub/b.txt) and `plain`, a folder in no repository. */
async function inRoot(run: (o: { root: string; repo: string; roots: string[]; add: (cwd?: string, name?: string) => ReturnType<typeof addWorktree> }) => Promise<void>, commit = true): Promise<void> {
  const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-wt-')));
  try {
    const root = path.join(top, 'root');
    const repo = path.join(root, 'repo');
    fs.mkdirSync(path.join(repo, 'sub'), { recursive: true });
    fs.mkdirSync(path.join(root, 'plain'));
    git(root, 'init', '-q', '-b', 'main', repo);
    fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
    fs.writeFileSync(path.join(repo, 'sub', 'b.txt'), 'two\n');
    git(repo, 'add', '.');
    if (commit) git(repo, 'commit', '-qm', 'first');
    await run({ root, repo, roots: [root], add: (cwd = repo, name = 'Fix the login!') => addWorktree({ roots: [root], cwd: resolveCwd([root], cwd), name, id: ID }) });
  } finally { fs.rmSync(top, { recursive: true, force: true, maxRetries: 5 }); }
}

const branches = (repo: string) => git(repo, 'branch', '--format=%(refname:short)').split('\n');

test('a worktree: inside the repository, on a new branch from the last commit, invisible to git in the shared folder', () => inRoot(async ({ repo, add }) => {
  fs.writeFileSync(path.join(repo, 'a.txt'), 'uncommitted\n');
  const w = await add();
  const dir = path.join(repo, '.claude', 'worktrees', 'fix-the-login-1a2b3c4d');
  assert.equal(w.cwd, dir);
  assert.deepEqual(w.info, { path: dir, branch: 'fleet/fix-the-login-1a2b3c4d', base: git(repo, 'rev-parse', 'HEAD'), repo });
  assert.equal(git(dir, 'rev-parse', '--abbrev-ref', 'HEAD'), w.info.branch);
  assert.equal(git(dir, 'status', '--porcelain'), '');
  assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8').trim(), 'one', 'the last commit, not the uncommitted change');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'theirs\n');
  assert.equal(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8').trim(), 'uncommitted', 'the shared folder keeps its own files');
  assert.equal(git(repo, 'status', '--porcelain'), 'M a.txt', 'the worktree is no new file there');
  assert.equal(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
}));

test('a subfolder runs in the same subfolder; one that is not in the last commit is refused and leaves nothing', () => inRoot(async ({ repo, add }) => {
  fs.mkdirSync(path.join(repo, 'new'));
  await assert.rejects(add(path.join(repo, 'new')), /new\/ is not in the repository's last commit/);
  assert.deepEqual(branches(repo), ['main']);
  assert.deepEqual(fs.readdirSync(path.join(repo, '.claude', 'worktrees')), ['.gitignore']);
  const w = await add(path.join(repo, 'sub'));
  assert.equal(w.cwd, path.join(w.info.path, 'sub'));
}));

test('no repository, inside .git, a bare one, or no commit yet: refused, and nothing is made', async () => {
  await inRoot(async ({ root, repo, add }) => {
    await assert.rejects(add(path.join(root, 'plain')), /it needs a folder in a git repository/);
    await assert.rejects(add(path.join(repo, '.git')), /it needs a folder in a git repository/);
    git(root, 'clone', '-q', '--bare', repo, path.join(root, 'bare'));
    await assert.rejects(add(path.join(root, 'bare')), /it needs a folder in a git repository/);
    assert.deepEqual(fs.readdirSync(path.join(root, 'plain')), []);
  });
  await inRoot(async ({ repo, add }) => {
    await assert.rejects(add(), /no commit to start from yet/);
    assert.equal(fs.existsSync(path.join(repo, '.claude')), false);
  }, false);
});

test('a detached HEAD starts from its commit; from a linked worktree the new one lands beside it, from its commit', () => inRoot(async ({ repo, add }) => {
  const first = git(repo, 'rev-parse', 'HEAD');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'second');
  git(repo, 'checkout', '-q', '--detach', first);
  const w = await add();
  assert.equal(w.info.base, first);
  git(w.info.path, 'commit', '-q', '--allow-empty', '-m', 'theirs');
  const inner = await addWorktree({ roots: [path.dirname(repo)], cwd: path.join(w.info.path, 'sub'), name: 'next', id: 'ffffffff' });
  assert.equal(inner.info.path, path.join(repo, '.claude', 'worktrees', 'next-ffffffff'), 'not inside the other worktree');
  assert.equal(inner.info.base, git(w.info.path, 'rev-parse', 'HEAD'));
  assert.equal(inner.cwd, path.join(inner.info.path, 'sub'));
}));

test('nothing escapes: a repository above the roots, and a .claude that links out, are refused before a write', () => inRoot(async ({ root, repo }) => {
  const sub = path.join(repo, 'sub');
  await assert.rejects(addWorktree({ roots: [sub], cwd: sub, id: ID }), /is outside the allowed roots/);
  assert.equal(fs.existsSync(path.join(repo, '.claude')), false);
  const outside = path.join(path.dirname(root), 'outside');
  fs.mkdirSync(outside);
  link(outside, path.join(repo, '.claude'));
  await assert.rejects(addWorktree({ roots: [root], cwd: repo, id: ID }), /leads outside the repository/);
  assert.deepEqual(fs.readdirSync(outside), []);
  assert.deepEqual(branches(repo), ['main']);
}));

test('a name is only ever letters, digits and dashes after a fixed prefix', () => {
  assert.equal(worktreeName('Fix the login!', ID), 'fix-the-login-1a2b3c4d');
  assert.equal(worktreeName('--upload-pack=$(touch x); ..', ID), 'upload-pack-touch-x-1a2b3c4d');
  assert.equal(worktreeName('C:\\homes\\someone\\my-repo', ID), 'my-repo-1a2b3c4d', 'a path gives its last part, never the folders above it');
  assert.equal(worktreeName('../..', ID), '1a2b3c4d');
  assert.equal(worktreeName('Diseño: revisión', ID), 'diseno-revision-1a2b3c4d');
  assert.equal(worktreeName('日本語', ID), '1a2b3c4d');
  assert.equal(worktreeName('a'.repeat(31) + ' b', ID), `${'a'.repeat(31)}-1a2b3c4d`);
});

test("a hostile name makes an ordinary worktree, and the repository's hooks do not run", () => inRoot(async ({ root, repo, add }) => {
  const mark = path.join(root, 'ran');
  fs.writeFileSync(path.join(repo, '.git', 'hooks', 'post-checkout'), `#!/bin/sh\ntouch "${mark.replaceAll('\\', '/')}"\n`, { mode: 0o755 });
  git(repo, 'checkout', '-q', '-b', 'proof');
  assert.ok(fs.existsSync(mark), 'the hook works, so its silence below means something');
  fs.rmSync(mark);
  const w = await add(repo, '"; touch ran; --force');
  assert.equal(w.info.branch, 'fleet/touch-ran-force-1a2b3c4d');
  assert.equal(fs.existsSync(mark), false);
}));

test("git gets neither another repository's variables nor Fleet's or Claude's secrets", () => {
  const env = gitEnv({ PATH: '/bin', HOME: '/h', GIT_DIR: '/x/.git', GIT_INDEX_FILE: 'i', FLEET_NODE_TOKEN: 't', ANTHROPIC_API_KEY: 'k', CLAUDE_CODE_OAUTH_TOKEN: 'o', GEMINI_API_KEY: 'g' });
  assert.deepEqual(env, { PATH: '/bin', HOME: '/h', GIT_TERMINAL_PROMPT: '0' });
});

test('taken back while untouched, the worktree and its branch go; with any change in it, both stay and the error says where', () => inRoot(async ({ repo, add }) => {
  const clean = await add();
  assert.equal((await clean.undo(new Error('cap reached'))).message, 'cap reached');
  assert.equal(fs.existsSync(clean.info.path), false);
  assert.deepEqual(branches(repo), ['main']);
  const used = await add();
  fs.writeFileSync(path.join(used.info.path, 'work.txt'), 'not committed');
  const why = (await used.undo(new Error('cap reached'))).message;
  assert.ok(why.startsWith('cap reached (its worktree stays in ') && why.includes(used.info.path) && why.includes(used.info.branch), why);
  assert.equal(fs.readFileSync(path.join(used.info.path, 'work.txt'), 'utf8'), 'not committed');
  assert.ok(branches(repo).includes(used.info.branch));
}));

test('a branch already there is refused and left as it is; a `fleet` branch that blocks ours gives git’s own words', () => inRoot(async ({ repo, add }) => {
  git(repo, 'branch', 'fleet/fix-the-login-1a2b3c4d');
  await assert.rejects(add(), /fleet\/fix-the-login-1a2b3c4d is taken/);
  assert.ok(branches(repo).includes('fleet/fix-the-login-1a2b3c4d'));
  git(repo, 'branch', '-D', 'fleet/fix-the-login-1a2b3c4d');
  git(repo, 'branch', 'fleet');
  await assert.rejects(add(), /could not make a worktree in .*fatal: .*fleet/);
  assert.deepEqual(branches(repo), ['fleet', 'main']);
}));

/** Makes every checkout of `repo` run a filter: `body`, or one that marks its start, then each 100 ms that it still runs. */
function slowCheckout(repo: string, beat: string, body?: string): void {
  const script = path.join(path.dirname(beat), 'slow.mjs');
  fs.writeFileSync(script, body ? `import fs from 'node:fs';\n${body}` : `import fs from 'node:fs';\nconst beat = ${JSON.stringify(beat)};\nlet n = 0;\nfs.writeFileSync(beat, '0');\nsetInterval(() => fs.writeFileSync(beat, String(++n)), 100);\nsetTimeout(() => process.exit(0), 20_000);\n`);
  fs.writeFileSync(path.join(repo, '.gitattributes'), 'a.txt filter=slow\n');
  git(repo, 'add', '.gitattributes');
  git(repo, 'commit', '-qm', 'filter');
  git(repo, 'config', 'filter.slow.smudge', `"${process.execPath.replaceAll('\\', '/')}" "${script.replaceAll('\\', '/')}"`);
}
const started = async (beat: string) => { for (let i = 0; i < 200 && !fs.existsSync(beat); i++) await new Promise((r) => setTimeout(r, 50)); assert.ok(fs.existsSync(beat), 'the filter runs'); };
/** The filter is dead and nothing of the worktree is left. */
async function gone(repo: string, beat: string): Promise<void> {
  const at = fs.readFileSync(beat, 'utf8');
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(fs.readFileSync(beat, 'utf8'), at, 'what git started has ended');
  assert.deepEqual(fs.readdirSync(path.join(repo, '.claude', 'worktrees')), ['.gitignore']);
  assert.deepEqual(branches(repo), ['main']);
  assert.equal(git(repo, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).length, 1);
}

test('a checkout that ends well but leaves a helper holding its output: the worktree is made, without waiting for it', () => inRoot(async ({ root, repo, add }) => {
  const beat = path.join(root, 'beat');
  const pid = path.join(root, 'pid');
  slowCheckout(repo, beat, `import { spawn } from 'node:child_process';
const h = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { cwd: ${JSON.stringify(os.tmpdir())}, detached: true, windowsHide: true, stdio: ['ignore', 'ignore', 'inherit'] });
h.unref();
fs.writeFileSync(${JSON.stringify(pid)}, String(h.pid));
process.stdin.pipe(process.stdout);
`);
  const t0 = Date.now();
  try {
    const w = await add();
    assert.ok(Date.now() - t0 < 20_000);
    assert.equal(fs.readFileSync(path.join(w.info.path, 'a.txt'), 'utf8').trim(), 'one');
    assert.equal(process.kill(Number(fs.readFileSync(pid, 'utf8')), 0), true, 'the helper lives on, so the wait was for git alone');
  } finally { if (fs.existsSync(pid)) process.kill(Number(fs.readFileSync(pid, 'utf8'))); }
}));

test('a checkout past its time: git and its filter are ended, and the half-made worktree goes with its branch', () => inRoot(async ({ root, repo }) => {
  const beat = path.join(root, 'beat');
  slowCheckout(repo, beat);
  // Long enough for git to start its filter on a busy machine; the filter alone would take 20 s.
  await assert.rejects(addWorktree({ roots: [root], cwd: repo, name: 'slow', id: ID, checkoutMs: 3000 }), /could not make a worktree in .*: git took longer than 3 s$/);
  assert.ok(fs.existsSync(beat), 'the filter had started');
  await gone(repo, beat);
}));

test('the node stops during a checkout: the same, at once', () => inRoot(async ({ root, repo }) => {
  const beat = path.join(root, 'beat');
  slowCheckout(repo, beat);
  const stop = new AbortController();
  const made = addWorktree({ roots: [root], cwd: repo, name: 'slow', id: ID, signal: stop.signal }).then(() => 'made', (e: Error) => e.message);
  await started(beat);
  stop.abort();
  assert.match(await made, /node is shutting down$/);
  await gone(repo, beat);
}));

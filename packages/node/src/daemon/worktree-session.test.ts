// A session in its own git worktree (N-7) through the real Daemon with a stub PTY and a real repository: it runs there,
// two run side by side, its record keeps the worktree on a handoff and through state.json, ending and forgetting it
// delete nothing, and a start that is refused after git worked leaves nothing behind.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SpawnParams } from '@fleet/protocol';
import type { PtyExit, PtyOptions, PtyProcess } from '@fleet/terminal';
import { hello } from '../link/index.ts';
import { loadState, saveState } from '../store/index.ts';
import { Daemon } from './daemon.ts';
import { dispatchRpc } from './rpc.ts';
import { savedSessions } from './saved.ts';

const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
const tick = () => new Promise((r) => setTimeout(r, 80));

async function fixture(run: (f: { repo: string; dir: string; d: Daemon; started: Array<{ opts: PtyOptions; end(): void }>; spawn(p?: Partial<SpawnParams>): ReturnType<Daemon['spawn']>; refuseStart(why: string): void }) => Promise<void>, maxSessions = 8): Promise<void> {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-wt-session-')));
  try {
    const repo = path.join(dir, 'work', 'repo');
    fs.mkdirSync(repo, { recursive: true });
    git(repo, 'init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-qm', 'first');
    const claude = path.join(dir, process.platform === 'win32' ? 'claude.exe' : 'claude');
    fs.writeFileSync(claude, '', { mode: 0o755 });
    const started: Array<{ opts: PtyOptions; end(): void }> = [];
    let refused: string | null = null;
    let pid = 5000;
    const spawner = (opts: PtyOptions): PtyProcess => {
      if (refused) throw new Error(refused);
      const exits: Array<(e: PtyExit) => void> = [];
      let exit: PtyExit | null = null;
      const end = () => { if (exit) return; exit = { exitCode: 0 }; for (const cb of exits) cb(exit); };
      started.push({ opts, end });
      return { pid: ++pid, get exit() { return exit; }, write() {}, resize() {}, kill: end, onData: () => () => {}, onExit: (cb) => { exits.push(cb); return () => {}; } };
    };
    const d = new Daemon({ name: 't', dataDir: path.join(dir, 'data'), hubUrl: 'ws://127.0.0.1:1', nodeToken: 'x', roots: [path.join(dir, 'work')], claudeBin: claude, maxSessions, version: '0' }, spawner);
    d.nodeId = 'node_t';
    d.accounts.load(['acc_1', 'acc_2'].map((id) => ({ id, nodeId: 'node_t', name: id, configDir: path.join(dir, id), status: 'ready', usage: null, adopted: false })));
    (d as unknown as { send: () => void }).send = () => undefined;
    await run({ repo, dir, d, started, refuseStart: (why) => { refused = why; },
      spawn: (p = {}) => dispatchRpc(d, 'session.spawn', { accountId: 'acc_1', cwd: repo, ...p }) as ReturnType<Daemon['spawn']> });
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); }
}

const worktrees = (repo: string) => git(repo, 'worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).length - 1;

test('off by default: without the field a session runs in the folder it was given and the repository is not touched', () => fixture(async ({ repo, started, spawn }) => {
  const s = await spawn({ name: 'plain' });
  assert.equal(s.cwd, repo);
  assert.equal(s.worktree, undefined);
  assert.equal(started[0].opts.cwd, repo);
  assert.equal(fs.existsSync(path.join(repo, '.claude')), false);
  assert.deepEqual(git(repo, 'branch', '--format=%(refname:short)'), 'main');
}));

test('two sessions in one repository, each in its own worktree; the record stays with a handoff and a node restart', () => fixture(async ({ repo, dir, d, started, spawn }) => {
  const [a, b] = await Promise.all([spawn({ name: 'one', worktree: true }), spawn({ name: 'two', worktree: true })]);
  assert.deepEqual(started.map((p) => p.opts.cwd).sort(), [a.cwd, b.cwd].sort());
  for (const s of [a, b]) {
    assert.equal(s.cwd, s.worktree?.path);
    assert.equal(path.dirname(s.cwd), path.join(repo, '.claude', 'worktrees'));
    assert.equal(git(s.cwd, 'rev-parse', '--abbrev-ref', 'HEAD'), s.worktree?.branch);
  }
  assert.notEqual(a.worktree?.branch, b.worktree?.branch);
  for (const p of started) p.end();
  await tick();
  const moved = await d.handoff({ sessionId: a.id, toAccountId: 'acc_2' });
  assert.deepEqual([moved.cwd, moved.worktree], [a.cwd, a.worktree]);
  assert.equal(started.at(-1)?.opts.cwd, a.cwd, 'the other account continues in the same worktree');
  assert.equal(worktrees(repo), 2, 'a handoff makes no new one');
  const file = path.join(dir, 'state.json');
  saveState(file, { nodeId: 'n', accounts: [], sessions: savedSessions([{ id: a.id, info: moved, killRequested: false }], new Map(), new Map()) });
  assert.deepEqual(loadState(file).sessions[0].info.worktree, a.worktree);
}));

test('ending and forgetting a session delete nothing: its uncommitted work stays in its worktree', () => fixture(async ({ repo, d, started, spawn }) => {
  const s = await spawn({ name: 'one', worktree: true });
  fs.writeFileSync(path.join(s.cwd, 'work.txt'), 'not committed');
  started[0].end();
  await tick();
  d.forget(s.id);
  assert.equal(fs.readFileSync(path.join(s.cwd, 'work.txt'), 'utf8'), 'not committed');
  assert.equal(worktrees(repo), 1);
}));

test('a worktree deleted by hand: the session does not come back in the shared folder, it says the folder is gone', () => fixture(async ({ repo, d, started, spawn }) => {
  const s = await spawn({ name: 'one', worktree: true });
  started[0].end();
  await tick();
  git(repo, 'worktree', 'remove', s.cwd);
  assert.throws(() => d.revive({ sessionId: s.id }), /working directory no longer exists/);
  assert.equal(started.length, 1);
}));

test('refused after git worked (the cap filled meanwhile, or claude would not start): no session, no worktree, no branch', async () => {
  await fixture(async ({ repo, d, spawn }) => {
    const both = await Promise.allSettled([spawn({ worktree: true }), spawn({ worktree: true })]);
    assert.deepEqual(both.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    assert.match(String((both.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason), /session cap reached \(1\)/);
    assert.equal(d.sessions.size, 1);
    assert.equal(worktrees(repo), 1);
  }, 1);
  await fixture(async ({ repo, d, spawn, refuseStart }) => {
    refuseStart('no terminal');
    await assert.rejects(spawn({ worktree: true }), /no terminal/);
    assert.equal(d.sessions.size, 0);
    assert.equal(worktrees(repo), 0);
    assert.equal(git(repo, 'branch', '--format=%(refname:short)'), 'main');
  });
});

test('a stop while git works: the spawn fails, its worktree is taken away before the node lets go, and no session ran', () => fixture(async ({ repo, d, started, spawn }) => {
  const s = spawn({ name: 'one', worktree: true, spawnId: 'sp-1' }).then(() => 'started', (e: Error) => e.message);
  assert.deepEqual([d.starting.names(), d.starting.spawnIds()], [['one'], ['sp-1']], 'what an update waits for and the inventory says');
  await d.shutdown();
  assert.equal(worktrees(repo), 0);
  assert.equal(git(repo, 'branch', '--format=%(refname:short)'), 'main');
  assert.match(await s, /node is shutting down/);
  assert.equal(started.length, 0);
}));

test('not a repository: the spawn fails and nothing starts in the shared folder', () => fixture(async ({ repo, started, spawn }) => {
  await assert.rejects(spawn({ cwd: path.dirname(repo), worktree: true }), /it needs a folder in a git repository/);
  assert.equal(started.length, 0);
}));

test('the node says it can: the hub asks only a node whose hello has `worktrees`', () => {
  const h = hello({ nodeId: 'n', name: 'n', version: '0', claudeVersion: null, roots: [], release: null, keeper: false });
  assert.equal(h.t === 'hello' && h.worktrees, true);
});

// The git a worktree is made, judged and removed with: when it fails while something it started still works, the caller
// hears once that is done, or at the limit that it may still be writing, and git's own reason either way, so nothing is
// cleaned up from under it. No limit means none (a removal is never cut short), an abort says its own reason, and git's
// exit code reaches the caller (`merge-base --is-ancestor` answers no with 1). No hook script can be planted where it looks.
// On Windows what git started is read from every process, and a process that started before git never counts as its own,
// and the wait for git to end starts once it was told to. Whether an error's words are git's own line is told (N-7).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ProcUse, ResourceReader } from '../resources/index.ts';
import { endTree, git, GitError, gitFailure, NO_HOOKS, startedBy, stillTheSame } from './git.ts';

/** A git that ends with code 3 at once, leaving a process that writes `mark` once the test wrote `go` (or a minute has gone: it never outlives a test for long). */
const failing = ['-c', "alias.x=!echo 'fatal: no such thing' >&2; (i=0; while [ ! -e go ] && [ $i -lt 600 ]; do sleep 0.1; i=$((i+1)); done; echo done > mark) & exit 3", 'x'];
const go = (d: string) => fs.writeFileSync(path.join(d, 'go'), '');

async function inTemp(run: (top: string) => Promise<void>): Promise<void> {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-git-'));
  try { await run(top); } finally { fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
}

// Side by side: each test has a folder of its own and spends its time waiting for a git.
describe('git', { concurrency: 4 }, () => {
test('a git that fails while its work goes on is waited for, or said to be still writing', () => inTemp(async (top) => {
  const [a, b] = ['a', 'b'].map((n) => path.join(top, n));
  for (const d of [a, b]) { fs.mkdirSync(d); await git(d, ['init', '-q']); }
  const marked = (d: string) => fs.existsSync(path.join(d, 'mark'));
  const goes = setTimeout(() => go(a), 1000); // a moment after its git failed, on a calm computer: one that is told before is waited for all the same
  await Promise.all([
    assert.rejects(git(a, failing), (e: unknown) => e instanceof GitError && !e.running && e.code === 3 && e.message === 'fatal: no such thing' && marked(a)),
    assert.rejects(git(b, failing, { timeout: 5000 }), (e: unknown) => e instanceof GitError && e.running && e.message === 'fatal: no such thing' && !marked(b)),
  ]);
  clearTimeout(goes);
  go(b);
  while (!marked(b)) await new Promise((r) => setTimeout(r, 100)); // it ends by itself, before its folder goes
}));

test('a git with no limit that fails while something it left holds its output is heard a moment later, never waited on for ever', () => inTemp(async (top) => {
  await git(top, ['init', '-q']);
  // What a removal's `worktree remove` or `branch -d` would do were a process it started to keep its output open.
  let heard = false;
  const told = assert.rejects(git(top, failing, { timeout: null }), (e: unknown) => e instanceof GitError && e.running && e.code === 3 && e.message === 'fatal: no such thing').then(() => { heard = true; });
  for (let waited = 0, last = performance.now(); waited < 6000 && !heard;) { // longer on a busy computer: a look counts 20 ms at most
    await new Promise((r) => setTimeout(r, 10));
    waited += Math.min(performance.now() - last, 20);
    last = performance.now();
  }
  assert.deepEqual([heard, fs.existsSync(path.join(top, 'mark'))], [true, false], 'heard before what it left ended, which still runs: the error says so');
  await told;
  go(top);
  while (!fs.existsSync(path.join(top, 'mark'))) await new Promise((r) => setTimeout(r, 100)); // it ends by itself, before its folder goes
}));

test('no limit is no limit; an abort says its own reason; a git that says no is told apart from one that failed', () => inTemp(async (top) => {
  await git(top, ['init', '-q']);
  // A timer of Infinity would fire at once: a git of a second must still be waited for.
  assert.equal((await git(top, ['-c', 'alias.x=!sleep 1; echo slept', 'x'], { timeout: null })).trim(), 'slept');
  const stop = new AbortController();
  const asked = git(top, ['-c', 'alias.x=!sleep 20', 'x'], { timeout: null, signal: stop.signal });
  setTimeout(() => stop.abort(new Error('the owner removed it')), 300);
  await assert.rejects(asked, (e: unknown) => e instanceof GitError && e.message === 'the owner removed it');
  await assert.rejects(git(top, ['status'], { signal: stop.signal }), (e: unknown) => e instanceof GitError && e.message === 'the owner removed it', 'aborted before it starts: the same words');
  const env = { 'user.name': 't', 'user.email': 't@example.com', 'commit.gpgsign': 'false' };
  const c = Object.entries(env).flatMap(([k, v]) => ['-c', `${k}=${v}`]);
  await git(top, [...c, 'commit', '-q', '--allow-empty', '-m', 'one']);
  const one = (await git(top, ['rev-parse', 'HEAD'])).trim();
  await git(top, [...c, 'commit', '-q', '--allow-empty', '-m', 'two']);
  const two = (await git(top, ['rev-parse', 'HEAD'])).trim();
  await git(top, ['merge-base', '--is-ancestor', one, two]);
  await assert.rejects(git(top, ['merge-base', '--is-ancestor', two, one]), (e: unknown) => e instanceof GitError && e.code === 1);
  await assert.rejects(git(top, ['merge-base', '--is-ancestor', 'f'.repeat(40), one]), (e: unknown) => e instanceof GitError && e.code !== 1 && /fatal/.test(e.message));
}));

test('the hooks git is pointed at are the null device: nothing can be planted there, on Windows either', () => {
  assert.equal(NO_HOOKS, os.devNull);
  assert.ok(NO_HOOKS === '/dev/null' || NO_HOOKS === '\\\\.\\nul', NO_HOOKS);
  // `/dev/null` on Windows was `<drive>:\dev\null`, a folder any account may make. Under the null device a hook either
  // cannot be written (ENOTDIR) or is written to nothing: it reads back empty, so no script is ever there to run.
  const hook = path.join(NO_HOOKS, 'post-checkout');
  let planted: string;
  try { fs.writeFileSync(hook, '#!/bin/sh\necho ran\n'); planted = fs.readFileSync(hook, 'utf8'); } catch { planted = ''; }
  assert.equal(planted, '');
});

test('what git started, on Windows: never a process older than git, nor one older than the parent pid it names', () => {
  // git (100) spawned at 1000: git.exe started mingw's git (200), which started a filter (300). Pids are reused, and a
  // child keeps its dead parent's pid: 400 and its own 500 were left by an earlier process 100, 600 by an earlier 200.
  const rows = [[100, 50, 1000], [200, 100, 1010], [300, 200, 1020], [400, 100, 900], [500, 400, 950], [600, 200, 1005], [700, 300, 1000], [800, 1, 1500]];
  const table = new Map(rows.map(([pid, ppid, started]) => [pid, { pid, ppid, started }]));
  assert.deepEqual(startedBy(table, 100, 1000).sort(), [200, 300]);
  // Git ended and is no longer listed: its pid is still Node's (not reaped), so what it started is still found by it,
  // and the spawn's time alone keeps out what started before.
  table.delete(100);
  assert.deepEqual(startedBy(table, 100, 1000).sort(), [200, 300]);
  // At the very moment of the spawn counts; a moment before does not.
  assert.deepEqual(startedBy(new Map([[1, { pid: 1, ppid: 100, started: 1000 }], [2, { pid: 2, ppid: 100, started: 999 }]]), 100, 1000), [1]);
  assert.deepEqual(startedBy(new Map(), 100, 1000), [], 'nothing listed: nothing but git itself');
});

test('what git started, on Windows: measured against git\'s own start in the reading, the clock its children are read on, not the node\'s', () => {
  // The node took the spawn's time (1000) on its own clock; the system stamped git (100) at 990 on its, and the real git
  // (200) in that same moment, so before 1000. It is git's, and so is its filter (300). One older than git that names
  // git's pid (400) is not, nor one older than the parent it names (500).
  const rows = [[100, 50, 990], [200, 100, 990], [300, 200, 995], [400, 100, 989], [500, 200, 989]];
  const table = new Map(rows.map(([pid, ppid, started]) => [pid, { pid, ppid, started }]));
  assert.deepEqual(startedBy(table, 100, 1000).sort(), [200, 300]);
  // A git stamped after the node's time: still its own start, so a process between the two is not git's.
  const later = new Map([[100, { pid: 100, ppid: 50, started: 1010 }], [200, { pid: 200, ppid: 100, started: 1005 }], [300, { pid: 300, ppid: 100, started: 1010 }]]);
  assert.deepEqual(startedBy(later, 100, 1000), [300]);
});

test('what git started, on Windows: each pid is signalled only if a reading just before the signal still lists it as the same process', () => {
  // git's 200 and 300 from the first reading. By the second, 300 ended and the system gave its pid to an unrelated
  // process (another start, another parent), and 400, also git's, ended and is not listed: only 200 is still git's.
  const first = new Map([[200, { ppid: 100, started: 1010 }], [300, { ppid: 200, started: 1020 }], [400, { ppid: 200, started: 1030 }]]);
  const again = new Map([[200, { ppid: 100, started: 1010 }], [300, { ppid: 77, started: 5000 }]]);
  assert.deepEqual(stillTheSame([200, 300, 400], first, again), [200]);
  // The same start under another parent is another process too; a pid the first reading never had is never signalled.
  assert.deepEqual(stillTheSame([200, 500], first, new Map([[200, { ppid: 99, started: 1010 }], [500, { ppid: 100, started: 1040 }]])), []);
  assert.deepEqual(stillTheSame([200, 300], first, new Map()), [], 'the second reading lists none of them: none is signalled');
});

test("N-7: an error says whether its words are git's own line, which a repository can make say anything, or Fleet's", () => inTemp(async (top) => {
  await git(top, ['init', '-q']);
  await assert.rejects(git(top, ['-c', "alias.x=!echo 'error: first' >&2; echo 'fatal: planted words' >&2; echo 'hint: last' >&2; exit 2", 'x']),
    (e: unknown) => e instanceof GitError && e.message === 'fatal: planted words' && e.saidByGit && e.code === 2);
  await assert.rejects(git(top, ['-c', 'alias.x=!exit 4', 'x']), (e: unknown) => e instanceof GitError && e.message === 'git ended with code 4' && !e.saidByGit, 'nothing printed: Fleet\'s words');
  await assert.rejects(git(top, ['-c', 'alias.x=!sleep 5', 'x'], { timeout: 300 }), (e: unknown) => e instanceof GitError && /^git took longer than/.test(e.message) && !e.saidByGit);
  assert.deepEqual([gitFailure('a\nb\n', 1).message, gitFailure('a\nb\n', 1).saidByGit], ['b', true], 'no fatal line: its last');
}));

test('ending git on Windows: the caller\'s wait starts once git was told to end, after the first reading however long it took, and only once', async () => {
  // Pids no process here has; the second reading lists 200 with another start, so it is never signalled for real.
  const proc = (pid: number, ppid: number, started: number): ProcUse => ({ pid, ppid, pgid: 0, started, memBytes: 0, cpuMs: 0, endedCpuMs: 0 });
  const run = async (o: { slowMs?: number; fails?: boolean; endsWhileRead?: boolean }) => {
    const order: string[] = [];
    let n = 0;
    const child = { pid: 2 ** 24 + 100, exitCode: null as number | null, signalCode: null, kill: () => { order.push('kill'); return true; } };
    const reader: ResourceReader = {
      processes: async () => {
        n++;
        order.push(`read ${n}`);
        if (n === 1 && o.slowMs) await new Promise((r) => setTimeout(r, o.slowMs));
        if (n === 1 && o.endsWhileRead) child.exitCode = 0;
        if (o.fails) throw new Error('no answer in 5 s');
        return new Map([[child.pid, proc(child.pid, 1, 5)], [child.pid + 1, proc(child.pid + 1, child.pid, n === 1 ? 6 : 99)]]);
      },
      machine: async () => ({ memBytes: 0, totalBytes: 0, cpuMs: 0, cores: 1 }),
      rest: () => { order.push('rest'); },
    };
    const t0 = Date.now();
    let toldAt = -1;
    await endTree(child, 0, () => { order.push('told'); toldAt = Date.now() - t0; }, { platform: 'win32', reader });
    return { order, toldAt };
  };
  const slow = await run({ slowMs: 400 });
  assert.deepEqual(slow.order, ['read 1', 'kill', 'told', 'read 2', 'rest']);
  assert.ok(slow.toldAt >= 350, `told after the slow reading, at ${slow.toldAt} ms`);
  assert.deepEqual((await run({ fails: true })).order, ['read 1', 'kill', 'told', 'rest'], 'a reading that fails: git alone, then the wait');
  assert.deepEqual((await run({ endsWhileRead: true })).order, ['read 1', 'rest', 'told'], 'it ended meanwhile: nothing is signalled, and the wait starts');
});
});

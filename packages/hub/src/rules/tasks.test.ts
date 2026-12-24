import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TASK_RESIDUALS, type SessionInfo, type TaskInfo } from '@fleet/protocol';
import { cancelStops } from './arbitration.ts';
import { afterCheck, afterLapse, checkVerdict, deadlineReason, describeCheck, endStops, holdsFolder, leaseStep, retryPrompt, taskCharter, sameFolder, worktreeBesideTask, worktreeRemovalBesideTask, taskBesideRemoval } from './tasks.ts';

const at = (min: number) => new Date(Date.UTC(2026, 11, 14, 10, min)).toISOString();
const now = Date.parse(at(30));
const task = (over: Partial<TaskInfo> = {}) => ({ status: 'working', leaseUntil: at(31), deadlineAt: at(90), attempts: 1, maxAttempts: 2, ...over }) as TaskInfo;
const live = { state: 'busy' } as SessionInfo;

test('leaseStep: the deadline wins; queued tasks wait for their computer; a live worker renews; a gone one lapses only after its lease', () => {
  assert.equal(leaseStep(task({ deadlineAt: at(30) }), { session: live, nodeReady: true }, now), 'deadline');
  assert.equal(leaseStep(task({ status: 'queued' }), { session: null, nodeReady: true }, now), 'claim');
  assert.equal(leaseStep(task({ status: 'queued' }), { session: null, nodeReady: false }, now), 'wait');
  assert.equal(leaseStep(task(), { session: live, nodeReady: true }, now), 'renew');
  assert.equal(leaseStep(task(), { session: null, nodeReady: false }, now), 'hold', 'a computer away (or a hub just restarted) never lapses a task');
  assert.equal(leaseStep(task(), { session: null, nodeReady: true }, now), 'wait', 'gone, but the lease still runs');
  assert.equal(leaseStep(task({ leaseUntil: at(29) }), { session: { state: 'exited' } as SessionInfo, nodeReady: true }, now), 'lapse');
  assert.equal(leaseStep(task({ leaseUntil: null }), { session: null, nodeReady: true }, now), 'lapse');
});

test('A-24: every end of a task stops its worker but the owner\'s two refusals, and one that never asked for a worker has none', () => {
  const ends = ['file found', 'the owner confirmed', 'canceled', 'deadline: it never got a worker (no_account)', ...TASK_RESIDUALS];
  assert.deepEqual(ends.filter((reason) => !endStops(task(), reason)), ['owner_rejected', 'retry_dismissed']);
  assert.equal(endStops(task({ attempts: 0 }), 'canceled'), false);
  assert.equal(endStops(task({ attempts: 0, startLost: true }), 'canceled'), true, 'a start nobody answered may have brought one up');
});

test('A-24 AC-5: whose cancel stops the worker: the owner\'s always, Lysica\'s of what she filed, or where she could stop it herself', () => {
  const [observed, driven] = [{ role: 'worker', grant: 'observe' }, { role: 'worker', grant: 'drive' }] as const;
  assert.deepEqual([cancelStops('human', 'human', observed, false), cancelStops('human', 'supervisor', observed, false)], [true, true]);
  assert.deepEqual([cancelStops('supervisor', 'supervisor', observed, false), cancelStops('supervisor', 'human', observed, false)], [true, false]);
  assert.deepEqual([cancelStops('supervisor', 'human', driven, false), cancelStops('supervisor', 'human', observed, true)], [true, true]);
});

test('checks: a worker\'s claim is never the outcome; a failed check retries while attempts remain; a refusal never retries', () => {
  const file = { kind: 'file' as const, path: 'out/report.md', contains: 'PASS' };
  assert.deepEqual(checkVerdict(file, { exists: true, bytes: 9, contains: true, refused: null }), { pass: true, reason: 'file found' });
  assert.deepEqual(checkVerdict(file, { exists: true, bytes: 9, contains: false, refused: null }), { pass: false, reason: 'file lacks the words' });
  assert.deepEqual(checkVerdict(file, { exists: false, bytes: null, contains: null, refused: null }), { pass: false, reason: 'file missing' });
  assert.deepEqual(checkVerdict(file, { exists: false, bytes: null, contains: null, refused: 'outside_folder' }), { pass: false, reason: 'refused: outside_folder' });
  assert.deepEqual(afterCheck(task(), { pass: true, reason: 'file found' }), { to: 'solved', reason: 'file found' });
  assert.deepEqual(afterCheck(task(), { pass: false, reason: 'file missing' }), { to: 'retry', reason: 'file missing' });
  assert.deepEqual(afterCheck(task({ attempts: 2 }), { pass: false, reason: 'file missing' }), { to: 'residual', reason: 'check_failed', detail: 'file missing' });
  assert.equal(afterCheck(task(), { pass: false, reason: 'refused: outside_folder' }).to, 'residual');
  assert.equal(afterLapse(task()).to, 'retry');
  assert.deepEqual(afterLapse(task({ attempts: 2 })), { to: 'residual', reason: 'worker_exited' });
});

test('out of time: one that only ever waited keeps what it waited for; one that had a worker, or that nothing is known of, does not', () => {
  const full = 'node session cap reached (8)';
  assert.equal(deadlineReason({ attempts: 0, reason: full }), `deadline: it never had room (${full})`);
  assert.equal(deadlineReason({ attempts: 0, reason: 'no_account' }), 'deadline: it never got a worker (no_account)');
  assert.equal(deadlineReason({ attempts: 0, reason: null }), 'deadline');
  assert.equal(deadlineReason({ attempts: 1, reason: full }), 'deadline');
});

test('the brief: the charter states the output, the check, and that «done» is checked; the retry says why', () => {
  const t = { id: 7, objective: 'Write the report', output: 'out/report.md', done: { kind: 'file' as const, path: 'out/report.md' } };
  const charter = taskCharter(t);
  assert.match(charter, /Fleet task 7/);
  assert.match(charter, /Expected output: out\/report\.md/);
  assert.match(charter, /saying you are done does not make it done/);
  assert.match(retryPrompt(t, 'file missing'), /not done yet \(file missing\).*out\/report\.md exists/);
  assert.equal(describeCheck({ kind: 'owner' }), 'the owner confirms the result on Fleet\'s page');
});

test('leaseStep: a verifying task whose worker is gone lapses; one with a live worker is re-checked once quiet; a starting worker renews', () => {
  const at = Date.UTC(2026, 0, 1, 12);
  const iso = (ms: number) => new Date(ms).toISOString();
  const base = { deadlineAt: iso(at + 3_600_000), leaseUntil: iso(at - 1), updatedAt: iso(at - 120_000), checkedAt: iso(at - 120_000) };
  const s = (state: string) => ({ state } as SessionInfo);
  assert.equal(leaseStep({ ...base, status: 'verifying' }, { session: null, nodeReady: true }, at), 'lapse');
  assert.equal(leaseStep({ ...base, status: 'verifying' }, { session: s('exited'), nodeReady: true }, at), 'lapse');
  assert.equal(leaseStep({ ...base, status: 'verifying' }, { session: s('gate'), nodeReady: true }, at), 'recheck');
  assert.equal(leaseStep({ ...base, status: 'working' }, { session: s('idle'), nodeReady: true }, at), 'recheck');
  assert.equal(leaseStep({ ...base, status: 'working' }, { session: s('spawning'), nodeReady: true }, at), 'renew');
  assert.equal(leaseStep({ ...base, status: 'working', checkedAt: iso(at - 5_000) }, { session: s('idle'), nodeReady: true }, at), 'renew', 'not quiet yet');
  // Its computer has yet to type the task in: nothing of it is checked, whatever its worker does meanwhile.
  const first = (why: string | null) => ({ ...s('idle'), firstPrompt: { text: 'build it', why } });
  for (const status of ['working', 'verifying'] as const) assert.equal(leaseStep({ ...base, status }, { session: first(null), nodeReady: true }, at), 'renew', status);
  assert.equal(leaseStep({ ...base, status: 'working' }, { session: first('it did not come to its prompt in time'), nodeReady: true }, at), 'recheck');
});

test('sameFolder ignores separators, dots and a trailing slash, and case only on Windows', () => {
  assert.equal(sameFolder('/w/app/', '/w/./app'), true);
  assert.equal(sameFolder('/w/app/x/..', '/w/app'), true);
  assert.equal(sameFolder('C:\\W\\App', 'c:/w/app/', 'win32 10.0'), true);
  assert.equal(sameFolder('/w/App', '/w/app', 'linux'), false);
  assert.equal(sameFolder('/w/app', '/w/app2'), false);
  // As the protocol's folderKey, the one home of the rule: an accent written in two ways, and a \\ in a Linux name.
  assert.equal(sameFolder('/srv/caf\u00e9', '/srv/cafe\u0301', 'linux'), true);
  assert.equal(sameFolder('/srv/a\\b', '/srv/a/b', 'linux'), false, 'outside Windows a \\ is part of a name');
  assert.equal(sameFolder('\\\\Server\\Share\\x', '//server/share/x/', 'win32 10.0'), true);
});

test('holdsFolder: a folder holds itself and what lies in it, spelled as sameFolder reads them, and never a folder whose name only starts the same', () => {
  assert.equal(holdsFolder('/w', '/w/app/src'), true);
  assert.equal(holdsFolder('/w/', '/w/./app'), true);
  assert.equal(holdsFolder('/w', '/w'), true);
  assert.equal(holdsFolder('/w/app', '/w'), false, 'one way only');
  assert.equal(holdsFolder('/w/app', '/w/app2'), false);
  assert.equal(holdsFolder('/', '/w/app'), true, 'the top holds everything');
  assert.equal(holdsFolder('C:\\W', 'c:/w/App/x', 'win32 10.0'), true);
  assert.equal(holdsFolder('C:\\', 'c:/w', 'win32 10.0'), true);
  assert.equal(holdsFolder('/w/App', '/w/app/x', 'linux'), false);
  assert.equal(holdsFolder('/srv/caf\u00e9', '/srv/cafe\u0301/x', 'linux'), true);
  assert.equal(holdsFolder('/srv/a', '/srv/a\\b', 'linux'), false);
});

test('N-7: a worktree beside an active task is refused when the folder asked for or its repository lies in the task\'s folder or holds it, and says which', () => {
  const t = { id: 3, cwd: '/w/lib' };
  assert.deepEqual(worktreeBesideTask(t, { given: '/w/lib/src', cwd: '/w/lib/src', repository: '/w' }), { anyone: "task 3 is working in a folder that holds /w/lib/src (the folders are on the owner's page)", owner: 'task 3 is working in /w/lib, and this folder lies in it' });
  assert.deepEqual(worktreeBesideTask(t, { given: '/w', cwd: '/w', repository: '/w' }), { anyone: "task 3 is working in a folder inside /w (the folders are on the owner's page)", owner: 'task 3 is working in /w/lib, and this folder holds it' });
  assert.deepEqual(worktreeBesideTask(t, { given: '/w/app', cwd: '/w/app', repository: '/w' }), { anyone: "task 3 is working where a worktree from /w/app would be made (the folders are on the owner's page)", owner: 'task 3 is working in /w/lib, and a worktree from here is made in the repository /w, which holds it' });
  assert.deepEqual(worktreeBesideTask({ id: 4, cwd: '/srv' }, { given: '/x/linked', cwd: '/x/linked', repository: '/srv/shop' }), { anyone: "task 4 is working where a worktree from /x/linked would be made (the folders are on the owner's page)", owner: 'task 4 is working in /srv, and a worktree from here is made in the repository /srv/shop, which lies in it' });
  // Elsewhere: another repository, or one whose folder only starts like the task's.
  assert.equal(worktreeBesideTask(t, { given: '/other/app', cwd: '/other/app', repository: '/other' }), null);
  assert.equal(worktreeBesideTask(t, { given: '/w/lib2', cwd: '/w/lib2', repository: '/w/lib2' }), null);
  // As the computer compares folders: case only on Windows and macOS.
  assert.deepEqual(worktreeBesideTask({ id: 5, cwd: 'C:\\W\\Lib' }, { given: 'c:/w/app', cwd: 'c:/w/app', repository: 'c:/w' }, 'win32 10.0'), { anyone: "task 5 is working where a worktree from c:/w/app would be made (the folders are on the owner's page)", owner: 'task 5 is working in C:\\W\\Lib, and a worktree from here is made in the repository c:/w, which holds it' });
  assert.equal(worktreeBesideTask({ id: 6, cwd: '/W/lib' }, { given: '/w/app', cwd: '/w/app', repository: '/w' }, 'linux'), null);
});

test('N-7: removing a worktree beside an active task waits where the worktree or its repository lies in the task\'s folder or holds it, as its making does', () => {
  const w = { path: '/w/.claude/worktrees/x-1', repo: '/w' };
  const said = 'task 3 is working in /w/lib, and removing the worktree /w/.claude/worktrees/x-1 writes in its repository /w (git\'s entry, its branch)';
  assert.deepEqual(worktreeRemovalBesideTask({ id: 3, cwd: '/w/lib' }, w), { anyone: 'task 3 is working where removing this session\'s worktree writes (git\'s entry, its branch)', owner: said }, 'its repository holds the task\'s folder');
  assert.match(String(worktreeRemovalBesideTask({ id: 4, cwd: '/w' }, w)?.owner), /^task 4 is working in \/w, /, 'the task\'s folder holds the worktree');
  assert.match(String(worktreeRemovalBesideTask({ id: 5, cwd: '/w/.claude/worktrees/x-1/sub' }, w)?.owner), /^task 5 /, 'a task inside the worktree itself');
  assert.match(String(worktreeRemovalBesideTask({ id: 6, cwd: '/srv' }, { path: '/srv/shop/.claude/worktrees/y-2', repo: '/srv/shop' })?.owner), /^task 6 /, 'the task\'s folder holds the repository');
  assert.equal(worktreeRemovalBesideTask({ id: 7, cwd: '/other' }, w), null, 'another repository');
  assert.equal(worktreeRemovalBesideTask({ id: 8, cwd: '/w2' }, w), null, 'a folder that only starts like it');
  assert.match(String(worktreeRemovalBesideTask({ id: 9, cwd: 'C:\\W\\Lib' }, { path: 'c:/w/.claude/worktrees/x-1', repo: 'c:/w' }, 'win32 10.0')?.owner), /^task 9 /, 'as the computer compares folders');
});

test('N-7: a task waits while a removed session\'s worktree is being removed where its folder lies in the worktree or its repository or holds it, told twice', () => {
  const w = { path: '/w/.claude/worktrees/x-1', repo: '/w' };
  assert.deepEqual(taskBesideRemoval('/w/lib', w), {
    anyone: 'a removed session\'s worktree is still being removed in that folder\'s repository: file the task again once the timeline says what became of it',
    owner: 'the worktree /w/.claude/worktrees/x-1 of a removed session is still being removed, which writes in its repository /w: file the task again once the timeline says what became of it',
  });
  for (const cwd of ['/w', '/', '/w/.claude/worktrees/x-1/sub']) assert.ok(taskBesideRemoval(cwd, w), cwd);
  for (const cwd of ['/other', '/w2']) assert.equal(taskBesideRemoval(cwd, w), null, cwd);
});

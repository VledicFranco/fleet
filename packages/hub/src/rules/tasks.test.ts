import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo, TaskInfo } from '@fleet/protocol';
import { afterCheck, afterLapse, checkVerdict, deadlineReason, describeCheck, leaseStep, retryPrompt, taskCharter, sameFolder } from './tasks.ts';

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
});

test('sameFolder ignores separators, dots and a trailing slash, and case only on Windows', () => {
  assert.equal(sameFolder('/w/app/', '/w/./app'), true);
  assert.equal(sameFolder('/w/app/x/..', '/w/app'), true);
  assert.equal(sameFolder('C:\\W\\App', 'c:/w/app/', 'win32 10.0'), true);
  assert.equal(sameFolder('/w/App', '/w/app', 'linux'), false);
  assert.equal(sameFolder('/w/app', '/w/app2'), false);
});

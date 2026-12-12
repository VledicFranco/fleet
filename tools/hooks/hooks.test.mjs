// Tests for the agent hooks and the git pre-push hook: their decisions as pure functions, and their behaviour in
// throwaway git repositories (never this checkout, never ~/.fleet).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { summaryLines, gather } from './session-start.mjs';
import { shouldRun, afterRed, afterGreen, treeKey, MAX_SENDS } from './stop-gates.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

function tempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-hooks-test-'));
  const g = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  g('init', '-q', '-b', 'main');
  g('config', 'user.name', 'test');
  g('config', 'user.email', 'test@example.com');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
  g('add', '.');
  g('commit', '-q', '-m', 'first');
  return { dir, g, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('session-start: says where the branch stands, the CI verdict and the live Fleet warning', () => {
  const lines = summaryLines({ branch: 'main', ahead: 2, behind: 0, dirty: 3, ci: { verdict: 'pass', minutesAgo: 4 }, liveNode: 4242, openTasks: 17, nextAdr: 'ADR-005', hooksPath: true });
  assert.equal(lines.length, 5);
  assert.match(lines[1], /2 ahead \/ 0 behind origin\/main; 3 uncommitted/);
  assert.match(lines[2], /pass, 4 min ago/);
  assert.match(lines[3], /pid 4242.*never kill by pattern/);
  assert.match(lines[4], /17 open task.*ADR-005/);
  const none = summaryLines({ branch: null, ahead: null, behind: null, dirty: 0, ci: null, liveNode: null, openTasks: null, nextAdr: 'ADR-001', hooksPath: false });
  assert.match(none.join('\n'), /has not run on HEAD's tree/);
  assert.match(none.join('\n'), /hooks are off/);
  assert.ok(!/live Fleet/.test(none.join('\n')));
});

test('session-start: reads a throwaway repository and a fake home without a live node', () => {
  const r = tempRepo();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-hooks-home-'));
  try {
    fs.mkdirSync(path.join(home, '.fleet', 'node'), { recursive: true });
    fs.writeFileSync(path.join(home, '.fleet', 'node', 'node.lock'), JSON.stringify({ pid: 2 ** 22 + 12345 }));
    const f = gather(r.dir, home, {});
    assert.equal(f.branch, 'main');
    assert.equal(f.dirty, 0);
    assert.equal(f.liveNode, null, 'a lock whose pid is not running is no live Fleet');
    assert.equal(f.ci, null);
    // A live pid that runs something else (this test runner, not a fleet-node) is not a live Fleet either.
    fs.writeFileSync(path.join(home, '.fleet', 'node', 'node.lock'), JSON.stringify({ pid: process.pid, command: 'not-this' }));
    assert.equal(gather(r.dir, home, {}).liveNode, null);
    // FLEET_NODE_DATA names another data dir.
    const other = path.join(home, 'elsewhere');
    fs.mkdirSync(other);
    fs.writeFileSync(path.join(other, 'node.lock'), JSON.stringify({ pid: process.pid, command: execFileSync('ps', ['-o', 'command=', '-p', String(process.pid)], { encoding: 'utf8' }).trim() }));
    assert.equal(gather(r.dir, home, { FLEET_NODE_DATA: other }).liveNode, process.pid);
  } finally { r.done(); fs.rmSync(home, { recursive: true, force: true }); }
});

test('stop-gates: runs only for a changed tree it has not seen green', () => {
  assert.equal(shouldRun({ changed: false, ahead: false, key: 'k', cache: {} }), false);
  assert.equal(shouldRun({ changed: true, ahead: false, key: 'k', cache: {} }), true);
  assert.equal(shouldRun({ changed: false, ahead: true, key: 'k', cache: { green: ['k'] } }), false);
});

test('stop-gates: sends the agent back on red, but never loops', () => {
  let c = {};
  let r = afterRed({ key: 'k1', cache: c, session: 's', stopHookActive: false });
  assert.equal(r.verdict, 'block');
  r = afterRed({ key: 'k1', cache: r.cache, session: 's', stopHookActive: true });
  assert.equal(r.verdict, 'release', 'the same failure after a retry goes through');
  c = {};
  for (let i = 1; i <= MAX_SENDS; i++) { r = afterRed({ key: `k${i}`, cache: c, session: 's', stopHookActive: true }); c = r.cache; assert.equal(r.verdict, 'block'); }
  assert.equal(afterRed({ key: 'k9', cache: c, session: 's', stopHookActive: true }).verdict, 'release', `after ${MAX_SENDS} sends in a row the stop goes through`);
  const g = afterGreen({ key: 'k9', cache: c, session: 's' });
  assert.deepEqual(g.green, ['k9']);
  assert.equal(g.red.s, undefined);
});

test('stop-gates: the tree key changes with any edit, staged or not, and untracked files', () => {
  const r = tempRepo();
  try {
    const k0 = treeKey(r.dir);
    fs.writeFileSync(path.join(r.dir, 'a.txt'), 'b\n');
    const k1 = treeKey(r.dir);
    assert.notEqual(k0, k1);
    fs.writeFileSync(path.join(r.dir, 'new.txt'), 'x');
    const k2 = treeKey(r.dir);
    assert.notEqual(k1, k2);
    fs.writeFileSync(path.join(r.dir, 'new.txt'), 'y');
    assert.notEqual(k2, treeKey(r.dir));
  } finally { r.done(); }
});

test('ci-local --status: green only for a passing record of that exact tree', () => {
  const r = tempRepo();
  try {
    fs.mkdirSync(path.join(r.dir, 'tools'));
    fs.copyFileSync(path.join(ROOT, 'tools/ci-local.sh'), path.join(r.dir, 'tools/ci-local.sh'));
    r.g('add', '.');
    r.g('commit', '-q', '-m', 'ci');
    const status = () => spawnSync('bash', ['tools/ci-local.sh', '--status'], { cwd: r.dir, encoding: 'utf8' });
    assert.equal(status().status, 1, 'no record: not green');
    const tree = r.g('rev-parse', 'HEAD^{tree}').trim();
    const dir = path.join(r.dir, '.git', 'fleet-ci');
    fs.mkdirSync(dir, { recursive: true });
    const write = (verdict) => fs.writeFileSync(path.join(dir, `${tree}.json`), JSON.stringify({ tree, commit: 'c'.repeat(40), verdict, at: new Date().toISOString(), steps: [{ name: 'e2e', result: verdict === 'pass' ? 'pass' : 'fail' }] }));
    write('fail');
    assert.equal(status().status, 1, 'a red record: not green');
    write('partial');
    assert.equal(status().status, 1, 'a partial record (no e2e): not green');
    write('pass');
    const ok = status();
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    fs.writeFileSync(path.join(r.dir, 'a.txt'), 'changed\n');
    r.g('commit', '-q', '-am', 'another tree');
    assert.equal(status().status, 1, 'a new tree needs a new run');
  } finally { r.done(); }
});

/** A throwaway repo with this checkout's local CI and pre-push, and a stub gate runner (exit 0, or the given code). */
function ciRepo(gateStub = '// stub\n') {
  const r = tempRepo();
  fs.mkdirSync(path.join(r.dir, 'tools/gates'), { recursive: true });
  fs.mkdirSync(path.join(r.dir, 'tools/hooks'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'tools/ci-local.sh'), path.join(r.dir, 'tools/ci-local.sh'));
  fs.copyFileSync(path.join(ROOT, 'tools/hooks/pre-push'), path.join(r.dir, 'tools/hooks/pre-push'));
  fs.writeFileSync(path.join(r.dir, 'tools/gates/run-gates.mjs'), gateStub);
  fs.writeFileSync(path.join(r.dir, 'package.json'), '{"name":"x","version":"1.0.0","private":true}\n');
  fs.writeFileSync(path.join(r.dir, 'package-lock.json'), '{"name":"x","version":"1.0.0","lockfileVersion":3,"requires":true,"packages":{"":{"name":"x","version":"1.0.0"}}}\n');
  r.g('add', '.');
  r.g('commit', '-q', '-m', 'tools');
  return r;
}

test('pre-push: main takes only a fast-forward whose tree local CI passed', () => {
  const r = ciRepo();
  try {
    const first = r.g('rev-parse', 'HEAD').trim();
    fs.writeFileSync(path.join(r.dir, 'a.txt'), 'next\n');
    r.g('commit', '-q', '-am', 'next');
    const next = r.g('rev-parse', 'HEAD').trim();
    const push = (local, remote) => spawnSync('sh', ['tools/hooks/pre-push'], { cwd: r.dir, encoding: 'utf8', input: `refs/heads/main ${local} refs/heads/main ${remote}\n` });
    const refused = push(next, first);
    assert.equal(refused.status, 1, 'no local CI record: refused');
    assert.match(refused.stdout, /no run for/);
    const tree = r.g('rev-parse', `${next}^{tree}`).trim();
    fs.mkdirSync(path.join(r.dir, '.git', 'fleet-ci'), { recursive: true });
    fs.writeFileSync(path.join(r.dir, '.git', 'fleet-ci', `${tree}.json`), JSON.stringify({ tree, commit: next, verdict: 'pass', at: new Date().toISOString(), steps: [] }));
    assert.equal(push(next, first).status, 0, 'a fast-forward with a green tree goes');
    r.g('checkout', '-q', '-b', 'side', first);
    fs.writeFileSync(path.join(r.dir, 'b.txt'), 'side\n');
    r.g('add', '.');
    r.g('commit', '-q', '-m', 'side');
    const side = r.g('rev-parse', 'HEAD').trim();
    const rewrite = push(side, next);
    assert.equal(rewrite.status, 1);
    assert.match(rewrite.stdout, /would rewrite main/, 'a push that is not a fast-forward of main is refused');
    assert.equal(spawnSync('sh', ['tools/hooks/pre-push'], { cwd: r.dir, encoding: 'utf8', input: `refs/heads/feature ${side} refs/heads/feature ${'0'.repeat(40)}\n` }).status, 0, 'other branches are only gated');
  } finally { r.done(); }
});

test('ci-local: an interrupted run ends the running step\'s processes and removes its worktree', async () => {
  const marker = `fleet-ci-test-marker-${process.pid}-${Date.now()}`;
  // The gates' self-test step starts a marked child and hangs, as a stuck e2e step would.
  const r = ciRepo(`// a step that hangs\nimport { spawn } from 'node:child_process';\nspawn(process.execPath, ['-e', 'setTimeout(() => {}, 300000)', '${marker}'], { stdio: 'ignore' });\nsetTimeout(() => {}, 300000);\n`);
  const alive = () => execFileSync('ps', ['-A', '-ww', '-o', 'command='], { encoding: 'utf8' }).split('\n').some((l) => l.includes(marker) && !l.startsWith('ps '));
  const { spawn } = await import('node:child_process');
  const ci = spawn('bash', ['tools/ci-local.sh'], { cwd: r.dir, stdio: 'ignore' });
  const exited = new Promise((res) => ci.once('exit', res));
  try {
    for (let i = 0; i < 600 && !alive(); i++) await new Promise((res) => setTimeout(res, 100));
    assert.ok(alive(), 'the step started');
    ci.kill('SIGTERM');
    await exited;
    for (let i = 0; i < 80 && alive(); i++) await new Promise((res) => setTimeout(res, 100));
    assert.ok(!alive(), 'nothing of the step is left running');
    assert.equal(r.g('worktree', 'list').trim().split('\n').length, 1, 'the temporary worktree is gone');
  } finally {
    // Never leave the nested run behind, even when an assertion above failed (it would hold node --test open).
    if (ci.exitCode === null && ci.signalCode === null) { ci.kill('SIGTERM'); await exited; }
    r.done();
  }
});

test('ci-local: a step past its time limit fails, even when it exits 0 on the TERM, and leaves nothing running', async () => {
  const marker = `fleet-ci-test-limit-${process.pid}-${Date.now()}`;
  // The gates' self-test step hangs, starts a marked child, and exits 0 when it is told to stop.
  const r = ciRepo(`// a step that hangs, then exits 0 on TERM\nimport { spawn } from 'node:child_process';\nspawn(process.execPath, ['-e', 'process.on("SIGTERM",()=>{});setTimeout(() => {}, 300000)', '${marker}'], { stdio: 'ignore' });\nprocess.on('SIGTERM', () => process.exit(0));\nsetTimeout(() => {}, 300000);\n`);
  try {
    const res = spawnSync('bash', ['tools/ci-local.sh', '--no-e2e'], { cwd: r.dir, encoding: 'utf8', env: { ...process.env, CI_LOCAL_TEST_LIMIT: '2' }, timeout: 120_000 });
    assert.match(res.stdout, /gates: self-tests\s+fail \(time limit 2s\)/, res.stdout);
    const ps = execFileSync('ps', ['-A', '-ww', '-o', 'command='], { encoding: 'utf8' });
    assert.ok(!ps.split('\n').some((l) => l.includes(marker) && !l.startsWith('ps ')), 'the child that ignored TERM got KILL');
  } finally { r.done(); }
});

/**
 * Runs local CI in a throwaway repo whose first step's leader records the TERM it gets and keeps running, with a child
 * that ignores TERM; kills the runner the way `kill` says; and returns whether the step was ended with TERM, then KILL.
 */
async function runnerDies(kill, { detached = false } = {}) {
  const marker = `fleet-ci-test-orphan-${process.pid}-${Date.now()}`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-hooks-test-tmp-'));
  const r = ciRepo(`// a step that resists: its leader notes a TERM and keeps going; its child ignores TERM
import fs from 'node:fs';
import { spawn } from 'node:child_process';
fs.writeFileSync(process.env.TMPDIR + '/step.pid', String(process.pid));
process.on('SIGTERM', () => fs.writeFileSync(process.env.TMPDIR + '/step.term', 'yes'));
spawn(process.execPath, ['-e', 'process.on("SIGTERM",()=>{});setTimeout(() => {}, 300000)', '${marker}'], { stdio: 'ignore' });
setTimeout(() => {}, 300000);
`);
  const alive = () => execFileSync('ps', ['-A', '-ww', '-o', 'command='], { encoding: 'utf8' }).split('\n').some((l) => l.includes(marker) && !l.startsWith('ps '));
  // A limit far past the test's own waits bounds anything a failed test leaves running (two hanging steps: about two
  // minutes), and cannot be what passes it.
  const env = { ...process.env, TMPDIR: tmp, CI_LOCAL_TEST_LIMIT: '60' };
  const { spawn } = await import('node:child_process');
  // Only the whole-group test needs the runner in a session of its own; then an interrupted test run takes it along.
  const ci = spawn('bash', ['tools/ci-local.sh', '--no-e2e'], { cwd: r.dir, stdio: 'ignore', env, detached });
  const exited = new Promise((res) => ci.once('exit', res));
  // If this test process is signalled, the nested run goes with it: a detached runner's whole group gets TERM; an
  // attached one gets TERM unless the signal was a terminal's SIGINT, which reached it already.
  const onSignal = (sig) => {
    if (ci.exitCode === null && ci.signalCode === null && (detached || sig !== 'SIGINT')) { try { process.kill(detached ? -ci.pid : ci.pid, 'SIGTERM'); } catch { /* gone */ } }
    process.exit(128 + ({ SIGHUP: 1, SIGINT: 2, SIGTERM: 15 })[sig]);
  };
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, onSignal);
  const stepPid = () => { try { return Number(fs.readFileSync(path.join(tmp, 'step.pid'), 'utf8')); } catch { return 0; } };
  try {
    for (let i = 0; i < 600 && !(alive() && stepPid()); i++) await new Promise((res) => setTimeout(res, 100));
    assert.ok(alive() && stepPid(), 'the step started');
    await kill(ci, tmp);
    await exited;
    for (let i = 0; i < 200 && alive(); i++) await new Promise((res) => setTimeout(res, 100));
    return { ended: !alive(), termed: fs.existsSync(path.join(tmp, 'step.term')) };
  } finally {
    // Whatever happened above, nothing of the step outlives the test: its leader's pid is its group id.
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.off(sig, onSignal);
    if (ci.exitCode === null && ci.signalCode === null) { try { process.kill(detached ? -ci.pid : ci.pid, 'SIGKILL'); } catch { /* gone */ } await exited; }
    const g = stepPid();
    if (g && alive()) { try { process.kill(-g, 'SIGKILL'); } catch { /* already ended */ } }
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
    r.done();
  }
}

test('ci-local: when the runner is killed alone (kill -9), the watchdog ends the step, TERM then KILL', async () => {
  assert.deepEqual(await runnerDies(async (ci) => { ci.kill('SIGKILL'); }), { ended: true, termed: true });
});

test('ci-local: when the runner is killed with its whole process group, the watchdog still ends the step', async () => {
  assert.deepEqual(await runnerDies(async (ci) => { process.kill(-ci.pid, 'SIGKILL'); }, { detached: true }), { ended: true, termed: true });
});

test('ci-local: TERM, then KILL during its own cleanup: the watchdog still ends the step', async () => {
  assert.deepEqual(await runnerDies(async (ci, tmp) => {
    ci.kill('SIGTERM');
    // The runner's cleanup sends the step TERM (the step notes it): only then is it surely inside its cleanup.
    for (let i = 0; i < 100 && !fs.existsSync(path.join(tmp, 'step.term')); i++) await new Promise((res) => setTimeout(res, 100));
    assert.ok(fs.existsSync(path.join(tmp, 'step.term')), 'the runner reached its cleanup');
    try { ci.kill('SIGKILL'); } catch { /* already gone */ }
  }), { ended: true, termed: true });
});

test('ci-local: the test limit can only shorten a step\'s limit, and never reaches a step', () => {
  const src = fs.readFileSync(path.join(ROOT, 'tools/ci-local.sh'), 'utf8');
  assert.match(src, /\[ "\$CI_LOCAL_TEST_LIMIT" -lt "\$limit" \]/, 'only a shorter limit is taken');
  // The stub fails if the variable reached the step, and passes at once otherwise.
  const r = ciRepo("// a quick step that checks its environment\nif (process.env.CI_LOCAL_TEST_LIMIT !== undefined) process.exit(3);\n");
  try {
    for (const value of ['5', 'abc', '00']) {
      const res = spawnSync('bash', ['tools/ci-local.sh', '--no-e2e'], { cwd: r.dir, encoding: 'utf8', env: { ...process.env, CI_LOCAL_TEST_LIMIT: value }, timeout: 120_000 });
      assert.match(res.stdout, /gates: self-tests\s+pass/, `CI_LOCAL_TEST_LIMIT=${value}: ${res.stdout}`);
    }
  } finally { r.done(); }
});

test('ci-local: a step that ends in time but leaves a stubborn child passes, and the child is ended', () => {
  const marker = `fleet-ci-test-stubborn-${process.pid}-${Date.now()}`;
  // The leader exits 0 at once; its child ignores TERM. The limit (3 s) passes while the cleanup waits for that child.
  const r = ciRepo(`// a step that ends in time and leaves a child behind\nimport { spawn } from 'node:child_process';\nspawn(process.execPath, ['-e', 'process.on("SIGTERM",()=>{});setTimeout(() => {}, 60000)', '${marker}'], { stdio: 'ignore' });\nsetTimeout(() => process.exit(0), 1000);\n`);
  try {
    const res = spawnSync('bash', ['tools/ci-local.sh', '--no-e2e'], { cwd: r.dir, encoding: 'utf8', env: { ...process.env, CI_LOCAL_TEST_LIMIT: '3' }, timeout: 120_000 });
    assert.match(res.stdout, /gates: self-tests\s+pass/, res.stdout);
    const ps = execFileSync('ps', ['-A', '-ww', '-o', 'command='], { encoding: 'utf8' });
    assert.ok(!ps.split('\n').some((l) => l.includes(marker) && !l.startsWith('ps ')), 'the stubborn child got KILL');
  } finally { r.done(); }
});

test('ci-local: a runner killed while it ends a step\'s leftovers still has them ended (the watchdog goes last)', async () => {
  const marker = `fleet-ci-test-lastdog-${process.pid}-${Date.now()}`;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-hooks-test-tmp-'));
  // The leader exits 0 at once; its child notes the cleanup's TERM, ignores it, and stays.
  const r = ciRepo(`// a step that leaves a child that notes TERM and stays\nimport { spawn } from 'node:child_process';\nspawn(process.execPath, ['-e', 'process.on("SIGTERM",()=>{require("fs").writeFileSync(process.env.TMPDIR+"/child.term","yes")});setTimeout(() => {}, 60000)', '${marker}'], { stdio: 'ignore' });\nsetTimeout(() => process.exit(0), 500);\n`);
  const alive = () => execFileSync('ps', ['-A', '-ww', '-o', 'command='], { encoding: 'utf8' }).split('\n').some((l) => l.includes(marker) && !l.startsWith('ps '));
  const { spawn } = await import('node:child_process');
  const ci = spawn('bash', ['tools/ci-local.sh', '--no-e2e'], { cwd: r.dir, stdio: 'ignore', env: { ...process.env, TMPDIR: tmp, CI_LOCAL_TEST_LIMIT: '60' } });
  const exited = new Promise((res) => ci.once('exit', res));
  try {
    // Once the child noted a TERM, the runner is inside its cleanup of the step: kill it there.
    for (let i = 0; i < 300 && !fs.existsSync(path.join(tmp, 'child.term')); i++) await new Promise((res) => setTimeout(res, 100));
    assert.ok(fs.existsSync(path.join(tmp, 'child.term')), 'the runner began ending the step\'s leftovers');
    ci.kill('SIGKILL');
    await exited;
    for (let i = 0; i < 150 && alive(); i++) await new Promise((res) => setTimeout(res, 100));
    assert.ok(!alive(), 'the watchdog, still alive, ended the leftover');
  } finally {
    if (ci.exitCode === null && ci.signalCode === null) { ci.kill('SIGKILL'); await exited; }
    if (alive()) for (const l of execFileSync('ps', ['-A', '-ww', '-o', 'pid=,command='], { encoding: 'utf8' }).split('\n')) if (l.includes(marker) && !l.includes('ps ')) { try { process.kill(Number(l.trim().split(' ')[0]), 'SIGKILL'); } catch { /* gone */ } }
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
    r.done();
  }
});

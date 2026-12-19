// Tests for local CI and the git pre-push hook, in throwaway git repositories (never this checkout, never ~/.fleet).
// The Claude Code hooks' tests are in agent-hooks.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, tempRepo } from './temp-repo.testkit.mjs';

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

test('ci-local: a run removes only its own worktree entry, never another whose folder this machine cannot see', () => {
  const r = ciRepo('process.exit(1);\n');
  const gone = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-hooks-test-gone-'));
  try {
    // As a container's run looks from the host, or every host worktree from a container: a prune would drop it.
    r.g('worktree', 'add', '-q', '--detach', path.join(gone, 'wt'));
    fs.rmSync(gone, { recursive: true, force: true });
    assert.match(r.g('worktree', 'list', '--porcelain'), /prunable/);
    const run = spawnSync('bash', ['tools/ci-local.sh', '--no-e2e'], { cwd: r.dir, encoding: 'utf8', timeout: 120_000 });
    assert.match(run.stdout, /local-ci: (fail|partial)/, run.stdout + run.stderr);
    const left = r.g('worktree', 'list').trim().split('\n');
    assert.equal(left.length, 2, `the other entry stays and the run's own is gone: ${left.join('\n')}`);
    assert.ok(left.some((l) => l.includes(path.join(gone, 'wt')) || l.includes('prunable')), left.join('\n'));
  } finally { r.done(); fs.rmSync(gone, { recursive: true, force: true }); }
});

test('ci-local: a run whose worktree lost its .git still drops its own entry, and only by its path', () => {
  // The first `worktree remove` then fails ("validation failed"): the folder goes, then its entry, by its path.
  const r = ciRepo("import fs from 'node:fs';\nfs.rmSync('.git', { force: true });\nprocess.exit(1);\n");
  const gone = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-hooks-test-gone-'));
  try {
    r.g('worktree', 'add', '-q', '--detach', path.join(gone, 'wt'));
    fs.rmSync(gone, { recursive: true, force: true });
    const run = spawnSync('bash', ['tools/ci-local.sh', '--no-e2e'], { cwd: r.dir, encoding: 'utf8', timeout: 120_000 });
    assert.match(run.stdout, /local-ci: (fail|partial)/, run.stdout + run.stderr);
    const left = r.g('worktree', 'list').trim().split('\n');
    assert.equal(left.length, 2, `the run's entry is gone and the other one stays: ${left.join('\n')}`);
    assert.ok(left.some((l) => l.includes('prunable') || l.includes(path.join(gone, 'wt'))), left.join('\n'));
  } finally { r.done(); fs.rmSync(gone, { recursive: true, force: true }); }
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

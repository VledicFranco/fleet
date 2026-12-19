// Tests for the Claude Code hooks (SessionStart and Stop): their decisions as pure functions, and their behaviour in
// throwaway git repositories and worktrees (never this checkout, never ~/.fleet), the hook scripts run end to end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { summaryLines, gather, hooksOn } from './session-start.mjs';
import { shouldRun, afterRed, afterGreen, treeKey, hookRoot, isMainCheckout, readInput, lstartMs, gateEnv, SCRUB, SCRUB_PREFIX, MAX_SENDS } from './stop-gates.mjs';
import { ROOT, tempRepo, claudeLock } from './temp-repo.testkit.mjs';

test('session-start: says where the branch stands, the CI verdict and the live Fleet warning', () => {
  const lines = summaryLines({ root: '/w/mine', branch: 'main', ahead: 2, behind: 0, dirty: 3, ci: { verdict: 'pass', minutesAgo: 4 }, liveNode: 4242, nextAdr: 'ADR-005', hooksPath: true });
  assert.equal(lines.length, 5);
  assert.match(lines[1], /^- Branch main in \/w\/mine: 2 ahead \/ 0 behind origin\/main as of the last fetch; 3 uncommitted/);
  assert.match(lines[2], /pass, 4 min ago/);
  assert.match(lines[3], /pid 4242.*never kill by pattern/);
  assert.match(lines[4], /gh issue list --label roadmap.*ADR-005/);
  const none = summaryLines({ branch: null, ahead: null, behind: null, dirty: 0, ci: null, liveNode: null, nextAdr: 'ADR-001', hooksPath: false });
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

test('session-start: the hooks are on whether install.sh or a Claude Code worktree wrote core.hooksPath', () => {
  const has = (p) => p === path.join('/clone', 'tools', 'hooks', 'pre-push');
  assert.equal(hooksOn('tools/hooks'), true, 'what install.sh writes');
  assert.equal(hooksOn('/clone/tools/hooks', ['/wt', '/clone'], has), true, 'what EnterWorktree rewrites it to');
  assert.equal(hooksOn('/clone/tools/hooks/', ['/clone'], has), true);
  assert.equal(hooksOn('/clone/tools/hooks', ['/clone'], () => false), false, 'no pre-push there');
  assert.equal(hooksOn('/other-repo/tools/hooks', ['/wt', '/clone'], () => true), false, 'another repository\'s hooks');
  assert.equal(hooksOn(null), false, 'unset');
  assert.equal(hooksOn('.githooks'), false, 'another hooks folder');
  assert.equal(hooksOn('elsewhere/tools/hooks'), false, 'a relative path that is not ours');
  const r = tempRepo();
  try {
    fs.mkdirSync(path.join(r.dir, 'tools', 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(r.dir, 'tools', 'hooks', 'pre-push'), '#!/bin/sh\n');
    r.g('config', 'core.hooksPath', path.join(r.dir, 'tools', 'hooks'));
    assert.equal(gather(r.dir, os.tmpdir(), {}).hooksPath, true);
    const link = `${r.dir}-link`;
    fs.symlinkSync(r.dir, link);
    try { assert.equal(hooksOn(path.join(link, 'tools', 'hooks'), [r.dir]), true, 'the same folder through a symlink'); } finally { fs.rmSync(link); }
    assert.match(summaryLines({ branch: 'main', ahead: 0, behind: 0, dirty: 0, ci: null, liveNode: null, nextAdr: 'ADR-001', hooksPath: false }).join('\n'), /hooks are off.*the owner's to do/);
  } finally { r.done(); }
});

test('session-start: says when origin/main has newer rules, and counts its ADRs for the next number', () => {
  const r = tempRepo();
  try {
    fs.mkdirSync(path.join(r.dir, 'docs', 'decisions'), { recursive: true });
    fs.writeFileSync(path.join(r.dir, 'docs', 'decisions', 'ADR-001-a.md'), 'a\n');
    fs.writeFileSync(path.join(r.dir, 'CLAUDE.md'), 'old rules\n');
    r.g('add', '.');
    r.g('commit', '-q', '-m', 'base');
    const base = r.g('rev-parse', 'HEAD').trim();
    fs.writeFileSync(path.join(r.dir, 'docs', 'decisions', 'ADR-002-b.md'), 'b\n');
    fs.writeFileSync(path.join(r.dir, 'CLAUDE.md'), 'new rules\n');
    r.g('add', '.');
    r.g('commit', '-q', '-m', 'main moved on');
    r.g('update-ref', 'refs/remotes/origin/main', 'HEAD');
    r.g('reset', '-q', '--hard', base);
    const f = gather(r.dir, os.tmpdir(), {});
    assert.equal(f.nextAdr, 'ADR-003', 'origin/main took ADR-002 already');
    assert.equal(f.staleRules, 1, 'CLAUDE.md changed on origin/main');
    assert.match(summaryLines(f).join('\n'), /older than origin\/main's.*git show origin\/main:CLAUDE.md.*the owner's/);
    r.g('reset', '-q', '--hard', 'origin/main');
    assert.equal(gather(r.dir, os.tmpdir(), {}).staleRules, 0, 'up to date: no warning');
  } finally { r.done(); }
});

test('session-start: never more than seven lines, and from a worktree it finds the clone\'s hooks and its own state', () => {
  const all = summaryLines({ branch: 'b', ahead: 1, behind: 2, dirty: 3, ci: { verdict: 'fail', minutesAgo: 1 }, liveNode: 7, nextAdr: 'ADR-009', hooksPath: false, staleRules: 4, rulesFromClone: true });
  assert.ok(all.length <= 7, `${all.length} lines`);
  assert.match(all.join('\n'), /older than origin\/main's.*owner's/);
  assert.match(summaryLines({ branch: 'b', ahead: 0, behind: 0, dirty: 0, ci: null, liveNode: null, nextAdr: 'ADR-001', hooksPath: true, staleRules: 1, rulesFromClone: false }).join('\n'), /Rebase your branch on origin\/main/);
  const r = tempRepo();
  const wtParent = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-hooks-test-wt-'));
  try {
    fs.mkdirSync(path.join(r.dir, 'tools', 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(r.dir, 'tools', 'hooks', 'pre-push'), '#!/bin/sh\n');
    r.g('add', '.');
    r.g('commit', '-q', '-m', 'hooks');
    r.g('config', 'core.hooksPath', path.join(r.dir, 'tools', 'hooks'));
    const wt = path.join(wtParent, 'wt');
    r.g('worktree', 'add', '-q', '-b', 'side', wt);
    fs.writeFileSync(path.join(wt, 'work.txt'), 'x');
    const f = gather(wt, os.tmpdir(), {});
    assert.equal(f.branch, 'side', "the worktree's own branch");
    assert.equal(f.dirty, 1, "the worktree's own changes");
    assert.equal(f.hooksPath, true, "core.hooksPath names the clone's tools/hooks: on");
    assert.equal(f.rulesFromClone, false, 'launched in the worktree: its rules are its branch\'s');
    assert.equal(gather(wt, os.tmpdir(), { CLAUDE_PROJECT_DIR: r.dir }).rulesFromClone, true, 'launched in the clone: the clone\'s rules');
    // origin/main changes CLAUDE.md; the worktree is up to date, the clone is not: the session launched in the clone
    // was given the old rules, wherever it works now.
    fs.writeFileSync(path.join(wt, 'CLAUDE.md'), 'new rules\n');
    execFileSync('git', ['add', 'CLAUDE.md'], { cwd: wt });
    execFileSync('git', ['commit', '-q', '-m', 'rules'], { cwd: wt });
    r.g('update-ref', 'refs/remotes/origin/main', 'side');
    assert.ok(gather(wt, os.tmpdir(), { CLAUDE_PROJECT_DIR: r.dir }).staleRules > 0, 'launched in the stale clone: warned');
    assert.equal(gather(wt, os.tmpdir(), {}).staleRules, 0, 'launched in the up-to-date worktree: not warned');
    assert.equal(isMainCheckout(r.dir), true);
    assert.equal(isMainCheckout(wt), false);
    assert.equal(isMainCheckout(wtParent), false, 'not a git checkout');
  } finally { r.done(); fs.rmSync(wtParent, { recursive: true, force: true }); }
});

test('stop-gates: reads a lock\'s start time as Claude Code writes it (C locale, UTC)', () => {
  assert.equal(lstartMs('Mon Dec 14 19:11:12 2026'), Date.UTC(2026, 11, 14, 19, 11, 12));
  assert.equal(lstartMs('Tue Dec  1 09:05:07 2026   '), Date.UTC(2026, 11, 1, 9, 5, 7), 'ps pads the day and the end');
  assert.equal(lstartMs('lun. 14 déc. 19:11:12 2026'), null, 'another locale is not the lock\'s form');
  assert.equal(lstartMs('Mon 14 Dec 19:11:12 2026'), null);
  assert.equal(lstartMs(null), null);
  assert.equal(lstartMs('x'), null);
});

test('stop-gates: the gates get the session\'s environment without what local CI strips', () => {
  const env = { PATH: '/bin', HOME: '/h', FLEETING: 'kept', FLEET_OWNER_TOKEN: 'o', FLEET_API_TOKEN: 'a', FAKE_CLAUDE_MODE: 'm', GATES_ROOT: '/elsewhere', ...Object.fromEntries(SCRUB.map((k) => [k, 'secret'])) };
  assert.deepEqual(gateEnv(env, '/w/mine'), { PATH: '/bin', HOME: '/h', FLEETING: 'kept', GATES_ROOT: '/w/mine' });
  assert.equal(env.GH_TOKEN, 'secret', 'the session\'s own environment is untouched');
  // One list in two languages: the hook's must be local CI's, less its own test variable.
  const ci = /^SCRUB=\(([^)]*)\)/m.exec(fs.readFileSync(path.join(ROOT, 'tools', 'ci-local.sh'), 'utf8'))[1].split(/\s+/).filter(Boolean);
  assert.deepEqual([...SCRUB].sort(), ci.filter((k) => k !== 'CI_LOCAL_TEST_LIMIT').sort());
  assert.ok(fs.readFileSync(path.join(ROOT, 'tools', 'ci-local.sh'), 'utf8').includes(`grep -E '${SCRUB_PREFIX.source}'`), 'and the same prefixes');
});

test('hooks: a missing, malformed or non-object input is an empty one', () => {
  for (const text of ['', 'null', '42', '"cwd"', '[1]', '{not json']) assert.deepEqual(readInput(text), {}, text);
  assert.deepEqual(readInput('{"cwd":"/x"}'), { cwd: '/x' });
});

test('stop-gates: checks the worktree this session locked, never another agent\'s', () => {
  const r = tempRepo();
  const other = tempRepo();
  const wtParent = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-hooks-test-wt-'));
  try {
    const mine = path.join(wtParent, 'mine');
    const theirs = path.join(wtParent, 'theirs');
    const loose = path.join(wtParent, 'loose');
    r.g('worktree', 'add', '-q', '-b', 'mine', mine);
    r.g('worktree', 'add', '-q', '-b', 'theirs', theirs);
    r.g('worktree', 'add', '-q', '-b', 'loose', loose);
    r.g('worktree', 'lock', '--reason', 'claude session mine (pid 4242 start Mon Dec 14 19:11:12 2026)', mine);
    r.g('worktree', 'lock', '--reason', 'claude session theirs (pid 5151 start Mon Dec 14 19:11:12 2026)', theirs);
    fs.mkdirSync(path.join(mine, 'sub'));
    const env = { CLAUDE_PROJECT_DIR: r.dir };
    const me = () => [4242, 1000];
    const nobody = () => [1000];
    const real = (p) => fs.realpathSync.native(p);
    const started = () => 'Mon Dec 14 19:11:12 2026';
    const at = (input, anc, startOf = started) => real(hookRoot(input, env, undefined, anc, startOf));
    assert.equal(at({ cwd: path.join(mine, 'sub') }, me), real(mine), 'my locked worktree, at its top');
    // Standing anywhere else, the session's work is still in its one locked worktree.
    for (const [cwd, why] of [[theirs, "another session's worktree"], [loose, 'an unlocked worktree'], [r.dir, "the clone's own checkout"], [other.dir, 'another repository'], [wtParent, 'not a git checkout'], [42, 'a malformed cwd'], [undefined, 'no cwd']]) {
      assert.equal(at(cwd === undefined ? {} : { cwd }, me), real(mine), `${why}: my locked worktree`);
    }
    // A session with no locked worktree here: the launch folder, never another agent's worktree.
    assert.equal(at({ cwd: theirs }, nobody), real(r.dir), "another session's worktree: the launch folder");
    assert.equal(at({ cwd: loose }, nobody), real(r.dir), 'an unlocked worktree: the launch folder');
    assert.equal(at({ cwd: mine }, me, () => 'Tue Dec 15 08:00:00 2026'), real(r.dir), 'my pid, another start: a dead session\'s lock, its pid reused');
    assert.equal(at({ cwd: mine }, me, () => 'Mon Dec 14  19:11:12 2026  '), real(mine), 'the same start, spaced as ps pads it');
    assert.equal(at({ cwd: mine }, me, () => 'Mon Dec 14 19:11:14 2026'), real(mine), 'two seconds off: a clock step, still mine');
    assert.equal(at({ cwd: mine }, me, () => 'Mon Dec 14 19:11:15 2026'), real(r.dir), 'three seconds off: another process');
    assert.equal(at({ cwd: mine }, me, () => null), real(r.dir), 'no start known for the pid: not mine');
    r.g('worktree', 'unlock', mine);
    r.g('worktree', 'lock', '--reason', 'claude session mine (pid 4242)', mine);
    assert.equal(at({ cwd: mine }, me), real(r.dir), 'a lock without a start time never counts');
    r.g('worktree', 'unlock', mine);
    r.g('worktree', 'lock', '--reason', 'claude session mine (pid 4242 start Mon Dec 14 19:11:12 2026)', mine);
    r.g('worktree', 'lock', '--reason', 'claude session loose (pid 4242 start Mon Dec 14 19:11:12 2026)', loose);
    assert.equal(at({ cwd: r.dir }, me), real(r.dir), 'two worktrees locked by me and standing in neither: the launch folder');
    assert.equal(at({ cwd: loose }, me), real(loose), 'standing in one of them: that one');
    r.g('worktree', 'unlock', loose);
    // An isolated subagent's worktree is locked with this session's pid too, but it is the subagent's (ADR-014, 3 and 5).
    r.g('worktree', 'lock', '--reason', 'claude agent agent-x (pid 4242 start Mon Dec 14 19:11:12 2026)', loose);
    assert.equal(at({ cwd: r.dir }, me), real(mine), "standing in the clone: my session's worktree, not my subagent's");
    assert.equal(at({ cwd: loose }, me), real(mine), "standing in my subagent's worktree: still my session's");
    r.g('worktree', 'unlock', mine);
    assert.equal(at({ cwd: loose }, me), real(r.dir), "only my subagent's worktree is locked: the launch folder");
    r.g('worktree', 'unlock', loose);
    r.g('worktree', 'lock', '--reason', 'claude session mine (pid 4242 start Mon Dec 14 19:11:12 2026)', mine);
    assert.equal(hookRoot({}, {}, '/somewhere'), '/somewhere', 'no CLAUDE_PROJECT_DIR: the process cwd');
    for (const w of [mine, theirs]) r.g('worktree', 'unlock', w);
  } finally { r.done(); other.done(); fs.rmSync(wtParent, { recursive: true, force: true }); }
});

test('hooks: run nothing in a folder the session only reads, from their settings command down to ps', () => {
  const r = tempRepo();
  const wtParent = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-hooks-test-wt-'));
  try {
    // The launch folder holds the hooks, as this repository does, and stand-in gates; one worktree is locked for this
    // session (the test is the hooks' parent), so hookRoot's ps calls run, and it has a change, so the Stop hook runs
    // its gates; a live node.lock makes session-start's ps call run too.
    fs.mkdirSync(path.join(r.dir, 'tools', 'hooks'), { recursive: true });
    fs.mkdirSync(path.join(r.dir, 'tools', 'gates'), { recursive: true });
    for (const f of ['session-start.mjs', 'stop-gates.mjs']) fs.copyFileSync(path.join(ROOT, 'tools', 'hooks', f), path.join(r.dir, 'tools', 'hooks', f));
    fs.writeFileSync(path.join(r.dir, 'tools', 'gates', 'run-gates.mjs'), "console.log('✓ G-STAND-IN');\n");
    r.g('add', '.');
    r.g('commit', '-q', '-m', 'hooks and stand-in gates');
    const wt = path.join(wtParent, 'wt');
    r.g('worktree', 'add', '-q', '-b', 'mine', wt);
    r.g('worktree', 'lock', '--reason', claudeLock('wt', process.pid), wt);
    fs.writeFileSync(path.join(wt, 'work.txt'), 'x');
    const ranGates = path.join(wt, 'tmp', '.cache', 'stop-gates.json');
    const nodeData = path.join(wtParent, 'node-data');
    fs.mkdirSync(nodeData);
    fs.writeFileSync(path.join(nodeData, 'node.lock'), JSON.stringify({ pid: process.pid }));
    // The folder the session stands in (something it reads) holds a planted git, ps and node; PATH looks in `.` first.
    const planted = path.join(wtParent, 'download');
    const ran = path.join(wtParent, 'planted-ran');
    fs.mkdirSync(planted);
    for (const name of ['git', 'ps', 'node']) fs.writeFileSync(path.join(planted, name), `#!/bin/sh\necho ${name} >> '${ran}'\nexit 1\n`, { mode: 0o755 });
    const env = { ...process.env, PATH: `.${path.delimiter}${process.env.PATH}`, CLAUDE_PROJECT_DIR: r.dir, HOME: wtParent, FLEET_NODE_DATA: nodeData };
    const input = JSON.stringify({ cwd: planted, session_id: 's' });
    const settings = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude', 'settings.json'), 'utf8'));
    const planted_ran = () => (fs.existsSync(ran) ? fs.readFileSync(ran, 'utf8') : '');
    // As Claude Code runs them (the settings command, in the session's folder), and the scripts alone from there.
    const linked = path.join(wtParent, 'launch-link');
    fs.symlinkSync(r.dir, linked);
    const ways = {
      settings: (event) => spawnSync('/bin/sh', ['-c', settings.hooks[event][0].hooks[0].command], { cwd: planted, env, input, encoding: 'utf8' }),
      'settings, launched through a symlink': (event) => spawnSync('/bin/sh', ['-c', settings.hooks[event][0].hooks[0].command], { cwd: planted, env: { ...env, CLAUDE_PROJECT_DIR: linked }, input, encoding: 'utf8' }),
      script: (event) => spawnSync(process.execPath, [path.join(r.dir, 'tools', 'hooks', event === 'Stop' ? 'stop-gates.mjs' : 'session-start.mjs')], { cwd: planted, env, input, encoding: 'utf8' }),
    };
    for (const [way, run] of Object.entries(ways)) {
      const start = run('SessionStart');
      assert.equal(planted_ran(), '', `${way}, SessionStart: a planted program ran`);
      assert.match(start.stdout, /Branch mine/, `${way}, SessionStart ran and reports on the session's worktree: ${start.stdout}${start.stderr}`);
      assert.ok([wt, fs.realpathSync.native(wt)].some((p) => start.stdout.includes(`Branch mine in ${p}:`)), `${way}, and names it: ${start.stdout}`);
      fs.rmSync(path.join(wt, 'tmp'), { recursive: true, force: true });
      const stop = run('Stop');
      assert.equal(planted_ran(), '', `${way}, Stop: a planted program ran`);
      assert.equal(stop.status, 0, `${way}, Stop: ${stop.stderr}`);
      assert.equal(fs.existsSync(ranGates), true, `${way}, Stop ran the session's gates`);
    }
    // A launch folder unset, empty or gone: exit 1, which never blocks a stop (dash's failed cd exits 2, which blocks
    // every stop), and no node is looked up in the session's folder.
    const shells = ['/bin/sh', '/bin/dash', '/bin/bash', '/bin/zsh'].filter((sh) => fs.existsSync(sh));
    for (const sh of shells) for (const launch of [undefined, '', path.join(wtParent, 'gone')]) for (const event of ['SessionStart', 'Stop']) {
      const e = { ...env };
      if (launch === undefined) delete e.CLAUDE_PROJECT_DIR; else e.CLAUDE_PROJECT_DIR = launch;
      const out = spawnSync(sh, ['-c', settings.hooks[event][0].hooks[0].command], { cwd: planted, env: e, input, encoding: 'utf8' });
      assert.equal(out.status, 1, `${sh}, ${event}, launch folder ${JSON.stringify(launch)}: ${out.status} ${out.stderr}`);
      assert.equal(planted_ran(), '', `${sh}, ${event}, launch folder ${JSON.stringify(launch)}: a planted program ran`);
    }
  } finally {
    r.done();
    fs.rmSync(wtParent, { recursive: true, force: true });
  }
});

test('stop-gates: the worktree holding cwd is the longest that contains it, and no worktree path can forge a lock', () => {
  const r = tempRepo();
  const wtParent = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-hooks-test-wt-'));
  try {
    const real = (p) => fs.realpathSync.native(p);
    const at = (cwd) => real(hookRoot({ cwd }, { CLAUDE_PROJECT_DIR: r.dir }));
    // Where Claude Code makes them: inside the clone's own folder, two of them this session's.
    const a = path.join(r.dir, '.claude', 'worktrees', 'a');
    const b = path.join(r.dir, '.claude', 'worktrees', 'b');
    r.g('worktree', 'add', '-q', '-b', 'a', a);
    r.g('worktree', 'add', '-q', '-b', 'b', b);
    r.g('worktree', 'lock', '--reason', claudeLock('a', process.ppid), a);
    r.g('worktree', 'lock', '--reason', claudeLock('b', process.ppid), b);
    fs.mkdirSync(path.join(b, 'sub'));
    fs.mkdirSync(`${a}-x`);
    assert.equal(at(path.join(b, 'sub')), real(b), 'b holds cwd, though the clone\'s folder holds it too');
    assert.equal(at(`${a}-x`), real(r.dir), 'a sibling folder whose name starts with a worktree\'s is not in it');
    // A worktree whose path carries a forged lock line for this session is not taken for this session's. With no other
    // lock of this session, a parse that took the forged line would return the forged worktree.
    r.g('worktree', 'unlock', a);
    r.g('worktree', 'unlock', b);
    const forged = path.join(wtParent, `evil\nlocked ${claudeLock('forged', process.ppid)}`);
    r.g('worktree', 'add', '-q', '-b', 'evil', forged);
    assert.equal(at(forged), real(r.dir), 'a forged lock in a path');
  } finally {
    r.done();
    fs.rmSync(wtParent, { recursive: true, force: true });
  }
});

test('stop-gates: the hook itself runs the gates in its own session\'s worktree and leaves another agent\'s alone', () => {
  const r = tempRepo();
  const wtParent = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-hooks-test-wt-'));
  try {
    // Stand-in gates: red when a file named RED is in the checkout.
    fs.mkdirSync(path.join(r.dir, 'tools', 'gates'), { recursive: true });
    fs.writeFileSync(path.join(r.dir, 'tools', 'gates', 'run-gates.mjs'), "import fs from 'node:fs';\nif (process.env.GH_TOKEN || process.env.ANTHROPIC_API_KEY || process.env.FLEET_OWNER_TOKEN) { console.log('✗ G-LEAK\\n    a credential reached the gates'); process.exit(1); }\nif (fs.existsSync('RED')) { console.log('✗ G-STAND-IN\\n    red here'); process.exit(1); }\nconsole.log('✓ G-STAND-IN');\n");
    r.g('add', '.');
    r.g('commit', '-q', '-m', 'stand-in gates');
    const mine = path.join(wtParent, 'mine');
    const theirs = path.join(wtParent, 'theirs');
    r.g('worktree', 'add', '-q', '-b', 'mine', mine);
    r.g('worktree', 'add', '-q', '-b', 'theirs', theirs);
    // The spawned hook's ancestors include this test process: a lock naming it is "this session's".
    r.g('worktree', 'lock', '--reason', claudeLock('mine', process.pid), mine);
    r.g('worktree', 'lock', '--reason', 'claude session theirs (pid 1 start x)', theirs);
    const hook = path.join(ROOT, 'tools', 'hooks', 'stop-gates.mjs');
    const run = (cwd) => spawnSync(process.execPath, [hook], { cwd: r.dir, encoding: 'utf8', input: JSON.stringify({ session_id: 's', cwd }), env: { ...process.env, CLAUDE_PROJECT_DIR: r.dir, GH_TOKEN: 'x', ANTHROPIC_API_KEY: 'x', FLEET_OWNER_TOKEN: 'x' } });
    const cache = (dir) => fs.existsSync(path.join(dir, 'tmp', '.cache', 'stop-gates.json'));
    fs.writeFileSync(path.join(theirs, 'RED'), 'x');
    const t = run(theirs);
    assert.equal(t.status, 0, `another agent's red worktree does not hold this session back: ${t.stderr}`);
    assert.equal(cache(theirs), false, 'and nothing is written there');
    fs.writeFileSync(path.join(mine, 'RED'), 'x');
    const red = run(mine);
    assert.equal(red.status, 2, 'my red worktree sends me back');
    assert.match(red.stderr, /G-STAND-IN/);
    fs.rmSync(path.join(mine, 'RED'));
    fs.writeFileSync(path.join(mine, 'work.txt'), 'x');
    const green = run(mine);
    assert.equal(green.status, 0, `green, and no credential reached the gates: ${green.stderr}`);
    assert.equal(cache(mine), true, 'the verdict is kept in my worktree');
    assert.doesNotMatch(red.stderr, /clone's own checkout/, 'my worktree is mine to fix');
    fs.writeFileSync(path.join(mine, 'RED'), 'x');
    const fromClone = run(r.dir);
    assert.equal(fromClone.status, 2, "standing in the clone, my red worktree is still checked");
    assert.ok([mine, fs.realpathSync.native(mine)].some((p) => fromClone.stderr.includes(`red for ${p}.`)), `and the message names it: ${fromClone.stderr}`);
    fs.rmSync(path.join(mine, 'RED'));
    r.g('worktree', 'unlock', mine);
    // My isolated subagent's worktree, locked with this session's pid: its red is not this session's, standing in the clone.
    const agent = path.join(wtParent, 'agent');
    r.g('worktree', 'add', '-q', '-b', 'agent', agent);
    r.g('worktree', 'lock', '--reason', claudeLock('agent-x', process.pid, 'agent'), agent);
    fs.writeFileSync(path.join(agent, 'RED'), 'x');
    const sub = run(r.dir);
    assert.equal(sub.status, 0, `my subagent's red worktree does not hold this session back: ${sub.stderr}`);
    assert.equal(cache(agent), false, 'and nothing is written there');
    r.g('worktree', 'unlock', agent);
    fs.writeFileSync(path.join(r.dir, 'RED'), 'x');
    const clone = run(theirs);
    assert.equal(clone.status, 2, 'with no worktree of mine, the launch folder is checked');
    assert.match(clone.stderr, /clone's own checkout.*tell the owner/, "and the agent is told those files are the owner's");
    r.g('worktree', 'unlock', theirs);
  } finally { r.done(); fs.rmSync(wtParent, { recursive: true, force: true }); }
});

test('session-start: the hook itself reads a slow or large input and reports on the session\'s worktree', async () => {
  const r = tempRepo();
  const wtParent = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-hooks-test-wt-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-hooks-home-'));
  try {
    const wt = path.join(wtParent, 'wt');
    const second = path.join(wtParent, 'second');
    r.g('worktree', 'add', '-q', '-b', 'mybranch', wt);
    r.g('worktree', 'add', '-q', '-b', 'second', second);
    // Two worktrees of this session: only the input's cwd can say which one it is in (no single-worktree fallback).
    r.g('worktree', 'lock', '--reason', claudeLock('wt', process.pid), wt);
    r.g('worktree', 'lock', '--reason', claudeLock('second', process.pid), second);
    const hook = path.join(ROOT, 'tools', 'hooks', 'session-start.mjs');
    const env = { ...process.env, CLAUDE_PROJECT_DIR: r.dir, FLEET_NODE_DATA: home, HOME: home };
    const input = JSON.stringify({ session_id: 's', cwd: wt, pad: 'x'.repeat(1 << 20) });
    const large = spawnSync(process.execPath, [hook], { cwd: r.dir, encoding: 'utf8', input, env });
    assert.match(large.stdout.split('\n')[1], /Branch mybranch/, `a 1 MB input: ${large.stdout}`);
    // Written in two parts with a pause, as a slow writer would.
    const slow = await new Promise((resolve) => {
      const child = spawn(process.execPath, [hook], { cwd: r.dir, env });
      let out = '';
      child.stdout.on('data', (d) => { out += d; });
      child.on('close', () => resolve(out));
      child.stdin.write(input.slice(0, 100));
      setTimeout(() => child.stdin.end(input.slice(100)), 300);
    });
    assert.match(slow.split('\n')[1], /Branch mybranch/, `a slow input: ${slow}`);
    // Another time zone (nine hours from UTC, a made-up name) and locale in the session's environment: the lock is still read as Claude Code wrote it.
    const foreign = spawnSync(process.execPath, [hook], { cwd: r.dir, encoding: 'utf8', input, env: { ...env, TZ: 'XST-9', LANG: 'fr_FR.UTF-8', LC_ALL: 'fr_FR.UTF-8', LC_TIME: 'fr_FR.UTF-8' } });
    assert.match(foreign.stdout.split('\n')[1], /Branch mybranch/, `TZ=XST-9, fr_FR: ${foreign.stdout}`);
    for (const w of [wt, second]) r.g('worktree', 'unlock', w);
  } finally { r.done(); fs.rmSync(wtParent, { recursive: true, force: true }); fs.rmSync(home, { recursive: true, force: true }); }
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

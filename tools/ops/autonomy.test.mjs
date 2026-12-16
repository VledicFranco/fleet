// Tests for the autonomous lane's classifier: what it lets through, and every way it sends a change to the owner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { classify, parseGitlinks, parseNameStatus, parseNumstat, read, rfcOutsideTasks, MAX_LINES } from './autonomy.mjs';

const ok = { switchValue: 'on', fastForward: true, files: [{ status: 'M', path: 'packages/web/src/kit/format.ts' }, { status: 'A', path: 'packages/web/src/kit/more.test.ts' }], lines: 40, rfcOutsideTasks: false, ciGreen: true };
const why = (over) => classify({ ...ok, ...over }).reasons.join('\n');

test('a standard change goes through the lane', () => {
  assert.deepEqual(classify(ok), { lane: 'autonomous', reasons: [], attention: [] });
  const att = classify({ ...ok, files: [{ status: 'M', path: 'packages/node/src/daemon/daemon.ts' }] });
  assert.deepEqual([att.lane, att.attention.length], ['autonomous', 1], 'daemon.ts stays in the lane, flagged for the review');
  const moved = classify({ ...ok, files: [{ status: 'R090', path: 'packages/node/src/daemon/supervisor.ts', oldPath: 'packages/node/src/daemon/daemon.ts' }] });
  assert.equal(moved.attention.length, 1, 'a rename away from a flagged file is still flagged');
  assert.equal(classify({ ...ok, files: [{ status: 'M', path: 'packages/node/src/session/managed-session.ts' }] }).attention.length, 1, 'managed-session.ts writes the supervisor\'s MCP config');
});

test('the switch, the fast-forward and local CI each close it', () => {
  assert.match(why({ switchValue: null }), /switched off/);
  assert.match(why({ switchValue: 'On' }), /switched off/);
  assert.match(why({ fastForward: false }), /fast-forward/);
  assert.match(why({ ciGreen: false }), /local CI/);
  assert.match(why({ files: [] }), /nothing to push/);
  assert.match(why({ lines: MAX_LINES + 1 }), /lines change/);
});

test('the rules, dependencies and the code that holds the scope rules are the owner\'s', () => {
  for (const p of ['packages/hub/src/api/accounts.ts', 'packages/hub/src/api/server.ts', '.gitattributes', 'packages/e2e/playwright.config.ts', 'packages/e2e/src/harness.ts', 'packages/terminal/src/proctree.ts', 'CLAUDE.md', 'packages/web/CLAUDE.md', '.claude/settings.json', '.github/workflows/ci.yml', 'tools/gates/fca.mjs', 'tools/ops/autonomy.mjs', 'docs/standards/architecture.md', 'docs/decisions/ADR-001-x.md', 'package.json', 'packages/hub/package.json', 'package-lock.json', 'packages/hub/src/auth/auth.ts', 'packages/hub/src/rules/arbitration.ts', 'packages/claude/src/launch.ts', 'packages/node/src/accounts/dirs.ts', 'packages/mcp/src/tools.ts', 'packages/e2e/tests/live.spec.ts',
    'packages/keeper/src/run/hub-keeper.ts', 'packages/keeper/src/releases/procs.ts', 'packages/hub/src/keeper/channel.ts', 'packages/node/src/keeper/channel.ts', 'packages/hub/src/fleet/releases.ts', 'packages/protocol/src/keeper.ts', 'packages/e2e/src/repo.ts']) {
    assert.equal(classify({ ...ok, files: [{ status: 'M', path: p }] }).lane, 'owner', p);
  }
  for (const p of ['packages/node/src/daemon/extras.ts', 'packages/node/src/daemon/update.ts', 'packages/node/src/session/signals.ts']) {
    const v = classify({ ...ok, files: [{ status: 'M', path: p }] });
    assert.ok(v.lane === 'autonomous' && v.attention.some((a) => a.includes(p)), `${p} is named for the reviewer`);
  }
  assert.equal(classify({ ...ok, files: [{ status: 'R100', path: 'packages/web/src/x.ts', oldPath: 'tools/x.mjs' }] }).lane, 'owner', 'a rename out of tools/ is a change to tools/');
});

test('held tests may gain a sibling but not change; no test is deleted', () => {
  assert.equal(classify({ ...ok, files: [{ status: 'M', path: 'packages/e2e/tests/hygiene.spec.ts' }] }).lane, 'owner');
  assert.equal(classify({ ...ok, files: [{ status: 'A', path: 'packages/e2e/tests/hygiene-more.spec.ts' }] }).lane, 'autonomous');
  assert.equal(classify({ ...ok, files: [{ status: 'D', path: 'packages/web/src/kit/kit.test.ts' }] }).lane, 'owner');
  assert.match(why({ rfcOutsideTasks: true }), /outside §9/);
});

test('the RFC: only its task list (§9) is in the lane', () => {
  const rfc = (scope, task) => ['# RFC', '## 6. Scope', scope, '## 9. Task list', task, ''].join('\n');
  assert.equal(rfcOutsideTasks(rfc('P-1 one owner', '- [ ] **X-1**'), rfc('P-1 one owner', '- [x] **X-1** done')), false, 'a task line in §9');
  assert.equal(rfcOutsideTasks(rfc('P-1 one owner', '- [ ] **X-1**'), rfc('P-1 many owners', '- [ ] **X-1**')), true, 'a line in §6');
  assert.equal(rfcOutsideTasks(rfc('P-1', 'x'), rfc('P-1', 'x').replace('## 9. Task list', '## 9. Tasks')), true, 'the heading itself');
  assert.equal(rfcOutsideTasks(rfc('P-1', 'x'), '# RFC\nno task list\n'), true, 'a side without §9');
});

test('git output is parsed exactly: renames, odd names, binary changes', () => {
  assert.deepEqual(parseNameStatus('M\0a b.ts\0R090\0old/x.ts\0new/x.ts\0A\0.claude/rules/é.md\0'), [
    { status: 'M', path: 'a b.ts' }, { status: 'R090', path: 'new/x.ts', oldPath: 'old/x.ts' }, { status: 'A', path: '.claude/rules/é.md' },
  ]);
  assert.deepEqual(parseNumstat('3\t1\ta.ts\0-\t-\tshot.png\0' + '2\t2\t\0old.ts\0new.ts\0'), { lines: 8, binary: ['shot.png'] });
  assert.deepEqual(parseNumstat('1\t0\t\tz\0' + '3000\t0\tbig.ts\0-\t-\tbig.png\0'), { lines: 3001, binary: ['big.png'] }, 'a name that starts with a tab is a name, not a rename');
  assert.throws(() => parseNumstat('garbage\0'), /unreadable numstat/);
});

function repo(setup) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-autonomy-test-'));
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  g('init', '-q', '-b', 'main'); g('config', 'user.name', 't'); g('config', 'user.email', 't@example.com');
  const rfc = ['# RFC', 'intro', '## 6. Scope', 'P-1 one owner', '## 9. Task list', '- [ ] **X-1** a task', ''].join('\n');
  put('docs/rfcs/001-fleet.md', rfc); put('packages/web/src/a.ts', 'a\n');
  g('add', '.'); g('commit', '-q', '-m', 'base');
  const base = g('rev-parse', 'HEAD').trim();
  setup(put, g);
  g('add', '-A'); g('commit', '-q', '-m', 'change');
  try { return classify(read(dir, { base, switchValue: 'on', ci: false }).facts).reasons.filter((r) => !/local CI/.test(r)); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('read: a plain change in the lane reads clean', () => {
  assert.deepEqual(repo((put) => put('packages/web/src/a.ts', 'a\nb\n')), []);
});

test('read: a non-ASCII name under .claude/ is still seen', () => {
  assert.ok(repo((put) => put('.claude/rules/é.md', 'x\n')).some((r) => r.startsWith('.claude/rules/é.md')));
});

test('read: a .gitattributes that hides a diff is refused, and so is what it hides', () => {
  const reasons = repo((put) => { put('.gitattributes', '*.ts -diff\n'); put('packages/web/src/a.ts', 'x\n'.repeat(2000)); });
  assert.ok(reasons.some((r) => r.startsWith('.gitattributes')), reasons.join('\n'));
  assert.ok(reasons.some((r) => /binary change/.test(r)), reasons.join('\n'));
});

test('read: case does not hide an owner-only path', () => {
  assert.ok(repo((put) => put('packages/web/claude.md', 'x\n')).some((r) => r.startsWith('packages/web/claude.md')));
});

test('names the owner\'s disk would fold onto another file go to the owner', () => {
  const one = (p, status = 'A', basePaths = []) => classify({ ...ok, files: [{ status, path: p }], basePaths }).reasons.join('\n');
  assert.match(one('packages/e2e/tests/Hygiene.spec.ts'), /holds the rules/, 'another spelling of a held test');
  assert.match(one('toolſ/gates/run-gates.mjs'), /outside plain ASCII/, 'a homoglyph of tools/');
  assert.match(one('docs/rfcs/001-FLEET.md'), /another spelling of the RFC/);
  const tree = (status, p, headPaths) => classify({ ...ok, files: [{ status, path: p }], headPaths }).reasons.join('\n');
  assert.match(tree('A', 'packages/web/src/Kit.ts', ['packages/web/src/kit.ts', 'packages/web/src/Kit.ts']), /only in case/, 'an added twin');
  assert.match(tree('R100', 'packages/WEB/src/kit.ts', ['packages/web/src/kit.ts', 'packages/WEB/src/kit.ts']), /packages\/WEB.*only in case/, 'a rename into a twin folder');
  assert.equal(tree('A', 'packages/web/src/app.ts', ['packages/web/src/app.ts']), '', 'an added file with one spelling in the tree: fine');
  assert.equal(tree('A', 'packages/web/src/new.ts', ['packages/web/src/kit.ts', 'packages/web/src/new.ts']), '', 'a plain new file is fine');
});

test('submodules: .gitmodules and gitlinks go to the owner', () => {
  assert.deepEqual(parseGitlinks(':000000 160000 0000000 abcdef0 A\0packages/web/vendored\0:100644 100644 1111111 2222222 M\0a.ts\0:160000 160000 a b R100\0x\0y\0'), ['packages/web/vendored', 'y']);
  assert.match(classify({ ...ok, gitlinks: ['packages/web/vendored'] }).reasons.join('\n'), /submodule/);
  assert.throws(() => parseGitlinks('garbage\0'), /unreadable raw/);
  assert.equal(classify({ ...ok, files: [{ status: 'A', path: '.gitmodules' }] }).lane, 'owner');
});

test('read: a replace ref cannot hide a change', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-autonomy-test-'));
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    g('init', '-q', '-b', 'main'); g('config', 'user.name', 't'); g('config', 'user.email', 't@example.com');
    fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n'); g('add', '.'); g('commit', '-q', '-m', 'base');
    const base = g('rev-parse', 'HEAD').trim();
    fs.mkdirSync(path.join(dir, 'tools')); fs.writeFileSync(path.join(dir, 'tools/x.mjs'), 'x\n'); g('add', '.'); g('commit', '-q', '-m', 'sneak');
    // Replace the new tree with the base's: a plain `git diff` would now show nothing.
    g('replace', '-f', g('rev-parse', 'HEAD^{tree}').trim(), g('rev-parse', 'HEAD~1^{tree}').trim());
    const reasons = classify(read(dir, { base, switchValue: 'on', ci: false }).facts).reasons;
    assert.ok(reasons.some((r) => r.startsWith('tools/x.mjs')), reasons.join('\n'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('read: an RFC edit outside §9 is seen under colour and external-diff settings', () => {
  const reasons = repo((put, g) => {
    g('config', 'color.ui', 'always'); g('config', 'diff.external', 'true');
    put('docs/rfcs/001-fleet.md', ['# RFC', 'intro', '## 6. Scope', 'P-1 many owners', '## 9. Task list', '- [ ] **X-1** a task', ''].join('\n'));
  });
  assert.ok(reasons.some((r) => /outside §9/.test(r)), reasons.join('\n'));
});

test('read: an RFC edit outside §9 is seen even when its diff is hidden', () => {
  const reasons = repo((put) => {
    put('.gitattributes', '*.md -diff\n');
    put('docs/rfcs/001-fleet.md', ['# RFC', 'intro', '## 6. Scope', 'P-1 two owners', '## 9. Task list', '- [ ] **X-1** a task', ''].join('\n'));
  });
  assert.ok(reasons.some((r) => /outside §9/.test(r)), reasons.join('\n'));
  const inside = repo((put) => put('docs/rfcs/001-fleet.md', ['# RFC', 'intro', '## 6. Scope', 'P-1 one owner', '## 9. Task list', '- [x] **X-1** a task', ''].join('\n')));
  assert.deepEqual(inside, [], 'a task line in §9 stays in the lane');
});

/** A throwaway repo with a base commit, the change built by `setup` (which may use plumbing), and its reasons. */
function plumbed(setup) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-autonomy-test-'));
  const g = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    g('init', '-q', '-b', 'main'); g('config', 'user.name', 't'); g('config', 'user.email', 't@example.com');
    fs.mkdirSync(path.join(dir, 'packages/web/src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'packages/web/src/app.ts'), 'a\n'); g('add', '.'); g('commit', '-q', '-m', 'base');
    const base = g('rev-parse', 'HEAD').trim();
    setup(g, dir);
    g('commit', '-q', '-m', 'change');
    return classify(read(dir, { base, switchValue: 'on', ci: false }).facts).reasons.filter((r) => !/local CI/.test(r));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('read: a case twin and a submodule in a real repository go to the owner; a case-only rename does not', () => {
  const blob = (g) => g('rev-parse', 'HEAD:packages/web/src/app.ts').trim();
  const twin = plumbed((g) => g('update-index', '--add', '--cacheinfo', `100644,${blob(g)},packages/web/src/App.ts`));
  assert.ok(twin.some((r) => /only in case/.test(r)), twin.join('\n'));
  const sub = plumbed((g) => g('update-index', '--add', '--cacheinfo', `160000,${blob(g).replace(/./, 'a')},packages/web/vendored`));
  assert.ok(sub.some((r) => /submodule/.test(r)), sub.join('\n'));
  const rename = plumbed((g) => g('mv', 'packages/web/src/app.ts', 'packages/web/src/App.ts'));
  assert.deepEqual(rename, [], 'a case-only rename leaves one spelling');
});

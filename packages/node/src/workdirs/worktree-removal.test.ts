// A session's own git worktree once its session is removed (N-7 AC-3, ADR-025), against real repositories in a temp
// folder: it goes only when clean and merged and otherwise stays, said either way; nothing outside it is ever deleted
// through a link in it, nor an ignored file or a link that turns up while Fleet deletes, nor a file that turns up once the removal
// has begun (git is never told --force), nor an edit git is told not to see (one hidden after the decision too), nor a
// copy reached through a tracked folder swapped for a link while Fleet deletes, nor a branch `git branch -d` refuses; a
// decision past its time keeps it; and a removal git refuses or gives up partway is said as such, with what Fleet deleted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WORKTREE_FORGET_MS } from '@fleet/protocol';
import { END_MS, git as runGit, GitError, type GitRun } from './git.ts';
import { absent, DECIDE_MS, firstLink, linkOnTheWay, removeWorktree, worktreeFacts } from './worktree.ts';
import { linkReason, worktreeVerdict } from './worktree-rules.ts';
import { branches, git, inRoot, link, listed, outsideWith, settle } from './worktree.testkit.ts';

/** How a worktree kept for what git ignores is removed by hand: those files first, by the owner (git would delete them). */
const byHand = (at: string) => `; once none of those files is needed, delete them, then remove it by hand: git worktree remove ${at}`;


test('N-7 AC-3: a clean, merged worktree goes with its session, its branch too', () => inRoot(async ({ repo, roots, add }) => {
  // Untouched, with only what one command rebuilds in it (what `npm ci` leaves, at the top and deeper): it goes, and so
  // does its branch (the owner's rule, ADR-025).
  const untouched = await add(repo, 'untouched');
  for (const dir of [['node_modules', 'x'], ['sub', 'node_modules', 'y']]) {
    fs.mkdirSync(path.join(untouched.info.path, ...dir), { recursive: true });
    fs.writeFileSync(path.join(untouched.info.path, ...dir, 'index.js'), '');
  }
  const a = await settle(roots, untouched);
  assert.deepEqual(a.facts.status?.ignored.sort(), ['node_modules/', 'sub/node_modules/'], 'git ignores both, and nothing else is there');
  assert.deepEqual(a.verdict, { remove: true, deleteBranch: true });
  assert.deepEqual([a.facts.merged, a.fate], ['untouched', { path: untouched.info.path, branch: untouched.info.branch, fate: 'removed', tip: untouched.info.base }]);
  assert.equal(fs.existsSync(untouched.info.path), false);
  assert.deepEqual(branches(repo), ['main']);
  // Its commits merged into main (a fast-forward): it goes, its branch too; the tip in the answer undoes it.
  const merged = await add(repo, 'merged');
  fs.writeFileSync(path.join(merged.info.path, 'c.txt'), 'three\n');
  git(merged.info.path, 'add', 'c.txt');
  git(merged.info.path, 'commit', '-qm', 'c');
  const tip = git(merged.info.path, 'rev-parse', 'HEAD');
  git(repo, 'merge', '-q', '--ff-only', merged.info.branch);
  const b = await settle(roots, merged);
  assert.deepEqual([b.facts.merged, b.fate], ['ancestor', { path: merged.info.path, branch: merged.info.branch, fate: 'removed', tip }]);
  assert.deepEqual(branches(repo), ['main']);
  git(repo, 'branch', merged.info.branch, tip);
  git(repo, 'worktree', 'add', '-q', merged.info.path, merged.info.branch);
  assert.equal(fs.readFileSync(path.join(merged.info.path, 'c.txt'), 'utf8').trim(), 'three', 'undone from its tip, as the spec says');
  git(repo, 'worktree', 'remove', merged.info.path);
  git(repo, 'branch', '-d', merged.info.branch);
  // Squashed into main: its folder goes, its branch stays (`git branch -d` would refuse it), and the reason says why.
  const squashed = await add(repo, 'squashed');
  fs.writeFileSync(path.join(squashed.info.path, 'd.txt'), 'four\n');
  git(squashed.info.path, 'add', 'd.txt');
  git(squashed.info.path, 'commit', '-qm', 'd');
  git(repo, 'merge', '-q', '--squash', squashed.info.branch);
  git(repo, 'commit', '-qm', 'squashed d');
  const c = await settle(roots, squashed);
  assert.equal(c.facts.merged, 'content');
  assert.deepEqual(c.fate, { path: squashed.info.path, branch: squashed.info.branch, fate: 'removed', reason: `its branch ${squashed.info.branch} stays: its changes reached main by a squash or a rebase`, tip: git(repo, 'rev-parse', squashed.info.branch) });
  assert.equal(fs.existsSync(squashed.info.path), false);
  assert.ok(branches(repo).includes(squashed.info.branch));
}));

test('N-7 AC-3: uncommitted work keeps it, and the answer says so', () => inRoot(async ({ root, repo, roots, add }) => {
  const used = await add(repo, 'used');
  fs.writeFileSync(path.join(used.info.path, 'work.txt'), 'not committed');
  fs.appendFileSync(path.join(used.info.path, 'a.txt'), 'more\n');
  assert.deepEqual((await settle(roots, used)).verdict, { remove: false, fate: 'kept', reason: 'it has 1 change not committed and 1 new file' });
  fs.rmSync(path.join(used.info.path, 'work.txt'));
  git(used.info.path, 'checkout', '--', 'a.txt');
  // A file git ignores that no command rebuilds: kept, named.
  fs.writeFileSync(path.join(used.info.path, '.env'), 'SECRET=1');
  assert.deepEqual((await settle(roots, used)).verdict, { remove: false, fate: 'kept', reason: `it has files that git ignores and no commit holds: .env${byHand(used.info.path)}` });
  fs.rmSync(path.join(used.info.path, '.env'));
  // Commits main does not have: kept, with the command for later.
  git(used.info.path, 'commit', '-q', '--allow-empty', '-m', 'mine');
  fs.writeFileSync(path.join(used.info.path, 'e.txt'), 'five\n');
  git(used.info.path, 'add', 'e.txt');
  git(used.info.path, 'commit', '-qm', 'e');
  const kept = await settle(roots, used);
  assert.equal(kept.facts.merged, 'no');
  assert.deepEqual(kept.verdict, { remove: false, fate: 'kept', reason: `Fleet could not confirm that the work on ${used.info.branch} reached main; once it has, remove it by hand: git worktree remove ${used.info.path}` });
  // Clean and merged when judged, but a file git ignores came after: the removal reads it again and keeps it.
  git(repo, 'merge', '-q', '--ff-only', used.info.branch);
  const late = await worktreeFacts(used.info, { roots, inside: [], alive: null });
  const v = worktreeVerdict(used.info, late);
  assert.deepEqual(v, { remove: true, deleteBranch: true });
  fs.writeFileSync(path.join(used.info.path, '.env'), 'SECRET=2');
  let noted = false;
  const fate = await removeWorktree(used.info, { deleteBranch: true, removing: () => { noted = true; } });
  assert.deepEqual([fate.fate, fate.reason, noted], ['kept', `it has files that git ignores and no commit holds: .env${byHand(used.info.path)}`, false]);
  assert.equal(fs.readFileSync(path.join(used.info.path, '.env'), 'utf8'), 'SECRET=2');
  assert.ok(branches(repo).includes(used.info.branch));
  // Not where Fleet makes worktrees (a hand-edited record): kept, whatever else is true.
  const moved = { ...used, info: { ...used.info, path: path.join(root, 'plain') } };
  assert.match(String((await settle(roots, moved)).verdict.reason), /^it is not where Fleet makes worktrees/);
  assert.equal((await worktreeFacts(used.info, { roots: [path.join(root, 'plain')], inside: [], alive: null })).placed, false, 'its repository outside the roots');
}));

test('N-7 AC-3: a remove that git gives up partway is reported as partly removed', () => inRoot(async ({ repo, roots, add }) => {
  const w = await add(repo, 'held');
  const name = path.basename(w.info.path);
  // What git does when a file cannot be deleted: it deletes the rest, unregisters the worktree anyway, and fails.
  const standIn: GitRun = async (dir, args, o) => {
    if (args[0] !== 'worktree' || args[1] !== 'remove') return runGit(dir, args, o);
    fs.rmSync(path.join(w.info.path, 'a.txt'));
    fs.rmSync(path.join(repo, '.git', 'worktrees', name), { recursive: true });
    throw new GitError(`error: failed to delete '${w.info.path}': Permission denied`);
  };
  const { fate } = await settle(roots, w, { git: standIn });
  assert.deepEqual(fate, {
    path: w.info.path, branch: w.info.branch, fate: 'partly', tip: w.info.base,
    reason: `git removed part of it and gave up: error: failed to delete '${w.info.path}': Permission denied; what is left stays in ${w.info.path}, and its branch ${w.info.branch} too`,
  });
  assert.ok(fs.existsSync(path.join(w.info.path, 'sub', 'b.txt')), 'what is left stays');
  assert.ok(branches(repo).includes(w.info.branch), 'and its branch: only a removed one loses it');
}));

test('N-7 AC-3: git refusing after Fleet deleted what one command rebuilds (a locked worktree): kept, and the answer says what went', () => inRoot(async ({ repo, roots, add }) => {
  const w = await add(repo, 'locked');
  fs.mkdirSync(path.join(w.info.path, 'node_modules', 'x'), { recursive: true });
  fs.writeFileSync(path.join(w.info.path, 'node_modules', 'x', 'index.js'), '');
  git(repo, 'worktree', 'lock', w.info.path);
  const { verdict, fate } = await settle(roots, w);
  assert.deepEqual(verdict, { remove: true, deleteBranch: true }, 'Fleet does not look for a lock');
  assert.deepEqual([fate?.fate, fate?.tip], ['kept', w.info.base]);
  assert.match(String(fate?.reason), /^git did not remove it: fatal: .*locked.*; Fleet had deleted node_modules\/ in it first, which one command rebuilds$/);
  assert.equal(fs.existsSync(path.join(w.info.path, 'node_modules')), false);
  assert.ok(fs.existsSync(path.join(w.info.path, 'a.txt')) && branches(repo).includes(w.info.branch), 'the rest stays, its branch too');
  git(repo, 'worktree', 'unlock', w.info.path);
}));

test('N-7 AC-3: a decision past its time, or one the node stops, keeps it and says why', () => inRoot(async ({ repo, roots, add }) => {
  const w = await add(repo, 'slow');
  const hangs: GitRun = (dir, args, o) => (args[0] === 'status'
    ? new Promise((_resolve, reject) => o?.signal?.addEventListener('abort', () => reject(new GitError(String((o.signal?.reason as Error).message))), { once: true }))
    : runGit(dir, args, o));
  const late = await worktreeFacts(w.info, { roots, inside: [], alive: null, limitMs: 300, git: hangs });
  assert.deepEqual(worktreeVerdict(w.info, late), { remove: false, fate: 'kept', reason: 'Fleet could not tell whether anything would be lost (git took longer than 1 s)' });
  const stop = new AbortController();
  const asked = worktreeFacts(w.info, { roots, inside: [], alive: null, signal: stop.signal, git: hangs });
  setTimeout(() => stop.abort(new Error('node is shutting down')), 100);
  assert.deepEqual(worktreeVerdict(w.info, await asked), { remove: false, fate: 'kept', reason: 'Fleet could not tell whether anything would be lost (node is shutting down)' });
  assert.ok(fs.existsSync(w.info.path));
}));

test('the verdict fits inside the hub\'s wait: the node\'s limit and the end of its last git come before WORKTREE_FORGET_MS', () => {
  assert.ok(DECIDE_MS + END_MS < WORKTREE_FORGET_MS, `${DECIDE_MS} + ${END_MS} < ${WORKTREE_FORGET_MS}`);
  assert.ok(WORKTREE_FORGET_MS - DECIDE_MS - END_MS >= 5000, 'with room for the answer to travel');
});


test('N-7 AC-3: a link inside node_modules to a folder outside the worktree: that folder is untouched', () => inRoot(async ({ root, repo, roots, add }) => {
  // npm's `file:../x` and `npm link` make such links (junctions on Windows), pnpm's store too; Fleet deletes the folder
  // itself without following one, before git ever sees it.
  const outside = outsideWith(root, 'sibling', { 'precious.txt': 'in no commit', 'deep/more.txt': 'nor this' });
  const w = await add(repo, 'linked');
  fs.mkdirSync(path.join(w.info.path, 'node_modules'));
  fs.writeFileSync(path.join(w.info.path, 'node_modules', 'own.js'), '');
  link(outside, path.join(w.info.path, 'node_modules', 'dep'));
  const { verdict, fate } = await settle(roots, w);
  assert.equal(verdict.remove, true);
  assert.deepEqual(fate, { path: w.info.path, branch: w.info.branch, fate: 'removed', tip: w.info.base });
  assert.equal(fs.existsSync(w.info.path), false);
  assert.equal(fs.readFileSync(path.join(outside, 'precious.txt'), 'utf8'), 'in no commit');
  assert.equal(fs.readFileSync(path.join(outside, 'deep', 'more.txt'), 'utf8'), 'nor this');
  // A node_modules that is itself the link. Git for Windows reads a junction as the folder `node_modules/` and ignores it:
  // the link goes, never what it leads to. Git elsewhere reads a symbolic link as a file, which `node_modules/` does not
  // match: a new file, so it stays. Either way the folder it leads to is untouched.
  const whole = await add(repo, 'whole');
  link(outside, path.join(whole.info.path, 'node_modules'));
  const linked = await settle(roots, whole);
  if (process.platform === 'win32') {
    assert.deepEqual(linked.fate, { path: whole.info.path, branch: whole.info.branch, fate: 'removed', tip: whole.info.base });
    assert.equal(fs.existsSync(whole.info.path), false);
  } else {
    assert.deepEqual([linked.verdict, linked.fate], [{ remove: false, fate: 'kept', reason: 'it has 1 new file' }, null]);
    assert.equal(fs.lstatSync(path.join(whole.info.path, 'node_modules')).isSymbolicLink(), true, 'it stays, its link too');
  }
  assert.deepEqual(fs.readdirSync(outside).sort(), ['deep', 'precious.txt']);
  assert.equal(fs.readFileSync(path.join(outside, 'precious.txt'), 'utf8'), 'in no commit');
  assert.equal(fs.readFileSync(path.join(outside, 'deep', 'more.txt'), 'utf8'), 'nor this');
}));

test('N-7 AC-3: a link on the way to a folder Fleet would delete, or one git reads as a folder of its own: kept, and what it leads to untouched', () => inRoot(async ({ root, repo, roots, add }) => {
  // A link `x` to a folder that holds only a node_modules: git on Windows lists `x/node_modules/` as ignored, git
  // elsewhere `x` as new. Either way it stays.
  const holds = outsideWith(root, 'holds', { 'node_modules/kept.js': 'mine' });
  const w = await add(repo, 'onway');
  link(holds, path.join(w.info.path, 'x'));
  const onway = await settle(roots, w);
  assert.ok(onway.fate === null || onway.fate.fate === 'kept', JSON.stringify(onway));
  // Found at the decision, so the answer to Remove already says it stays.
  if (process.platform === 'win32') assert.deepEqual([onway.verdict, onway.fate], [{ remove: false, fate: 'kept', reason: linkReason('x') }, null]);
  assert.ok(fs.existsSync(w.info.path), 'it stays');
  assert.equal(fs.readFileSync(path.join(holds, 'node_modules', 'kept.js'), 'utf8'), 'mine');
  // A tracked folder swapped for a link to a copy just like it: git on Windows sees nothing changed, and would delete the
  // copy through it; elsewhere git sees the change. Either way it stays, and the copy is untouched.
  const copy = outsideWith(root, 'copy', { 'b.txt': fs.readFileSync(path.join(repo, 'sub', 'b.txt'), 'utf8') });
  const swapped = await add(repo, 'swapped');
  fs.copyFileSync(path.join(swapped.info.path, 'sub', 'b.txt'), path.join(copy, 'b.txt'));
  fs.rmSync(path.join(swapped.info.path, 'sub'), { recursive: true });
  link(copy, path.join(swapped.info.path, 'sub'));
  const { verdict, fate } = await settle(roots, swapped);
  assert.ok(fate === null || fate.fate === 'kept', JSON.stringify({ verdict, fate }));
  if (process.platform === 'win32') assert.deepEqual([verdict, fate], [{ remove: false, fate: 'kept', reason: linkReason('sub') }, null]);
  assert.ok(fs.existsSync(path.join(copy, 'b.txt')), 'the copy is untouched');
  assert.ok(fs.existsSync(swapped.info.path), 'it stays');
  // The removal looks again just before it deletes: a link that came after the decision keeps it too.
  const late = await add(repo, 'late');
  link(holds, path.join(late.info.path, 'x'));
  const again = await removeWorktree(late.info, { deleteBranch: true });
  assert.deepEqual([again.fate, again.reason], ['kept', process.platform === 'win32' ? linkReason('x') : 'it has 1 new file']);
  assert.equal(fs.readFileSync(path.join(holds, 'node_modules', 'kept.js'), 'utf8'), 'mine');
  assert.ok(fs.existsSync(late.info.path) && branches(repo).includes(late.info.branch));
}));

test('a link is found without being followed: anywhere in a tree but in what is skipped, or on the way to a folder', () => inRoot(async ({ root, repo }) => {
  const outside = outsideWith(root, 'far', { 'f.txt': 'x' });
  fs.mkdirSync(path.join(repo, 'pkg', 'node_modules'), { recursive: true });
  link(outside, path.join(repo, 'pkg', 'node_modules', 'dep'));
  assert.equal(await firstLink(repo, ['pkg/node_modules/']), null, 'what Fleet deletes itself is not looked into');
  assert.equal(await firstLink(repo), 'pkg/node_modules/dep');
  link(outside, path.join(repo, 'up'));
  assert.equal(await linkOnTheWay(repo, ['pkg/node_modules/', 'up/node_modules/']), 'up');
  assert.equal(await linkOnTheWay(repo, ['pkg/node_modules/', 'node_modules/']), null, 'the entry itself may be a link: Fleet deletes the link alone');
}));

test('N-7 AC-3: a folder that cannot be looked at is never said to be gone', () => inRoot(async ({ repo, roots, add }) => {
  assert.equal(absent(Object.assign(new Error('x'), { code: 'ENOENT' })), true);
  assert.equal(absent(Object.assign(new Error('x'), { code: 'EACCES' })), false, 'no access, or a drive offline, says nothing of the folder');
  const w = await add(repo, 'odd');
  const kept = { ...w.info, path: path.join(w.info.path, 'a.txt') };
  assert.match(String((await worktreeFacts(kept, { roots, inside: [], alive: null })).failed), /a\.txt is not a folder$/);
  assert.deepEqual(await removeWorktree(kept, { deleteBranch: true }), { path: kept.path, branch: kept.branch, fate: 'kept', reason: `Fleet could not look at its folder (${kept.path} is not a folder)` });
  assert.ok(fs.existsSync(kept.path));
}));

test('N-7 AC-3: an ignored file that turns up while Fleet deletes what one command rebuilds keeps the worktree: git would delete it', () => inRoot(async ({ repo, roots, add }) => {
  const w = await add(repo, 'late');
  fs.mkdirSync(path.join(w.info.path, 'node_modules', 'x'), { recursive: true });
  fs.writeFileSync(path.join(w.info.path, 'node_modules', 'x', 'index.js'), '');
  assert.deepEqual(worktreeVerdict(w.info, await worktreeFacts(w.info, { roots, inside: [], alive: null })), { remove: true, deleteBranch: true });
  // Between the first read and the deletes (a process the session left, say): a file git ignores, in no folder of the
  // owner's rule. `git worktree remove` without --force deletes ignored files, so only the second read keeps it.
  let noted = 0;
  const fate = await removeWorktree(w.info, { deleteBranch: true, removing: () => { noted++; fs.writeFileSync(path.join(w.info.path, '.env'), 'SECRET=3'); } });
  assert.deepEqual(fate, { path: w.info.path, branch: w.info.branch, fate: 'kept', reason: `it has files that git ignores and no commit holds: .env; Fleet had deleted node_modules/ in it first, which one command rebuilds${byHand(w.info.path)}`, tip: w.info.base });
  assert.equal(noted, 1);
  assert.equal(fs.readFileSync(path.join(w.info.path, '.env'), 'utf8'), 'SECRET=3', 'the file is still there');
  assert.equal(fs.existsSync(path.join(w.info.path, 'node_modules')), false, 'what one command rebuilds went, as the owner\'s rule lets it');
  assert.ok(branches(repo).includes(w.info.branch));
  assert.equal(listed(repo), 2, 'git still has it');
}));

test('N-7 AC-3: a link that turns up after Fleet deleted the rebuildable folders keeps it, and what it leads to stays', () => inRoot(async ({ root, repo, roots, add }) => {
  // Between Fleet's deletes and its second read (a process the session left, say): a node_modules again, with a link out
  // in it. Git ignores the folder, and would delete it as one of the owner's six (on Windows through the junction): only
  // that second read, which lets nothing ignored stay, keeps it.
  const outside = outsideWith(root, 'reached', { 'precious.txt': 'in no commit', 'deep/more.txt': 'nor this' });
  const relinked = async (name: string, put: (wt: string) => void) => {
    const w = await add(repo, name);
    fs.mkdirSync(path.join(w.info.path, 'node_modules', 'x'), { recursive: true });
    fs.writeFileSync(path.join(w.info.path, 'node_modules', 'x', 'i.js'), '');
    let reads = 0;
    const relinks: GitRun = (dir, args, o) => {
      if (args[0] === 'status' && ++reads === 2) put(w.info.path);
      return runGit(dir, args, o);
    };
    const { verdict, fate } = await settle(roots, w, { git: relinks });
    assert.deepEqual([verdict, reads], [{ remove: true, deleteBranch: true }, 2], 'it was let go, and read twice');
    assert.deepEqual(fs.readdirSync(outside).sort(), ['deep', 'precious.txt']);
    assert.equal(fs.readFileSync(path.join(outside, 'precious.txt'), 'utf8'), 'in no commit');
    assert.equal(fs.readFileSync(path.join(outside, 'deep', 'more.txt'), 'utf8'), 'nor this');
    assert.ok(fs.existsSync(path.join(w.info.path, 'a.txt')) && branches(repo).includes(w.info.branch), 'it stays, its branch too');
    return { w, fate };
  };
  const ignored = (at: string) => `it has files that git ignores and no commit holds: node_modules/; Fleet had deleted node_modules/ in it first, which one command rebuilds${byHand(at)}`;
  // A folder holding a link: git anywhere lists the folder as ignored.
  const inside = await relinked('inside', (wt) => {
    fs.mkdirSync(path.join(wt, 'node_modules'));
    link(outside, path.join(wt, 'node_modules', 'dep'));
  });
  assert.deepEqual(inside.fate, { path: inside.w.info.path, branch: inside.w.info.branch, fate: 'kept', reason: ignored(inside.w.info.path), tip: inside.w.info.base });
  // The node_modules itself a link: git for Windows reads the junction as the folder `node_modules/` and ignores it; git
  // elsewhere reads a link as a file, which `node_modules/` does not match: a new file.
  const whole = await relinked('whole', (wt) => link(outside, path.join(wt, 'node_modules')));
  assert.deepEqual(whole.fate, {
    path: whole.w.info.path, branch: whole.w.info.branch, fate: 'kept', tip: whole.w.info.base,
    reason: process.platform === 'win32' ? ignored(whole.w.info.path) : 'it has 1 new file; Fleet had deleted node_modules/ in it first, which one command rebuilds',
  });
}));

test('N-7 AC-3: a file that turns up once the removal has begun, in a worktree with nothing git ignores, keeps it: git is never told --force', () => inRoot(async ({ repo, roots, add }) => {
  // Nothing ignored, so Fleet reads the status no second time: what a process the session left writes after the decision
  // is caught only by `git worktree remove` itself, which refuses a new file without --force.
  const w = await add(repo, 'after');
  const late = path.join(w.info.path, 'late.txt');
  assert.deepEqual(worktreeVerdict(w.info, await worktreeFacts(w.info, { roots, inside: [], alive: null })), { remove: true, deleteBranch: true });
  const fate = await removeWorktree(w.info, { deleteBranch: true, removing: () => fs.writeFileSync(late, 'work') });
  assert.deepEqual([fate.fate, fate.tip], ['kept', w.info.base]);
  assert.match(String(fate.reason), /^git did not remove it: fatal: .*contains modified or untracked files/);
  assert.equal(fs.readFileSync(late, 'utf8'), 'work', 'the file is still there');
  assert.ok(branches(repo).includes(w.info.branch), 'and its branch');
  assert.equal(listed(repo), 2, 'git still has it');
}));

test('N-7 AC-3: a branch goes only by git branch -d: a main checkout moved to where its start is not keeps it, the folder going', () => inRoot(async ({ repo, roots, add }) => {
  // Untouched, so the verdict lets its branch go; but the main checkout is now on a branch whose history lacks the
  // worktree's start (an orphan), so `-d` refuses where `-D` would delete the only branch that holds that commit.
  const w = await add(repo, 'moved');
  git(repo, 'checkout', '-q', '--orphan', 'elsewhere');
  git(repo, 'commit', '-qm', 'a history of its own');
  const { facts, verdict, fate } = await settle(roots, w);
  assert.deepEqual([facts.merged, facts.mainBranch, verdict], ['untouched', 'elsewhere', { remove: true, deleteBranch: true }]);
  assert.deepEqual([fate?.fate, fate?.tip], ['removed', w.info.base]);
  assert.ok(String(fate?.reason).startsWith(`its branch ${w.info.branch} stays: `), String(fate?.reason));
  assert.equal(fs.existsSync(w.info.path), false, 'the folder went');
  assert.equal(git(repo, 'rev-parse', w.info.branch), w.info.base, 'the branch stays, on its commit');
}));

test('N-7 AC-3: an edit git is told not to see (assume-unchanged, skip-worktree) keeps the worktree; such a file not on disk holds none', () => inRoot(async ({ repo, roots, add }) => {
  const w = await add(repo, 'hidden');
  git(w.info.path, 'update-index', '--assume-unchanged', 'a.txt');
  const before = fs.readFileSync(path.join(w.info.path, 'a.txt'), 'utf8');
  fs.appendFileSync(path.join(w.info.path, 'a.txt'), 'mine\n');
  assert.equal(git(w.info.path, 'status', '--porcelain', '--untracked-files=all'), '', 'git status shows nothing, and git worktree remove would not either');
  const a = await settle(roots, w);
  assert.deepEqual(a.facts.unwatched, ['a.txt']);
  assert.deepEqual([a.verdict, a.fate], [{ remove: false, fate: 'kept', reason: 'git is told not to check a file in it for changes (assume-unchanged or skip-worktree): a.txt' }, null]);
  assert.equal(fs.readFileSync(path.join(w.info.path, 'a.txt'), 'utf8'), `${before}mine\n`, 'the edit is still there');
  git(w.info.path, 'update-index', '--no-assume-unchanged', 'a.txt');
  git(w.info.path, 'checkout', '--', 'a.txt');
  git(w.info.path, 'update-index', '--skip-worktree', 'sub/b.txt');
  fs.appendFileSync(path.join(w.info.path, 'sub', 'b.txt'), 'mine too\n');
  assert.equal((await settle(roots, w)).verdict.reason, 'git is told not to check a file in it for changes (assume-unchanged or skip-worktree): sub/b.txt');
  // Left out of the folder, as a sparse checkout leaves such files: nothing of it to lose, and it goes.
  fs.rmSync(path.join(w.info.path, 'sub', 'b.txt'));
  const gone = await settle(roots, w);
  assert.deepEqual([gone.facts.unwatched, gone.fate?.fate], [[], 'removed']);
  assert.equal(fs.existsSync(w.info.path), false);
}));

test('N-7 AC-3: an edit git is told not to see, made after the decision, keeps it: looked for before anything is deleted, and again once Fleet has deleted', () => inRoot(async ({ repo, roots, add }) => {
  // While its removal waits for the repository's turn (a long one before it): something Fleet does not track hides an
  // edit from git, whose own check would not see it either. Kept before anything is deleted.
  const w = await add(repo, 'waits');
  assert.deepEqual(worktreeVerdict(w.info, await worktreeFacts(w.info, { roots, inside: [], alive: null })), { remove: true, deleteBranch: true });
  git(w.info.path, 'update-index', '--assume-unchanged', 'a.txt');
  fs.appendFileSync(path.join(w.info.path, 'a.txt'), 'mine\n');
  let noted = 0;
  const fate = await removeWorktree(w.info, { deleteBranch: true, removing: () => { noted++; } });
  assert.deepEqual([fate, noted], [{ path: w.info.path, branch: w.info.branch, fate: 'kept', reason: 'git is told not to check a file in it for changes (assume-unchanged or skip-worktree): a.txt', tip: w.info.base }, 0]);
  assert.match(fs.readFileSync(path.join(w.info.path, 'a.txt'), 'utf8'), /mine\n$/, 'the edit is still there');
  // While Fleet deletes what one command rebuilds: the read after it finds it, and says what Fleet had deleted.
  const v = await add(repo, 'deletes');
  fs.mkdirSync(path.join(v.info.path, 'node_modules', 'x'), { recursive: true });
  fs.writeFileSync(path.join(v.info.path, 'node_modules', 'x', 'i.js'), '');
  assert.deepEqual(worktreeVerdict(v.info, await worktreeFacts(v.info, { roots, inside: [], alive: null })), { remove: true, deleteBranch: true });
  const late = await removeWorktree(v.info, { deleteBranch: true, removing: () => {
    git(v.info.path, 'update-index', '--skip-worktree', 'sub/b.txt');
    fs.appendFileSync(path.join(v.info.path, 'sub', 'b.txt'), 'mine too\n');
  } });
  assert.deepEqual(late, { path: v.info.path, branch: v.info.branch, fate: 'kept', tip: v.info.base, reason: 'git is told not to check a file in it for changes (assume-unchanged or skip-worktree): sub/b.txt; Fleet had deleted node_modules/ in it first, which one command rebuilds' });
  assert.match(fs.readFileSync(path.join(v.info.path, 'sub', 'b.txt'), 'utf8'), /mine too\n$/, 'that edit is still there too');
  assert.equal(fs.existsSync(path.join(v.info.path, 'node_modules')), false, 'what one command rebuilds went, as the owner\'s rule lets it');
  assert.deepEqual([branches(repo).includes(w.info.branch), branches(repo).includes(v.info.branch), listed(repo)], [true, true, 3], 'both stay, with their branches');
}));

test('N-7 AC-3: a tracked folder swapped for a link to a copy just like it while Fleet deletes keeps it, and the copy stays', () => inRoot(async ({ root, repo, roots, add }) => {
  // While Fleet deletes what one command rebuilds (a process the session left, say): `sub/`, tracked, becomes a link to a
  // copy of itself outside. Git for Windows shows nothing of that in its status and would delete the copy through the
  // junction: there only the walk for links once Fleet has deleted keeps it. Git elsewhere reads the link as a change.
  const w = await add(repo, 'swapped');
  fs.mkdirSync(path.join(w.info.path, 'node_modules', 'x'), { recursive: true });
  fs.writeFileSync(path.join(w.info.path, 'node_modules', 'x', 'i.js'), '');
  const twin = path.join(path.dirname(root), 'twin');
  const tracked = path.join(w.info.path, 'sub');
  const was = fs.readFileSync(path.join(tracked, 'b.txt'), 'utf8');
  let reads = 0;
  const swaps: GitRun = (dir, args, o) => {
    if (args[0] === 'status' && ++reads === 2) {
      fs.cpSync(tracked, twin, { recursive: true });
      fs.rmSync(tracked, { recursive: true });
      link(twin, tracked);
    }
    return runGit(dir, args, o);
  };
  const { verdict, fate } = await settle(roots, w, { git: swaps });
  assert.deepEqual([verdict, reads], [{ remove: true, deleteBranch: true }, 2], 'it was let go, and read twice');
  assert.deepEqual(fs.readdirSync(twin), ['b.txt']);
  assert.equal(fs.readFileSync(path.join(twin, 'b.txt'), 'utf8'), was, 'the copy is whole');
  assert.ok(fs.existsSync(path.join(w.info.path, 'a.txt')) && branches(repo).includes(w.info.branch), 'it stays, its branch too');
  if (process.platform === 'win32') {
    assert.deepEqual(fate, { path: w.info.path, branch: w.info.branch, fate: 'kept', tip: w.info.base, reason: `${linkReason('sub')}; Fleet had deleted node_modules/ in it first, which one command rebuilds` });
  } else {
    assert.equal(fate?.fate, 'kept');
    assert.match(String(fate?.reason), /^it has \d+ (changes? not committed|new files?)/, 'git there reads the link as a change');
  }
}));

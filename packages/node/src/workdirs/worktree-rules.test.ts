// What becomes of a removed session's worktree (N-7 AC-3, ADR-025), as pure rules: it goes only when clean and merged,
// its branch only when `git branch -d` agrees and a branch of the main checkout holds its commits; every other case keeps
// it and says why, in its order; a file git ignores goes only in a whole folder one command rebuilds (the owner's rule,
// built in: six names, no more); git's status is read as it writes it; and what a `git worktree remove` did is told apart
// afterwards: removed, refused, or partly done. A file git is told not to check, or a link in the way, keeps it too; and
// only git 2.31 or newer makes one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OWN_SETTINGS } from './repo-settings.ts';
import { afterRemove, capped, gitRefusal, linkReason, parseStatus, REASON_MAX, REBUILDABLE, rebuildable, statusRefusal, unwatchedFiles, worktreeVerdict, type WorktreeFacts, type WorktreeStatus } from './worktree-rules.ts';

const w = { path: '/work/repo/.claude/worktrees/wt1-0123abcd', branch: 'fleet/wt1-0123abcd' };
const status = (over: Partial<WorktreeStatus> = {}): WorktreeStatus => ({ head: w.branch, tip: 'b'.repeat(40), changed: 0, untracked: 0, ignored: [], ...over });
const facts = (over: Partial<WorktreeFacts> = {}): WorktreeFacts => ({ placed: true, inside: [], alive: null, exists: true, unlisted: false, status: status(), merged: 'untouched', mainBranch: 'main', unwatched: [], link: null, ...over });
const reason = (f: WorktreeFacts) => { const v = worktreeVerdict(w, f); assert.equal(v.remove, false, JSON.stringify(v)); return v.remove ? '' : v.reason; };
const ignores = (...e: string[]) => `it has files that git ignores and no commit holds: ${e.join(', ')}`;
/** How a worktree kept for what git ignores is removed by hand: those files first, by the owner (git would delete them). */
const byHand = `; once none of those files is needed, delete them, then remove it by hand: git worktree remove ${w.path}`;

test('N-7 AC-3: clean and untouched: removed, its branch too', () => {
  assert.deepEqual(worktreeVerdict(w, facts()), { remove: true, deleteBranch: true });
});

test("N-7 AC-3: clean, its commits in the main checkout's branch: removed, its branch too", () => {
  assert.deepEqual(worktreeVerdict(w, facts({ merged: 'ancestor', mainBranch: 'main' })), { remove: true, deleteBranch: true });
});

test('N-7 AC-3: a main checkout on a detached HEAD: removed, its branch kept, since no other branch is known to hold its commits', () => {
  const stays = { remove: true, deleteBranch: false, reason: `its branch ${w.branch} stays: the main checkout is on a detached HEAD, so no other branch is known to hold its commits` };
  assert.deepEqual(worktreeVerdict(w, facts({ merged: 'ancestor', mainBranch: 'HEAD' })), stays);
  assert.deepEqual(worktreeVerdict(w, facts({ merged: 'untouched', mainBranch: 'HEAD' })), stays, 'untouched too: its start may be on no branch either');
  assert.match(reason(facts({ merged: 'no', mainBranch: 'HEAD' })), /reached the main checkout's HEAD;/);
  assert.match(reason(facts({ mainBranch: undefined })), /^Fleet could not tell/, 'never removed before the main checkout\'s branch is read');
});

test("N-7 AC-3: clean, its changes in the main checkout's branch by a squash merge: removed, its branch kept", () => {
  assert.deepEqual(worktreeVerdict(w, facts({ merged: 'content', mainBranch: 'main' })), {
    remove: true, deleteBranch: false, reason: `its branch ${w.branch} stays: its changes reached main by a squash or a rebase`,
  });
});

test("N-7: a setting of the repository's own that is not on Fleet's list keeps it before anything git would say; unread, it stays too", () => {
  assert.equal(reason(facts({ unlisted: true, status: undefined, merged: undefined })), `${OWN_SETTINGS}; once they hold only those (a new worktree asked for there names it on the owner's page) and nothing in it is needed, remove it by hand: git worktree remove ${w.path}`);
  assert.match(reason(facts({ unlisted: undefined })), /^Fleet could not tell/);
  assert.match(reason(facts({ unlisted: true, inside: ['s2'] })), /^session s2 runs in it$/);
});

test('N-7 AC-3: uncommitted or untracked work keeps it, and says how much', () => {
  assert.equal(reason(facts({ status: status({ changed: 2, untracked: 1 }) })), 'it has 2 changes not committed and 1 new file');
  assert.equal(reason(facts({ status: status({ changed: 1 }) })), 'it has 1 change not committed');
  assert.equal(reason(facts({ status: status({ untracked: 3 }), merged: undefined })), 'it has 3 new files', 'its commits are not even looked at');
});

test('N-7 AC-3: of what git ignores, only whole folders one command rebuilds go with it; anything else keeps it, and is named', () => {
  const allowed = ['node_modules/', 'packages/web/node_modules/', '.venv/', 'src/__pycache__/', 'dist/', 'build/', 'target/'];
  assert.deepEqual(worktreeVerdict(w, facts({ status: status({ ignored: ['node_modules/'] }) })), { remove: true, deleteBranch: true }, 'what `npm ci` leaves goes with it');
  assert.deepEqual(worktreeVerdict(w, facts({ status: status({ ignored: allowed }) })), { remove: true, deleteBranch: true }, 'what one command rebuilds goes with it');
  assert.equal(reason(facts({ status: status({ ignored: ['node_modules/', '.env'] }) })), ignores('.env') + byHand);
  assert.equal(reason(facts({ status: status({ ignored: ['.env', 'tmp/', 'a.log', 'dist/x.js', 'build'] }) })), `${ignores('.env', 'tmp/', 'a.log')} and 2 more${byHand}`);
  // Folders other tools rebuild are not in the owner's rule: each keeps it.
  for (const e of ['coverage/', '.cache/', 'out/', 'vendor/', '.next/']) assert.equal(reason(facts({ status: status({ ignored: [e] }) })), ignores(e) + byHand, e);
  // Only a whole folder of one of those names, spelled as the rule spells it: a file of that name, a file in one, or a
  // folder named like one of them is not. Nor a file whose name is one of them and one more letter: it would read as
  // that folder if the rule did not ask for the folder's slash.
  for (const e of ['node_modules', 'dist/x.js', 'my-build/', 'node_modules_old/', '.env/', 'Node_Modules/', 'DIST/', 'dists', 'builds', 'targets', 'node_modules_', 'pkg/dists']) assert.equal(rebuildable(e), false, e);
  for (const e of allowed) assert.equal(rebuildable(e), true, e);
  // Once Fleet has deleted those folders itself, nothing git ignores may be left: the removal reads the status so again.
  assert.equal(statusRefusal(status({ ignored: ['node_modules/'] }), () => false), ignores('node_modules/'));
  assert.equal(statusRefusal(status({ ignored: ['.env'] }), () => true), null, 'the rule is the one handed in');
  assert.equal(statusRefusal(status({ ignored: allowed })), null, 'and is the owner\'s when none is');
  // Read again once Fleet has deleted those folders: what it deleted is said, before how to remove the rest by hand.
  const after = { path: w.path, deleted: ['node_modules/', 'pkg/dist/'] };
  assert.equal(statusRefusal(status({ ignored: ['.env'] }), () => false, after), `${ignores('.env')}; Fleet had deleted node_modules/, pkg/dist/ in it first, which one command rebuilds${byHand}`);
  assert.equal(statusRefusal(status({ untracked: 1 }), () => false, after), 'it has 1 new file; Fleet had deleted node_modules/, pkg/dist/ in it first, which one command rebuilds');
});

test("N-7 AC-3: the owner's rule is built in: the six folders of their answer (b), never git's own", () => {
  assert.deepEqual([...REBUILDABLE], ['node_modules', '.venv', '__pycache__', 'dist', 'build', 'target']);
  for (const e of ['.git/', 'x/.git/', '.github/', '.claude/', 'src/', 'tmp/']) assert.equal(rebuildable(e), false, e);
});

test("N-7 AC-3: commits not in the main checkout's branch keep it, and say so", () => {
  // Work never merged and a squash merge that main changed again since read alike: Fleet says only that it could not confirm it.
  assert.equal(reason(facts({ merged: 'no', mainBranch: 'main' })), `Fleet could not confirm that the work on ${w.branch} reached main; once it has, remove it by hand: git worktree remove ${w.path}`);
  // A node_modules in it goes first, by hand: git would delete it itself, and on Windows through a link in it (npm link).
  assert.equal(reason(facts({ merged: 'no', mainBranch: 'main', status: status({ ignored: ['node_modules/', 'pkg/dist/'] }) })),
    `Fleet could not confirm that the work on ${w.branch} reached main; once it has, remove it by hand: delete what git ignores in it (node_modules/, pkg/dist/), then git worktree remove ${w.path}`);
});

test('N-7 AC-3: another session in it, its claude still running, off its branch, outside .claude/worktrees or the roots: kept, each with its reason', () => {
  assert.match(reason(facts({ placed: false })), /^it is not where Fleet makes worktrees/);
  assert.equal(reason(facts({ inside: ['other'] })), 'session other runs in it');
  assert.equal(reason(facts({ alive: 4321 })), 'its claude (pid 4321) still runs');
  assert.equal(reason(facts({ status: status({ head: 'main' }), merged: undefined })), `it is on main, not ${w.branch}`);
  assert.equal(reason(facts({ status: status({ head: null }), merged: undefined })), `it is on a detached HEAD, not ${w.branch}`);
  // In this order: the first that holds is the reason.
  assert.match(reason(facts({ placed: false, inside: ['other'], alive: 1, status: status({ changed: 1 }) })), /^it is not where/);
  assert.equal(reason(facts({ inside: ['other'], alive: 1, status: status({ changed: 1 }) })), 'session other runs in it');
  assert.equal(reason(facts({ alive: 1, status: status({ changed: 1 }) })), 'its claude (pid 1) still runs');
  // A folder already gone: nothing for git to do, and its branch stays; but not while anything above holds.
  assert.deepEqual(worktreeVerdict(w, facts({ exists: false, status: undefined, merged: undefined })), { remove: false, fate: 'removed', reason: `its folder was already gone; its branch ${w.branch} stays` });
  assert.equal(reason(facts({ exists: false, alive: 7 })), 'its claude (pid 7) still runs');
});

test('N-7 AC-3: what git could not say keeps it: a failure, the time limit, or anything not read', () => {
  assert.equal(reason(facts({ status: undefined, merged: undefined, failed: 'git took longer than 45 s' })), 'Fleet could not tell whether anything would be lost (git took longer than 45 s)');
  assert.equal(reason(facts({ merged: undefined, failed: 'fatal: bad object' })), 'Fleet could not tell whether anything would be lost (fatal: bad object)');
  assert.match(reason(facts({ placed: undefined })), /^Fleet could not tell/, 'never removed on what was not read');
  assert.match(reason(facts({ exists: undefined })), /^Fleet could not tell/);
  assert.match(reason(facts({ merged: undefined })), /^Fleet could not tell/);
  assert.match(reason(facts({ status: undefined })), /^Fleet could not tell/);
  assert.match(reason(facts({ unwatched: undefined })), /^Fleet could not tell/, 'nor before the files git is told not to check are read');
  assert.match(reason(facts({ link: undefined })), /^Fleet could not tell/, 'nor before the links in it are looked for');
  assert.match(reason(facts({ failed: 'fatal: x' })), /^Fleet could not tell/, 'a failure keeps it even when the rest was read');
  const long = reason(facts({ status: undefined, failed: 'x'.repeat(500) }));
  assert.ok(long.length < REASON_MAX + 60 && capped('x'.repeat(500)).length === REASON_MAX, long);
});

test('N-7 AC-3: after git: removed, refused (kept) or partly removed, each said', () => {
  assert.deepEqual(afterRemove(w, { exists: false, listed: false }), { fate: 'removed' });
  assert.deepEqual(afterRemove(w, { exists: true, listed: true, error: "fatal: 'x' contains modified or untracked files, use --force to delete it" }), {
    fate: 'kept', reason: "git did not remove it: fatal: 'x' contains modified or untracked files, use --force to delete it",
  });
  assert.deepEqual(afterRemove(w, { exists: true, listed: false, error: 'error: failed to delete x: Permission denied' }), {
    fate: 'partly', reason: `git removed part of it and gave up: error: failed to delete x: Permission denied; what is left stays in ${w.path}, and its branch ${w.branch} too`,
  });
  // Git refused, or gave up, after Fleet had deleted the folders of the owner's rule (a locked worktree, a submodule): said.
  const locked = 'fatal: cannot remove a locked working tree';
  assert.deepEqual(afterRemove(w, { exists: true, listed: true, error: locked, deleted: ['node_modules/'] }), {
    fate: 'kept', reason: `git did not remove it: ${locked}; Fleet had deleted node_modules/ in it first, which one command rebuilds`,
  });
  assert.deepEqual(afterRemove(w, { exists: true, listed: false, error: 'x', deleted: ['a/', 'b/', 'c/', 'd/'] }), {
    fate: 'partly', reason: `git removed part of it and gave up: x; Fleet had deleted a/, b/, c/ and 1 more in it first, which one command rebuilds; what is left stays in ${w.path}, and its branch ${w.branch} too`,
  });
  assert.deepEqual(afterRemove(w, { exists: false, listed: false, deleted: ['node_modules/'] }), { fate: 'removed' }, 'gone: nothing to add');
});

test('git status as git writes it: its branch or a detached HEAD, its commit, what changed, what is new, what it ignores, a rename once', () => {
  const out = ['# branch.oid ' + 'c'.repeat(40), `# branch.head ${w.branch}`, '1 .M N... 100644 100644 100644 a a a.txt', '2 R. N... 100644 100644 100644 a a R100 new.txt', 'old.txt',
    'u UU N... 100644 100644 100644 100644 a a a both.txt', '? new file.txt', '! node_modules/', '! .env', ''].join('\0');
  assert.deepEqual(parseStatus(out), { head: w.branch, tip: 'c'.repeat(40), changed: 3, untracked: 1, ignored: ['node_modules/', '.env'] });
  assert.deepEqual(parseStatus('# branch.oid (initial)\0# branch.head (detached)\0'), { head: null, tip: null, changed: 0, untracked: 0, ignored: [] });
  assert.equal(statusRefusal(parseStatus(out)), 'it has 3 changes not committed and 1 new file');
});

test('N-7 AC-3: a file git is told not to check for changes keeps it, named: no status shows an edit in it', () => {
  assert.equal(reason(facts({ unwatched: ['a.txt'] })), 'git is told not to check a file in it for changes (assume-unchanged or skip-worktree): a.txt');
  assert.equal(reason(facts({ unwatched: ['a', 'b', 'c', 'd', 'e'] })), 'git is told not to check files in it for changes (assume-unchanged or skip-worktree): a, b, c and 2 more');
  assert.match(reason(facts({ unwatched: ['a.txt'], status: status({ changed: 1 }) })), /^it has 1 change/, 'what status shows comes first');
  // `git ls-files -v -z`: H a file git checks, h one assumed unchanged, S skip-worktree, s both.
  assert.deepEqual(unwatchedFiles(['H kept.txt', 'h assumed.txt', 'S sparse/x.txt', 's both.txt', 'M merge.txt', 'H with space.txt', ''].join('\0')), ['assumed.txt', 'sparse/x.txt', 'both.txt']);
  assert.deepEqual(unwatchedFiles(''), []);
});

test('N-7 AC-3: a link where deleting could pass through it keeps it, said at the decision', () => {
  assert.equal(reason(facts({ link: 'node_modules/dep' })), linkReason('node_modules/dep'));
  assert.equal(linkReason('x'), 'x in it is a link: deleting the folder could delete what it leads to outside');
  assert.equal(reason(facts({ link: 'x', unwatched: ['a.txt'] })), 'git is told not to check a file in it for changes (assume-unchanged or skip-worktree): a.txt', 'in this order');
  assert.match(reason(facts({ link: 'x', merged: 'no' })), /^x in it is a link/, 'before whether its work was merged');
});

test('N-7: only git 2.31 or newer makes a worktree; any other says why', () => {
  for (const ok of ['git version 2.31.0', 'git version 2.36.1.windows.1', 'git version 2.47.1', 'git version 3.0.0\n']) assert.equal(gitRefusal(ok), null, ok);
  assert.equal(gitRefusal('git version 2.30.9'), 'git on this computer is 2.30, too old (2.31 or newer is needed)');
  assert.equal(gitRefusal('git version 1.9.5.msysgit.1'), 'git on this computer is 1.9, too old (2.31 or newer is needed)');
  assert.equal(gitRefusal('hub version 2.14.2'), 'git on this computer did not say which version it is (hub version 2.14.2)');
  assert.equal(gitRefusal(''), 'git on this computer did not say which version it is (nothing)');
});

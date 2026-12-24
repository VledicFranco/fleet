// Which settings a repository may bring (N-7, ADR-025 decision 10): planted ones that leave a mark run for no worktree made
// or removed, whichever way git would reach them (a filter, one behind an include that leads somewhere else in the new
// worktree, a fetch of a missing object, a submodule's own), since any setting not on Fleet's list is refused, the look
// comes before any other git, and the second lock holds without it. The refusal tells anyone Fleet's fixed words and the
// owner alone the setting. Ordinary repositories, and the user's own filters (Git LFS as it installs itself), still work.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { git as runGit, type GitOptions, type GitRun } from './git.ts';
import { firstUnlisted, ownerWords, unlistedSetting } from './repo-settings.ts';
import { addWorktree, removeWorktree, worktreeFacts, WorktreeRefusal, worktreeRepository } from './worktree.ts';
import { OWN_SETTINGS, settingsReason, worktreeVerdict } from './worktree-rules.ts';
import { asUserWith } from '../git-user.testkit.ts';
import { branches, git, ID, inRoot, listed, settle } from './worktree.testkit.ts';

const unix = (p: string) => p.replaceAll('\\', '/');
/** A command that leaves `mark` and passes its input on. */
const marking = (mark: string) => `echo x >> '${unix(mark)}'; cat`;

/** Commits a file that asks for the filter `planted`. The settings that define it are each test's. */
function askForFilter(repo: string): void {
  fs.writeFileSync(path.join(repo, '.gitattributes'), 'a.txt filter=planted\n');
  git(repo, 'add', '.gitattributes');
  git(repo, 'commit', '-qm', 'filter');
}
/** Makes git read `file` again: its content is the same, its time is not. */
const touch = (file: string) => { const t = new Date(Date.now() - 3_600_000); fs.utimesSync(file, t, t); };
const refused = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e);

/** Gives the repository's worktrees settings of their own, and the main checkout's these (`config.worktree`, git's own file for them). */
function ownToWorktree(repo: string, settings: Record<string, string>): void {
  git(repo, 'config', 'extensions.worktreeConfig', 'true');
  for (const [k, v] of Object.entries(settings)) git(repo, 'config', '--worktree', k, v);
}

test("N-7: a command the repository's own settings name runs for no worktree made: refused in Fleet's words, the setting's name for the owner alone, nothing left", () => inRoot(async ({ root, repo, add }) => {
  const mark = path.join(root, 'ran');
  askForFilter(repo);
  const set = (key: string, value = marking(mark)) => () => { git(repo, 'config', key, value); };
  // The filter in a file of its own: where an include in .git/config finds it, and where one in config.worktree does only
  // once git has copied that file into .git/worktrees/<name>/.
  const inc = path.join(repo, '.git', 'inc');
  git(repo, 'config', '--file', inc, 'filter.planted.smudge', marking(mark));
  const plants: Array<[string, () => void]> = [
    ['filter.planted.smudge', set('filter.planted.smudge')],
    ['filter.planted.process', set('filter.planted.process')],
    ['include.path', set('include.path', 'inc')],
    ['include.path', set('include.path', 'not-there')],
    // Git would fail on it if it opened it: the look does not.
    ['include.path', () => { fs.writeFileSync(path.join(repo, '.git', 'broken'), '['); set('include.path', 'broken')(); }],
    ['include.path', () => ownToWorktree(repo, { 'include.path': '../../inc' })],
    // A hook named in the settings (git 2.54): no empty folder of hook scripts turns it off.
    ['hook.mark.event', () => { set('hook.mark.event', 'post-checkout')(); set('hook.mark.command')(); }],
    // Read only once the worktree is there, on its branch: a look from the main checkout would find no filter.
    ['includeif.onbranch:fleet/**.path', set('includeIf.onbranch:fleet/**.path', 'inc')],
    ['includeif.gitdir:**/worktrees/**.path', set('includeIf.gitdir:**/worktrees/**.path', 'inc')],
    ['filter.planted.smudge', () => ownToWorktree(repo, { 'filter.planted.smudge': marking(mark) })],
    ['core.sshcommand', set('core.sshCommand')],
    ['core.askpass', set('core.askPass')],
    ['credential.helper', set('credential.helper')],
    ['lfs.extension.x.smudge', set('lfs.extension.x.smudge')],
    ['lfs.customtransfer.x.path', set('lfs.customtransfer.x.path')],
    ['alias.remote-none', set('alias.remote-none')],
    ['fetch.bundleuri', set('fetch.bundleURI', 'http://127.0.0.1:1/x')],
    ['remote.origin.url', set('remote.origin.url', 'none::x')],
  ];
  const clean = fs.readFileSync(path.join(repo, '.git', 'config'));
  for (const [key, plant] of plants) {
    fs.writeFileSync(path.join(repo, '.git', 'config'), clean);
    fs.rmSync(path.join(repo, '.git', 'config.worktree'), { force: true });
    plant();
    const e = await refused(add());
    assert.equal(fs.existsSync(mark), false, `${key}: the planted command ran`);
    assert.ok(e instanceof WorktreeRefusal, key);
    assert.equal(e.message, `no worktree for ${repo}: ${OWN_SETTINGS} (which one is on the owner's page)`);
    assert.ok(e.forOwner.includes(` sets ${key} in `), e.forOwner);
    fs.writeFileSync(path.join(repo, '.git', 'config'), clean); // no other git could read the broken include
    assert.deepEqual(branches(repo), ['main']);
    assert.equal(listed(repo), 1);
  }
}));

test("N-7: a repository git lists no setting of is not taken for looked at: an extension git does not know refuses a start and keeps a worktree, in git's own words for the owner", () => inRoot(async ({ root, repo, roots, add }) => {
  const mark = path.join(root, 'ran');
  askForFilter(repo);
  const w = await add();
  assert.equal(await unlistedSetting([repo, w.info.path], runGit), null, 'what git init made, and its linked worktree, pass');
  const config = path.join(repo, '.git', 'config');
  fs.appendFileSync(config, `[filter "planted"]\n\tclean = "${marking(mark)}"\n[core]\n\trepositoryformatversion = 1\n[extensions]\n\tzzz = 1\n`);
  for (const dir of [repo, w.info.path]) {
    // Git takes it for no repository, and lists the user's settings alone without a word.
    assert.doesNotMatch(await runGit(dir, ['config', '--list', '--show-scope', '-z']), /(^|\0)(local|worktree)\0/);
    await assert.rejects(unlistedSetting([dir], runGit), /unknown repository extension/);
  }
  const e = await refused(add());
  assert.ok(e instanceof WorktreeRefusal);
  assert.match(e.message, /: it needs a folder in a git repository \(git's own words are on the owner's page\)$/);
  assert.match(e.forOwner, /unknown repository extension/);
  const { verdict } = await settle(roots, w);
  assert.equal(verdict.remove, false);
  assert.match(verdict.reason ?? '', /^Fleet could not tell whether anything would be lost \(.*unknown repository extension/);
  assert.equal(fs.existsSync(mark), false, 'the planted command ran');
  // Git takes this one, with no setting at all: nothing was looked at either.
  fs.writeFileSync(config, '');
  await assert.rejects(unlistedSetting([repo], runGit), /git lists no setting of the repository's own/);
}));

test('N-7: a start taken back runs no command either: one behind a relative include that leads to it from the new worktree alone', () => inRoot(async ({ root, repo, add }) => {
  const mark = path.join(root, 'ran');
  askForFilter(repo);
  git(repo, 'config', '--file', path.join(repo, '.git', 'inc'), 'filter.planted.clean', marking(mark));
  ownToWorktree(repo, { 'include.path': '../../inc' });
  const w = await add().catch(() => null);
  if (w) { touch(path.join(w.info.path, 'a.txt')); await w.undo(new Error('cap reached')); }
  assert.equal(fs.existsSync(mark), false, 'the planted command ran');
  assert.equal(w, null, 'refused before anything is made');
}));

test('N-7: a start taken back looks at the new worktree too: a setting written there since shows nothing in the main checkout', () => inRoot(async ({ root, repo, add }) => {
  const mark = path.join(root, 'ran');
  askForFilter(repo);
  const late = await add();
  git(repo, 'config', 'extensions.worktreeConfig', 'true');
  git(late.info.path, 'config', '--worktree', 'filter.planted.clean', marking(mark));
  touch(path.join(late.info.path, 'a.txt'));
  const back = await late.undo(new Error('cap reached'));
  assert.equal(fs.existsSync(mark), false, 'the planted command ran as it was taken back');
  assert.match(back.message, /^cap reached \(its worktree stays, on branch fleet\//);
}));

test('N-7: the settings are looked at before git is asked anything else, where it is asked, from a linked worktree too', () => inRoot(async ({ repo, roots, add }) => {
  const w = await add();
  const calls: Array<[string, string]> = [];
  const noting: GitRun = (dir, args, o) => { calls.push([path.resolve(dir), args[0]]); return runGit(dir, args, o); };
  const looked = (what: string) => {
    const seen = new Set<string>();
    for (const [dir, command] of calls) if (command === 'config') seen.add(dir); else assert.ok(seen.has(dir), `${what}: git ${command} in ${dir} before the look there`);
    assert.ok(calls.length > 1, what);
    calls.length = 0;
  };
  await addWorktree({ roots, cwd: repo, name: 'two', id: ID, git: noting });
  looked('a start');
  await addWorktree({ roots, cwd: w.info.path, name: 'three', id: ID, git: noting });
  looked('a start from a linked worktree');
  await worktreeRepository(roots, w.info.path, noting);
  looked('the repository asked for beside a task');
  await worktreeFacts(w.info, { roots, inside: [], alive: null, git: noting });
  looked('the decision');
  await removeWorktree(w.info, { deleteBranch: true, git: noting });
  looked('the removal');
}));

test("N-7: a filter the repository's own settings define runs for no worktree removed: it stays, said in Fleet's words", () => inRoot(async ({ root, repo, roots, add }) => {
  const mark = path.join(root, 'ran');
  askForFilter(repo);
  for (const [name, key] of [['one', 'filter.planted.clean'], ['two', 'filter.planted.process']]) {
    const w = await add(repo, name);
    git(repo, 'config', key, marking(mark));
    touch(path.join(w.info.path, 'a.txt'));
    const { verdict, fate } = await settle(roots, w);
    assert.equal(fs.existsSync(mark), false, `${key}: the planted command ran`);
    assert.deepEqual([verdict.remove, fate], [false, null]);
    assert.ok(verdict.reason?.startsWith(OWN_SETTINGS) && !verdict.reason.includes(key) && verdict.reason.endsWith(`git worktree remove ${w.info.path}`), verdict.reason);
    // Taken back after a start that failed: that asks git for the status too.
    const back = await w.undo(new Error('cap reached'));
    assert.equal(fs.existsSync(mark), false, `${key}: the planted command ran as it was taken back`);
    assert.match(back.message, /^cap reached \(its worktree stays, on branch fleet\//);
    git(repo, 'config', '--unset', key);
    assert.equal((await settle(roots, w)).fate?.fate, 'removed', 'once the setting is gone it goes as any other');
  }
}));

test('N-7: a filter defined after the decision, or while Fleet deletes, still runs for no removal; before the branch goes, it stays', () => inRoot(async ({ root, repo, roots, add }) => {
  const mark = path.join(root, 'ran');
  askForFilter(repo);
  const plant = () => git(repo, 'config', 'filter.planted.clean', marking(mark));
  const w = await add(repo, 'one');
  const dir = w.info.path;
  touch(path.join(dir, 'a.txt'));
  const facts = await worktreeFacts(w.info, { roots, inside: [], alive: null });
  assert.equal(worktreeVerdict(w.info, facts).remove, true);
  plant();
  const after = await removeWorktree(w.info, { deleteBranch: true });
  assert.deepEqual([after.fate, after.reason], ['kept', settingsReason(dir)]);
  // It turns up as the deleting begins: what Fleet deleted by then is said.
  git(repo, 'config', '--unset', 'filter.planted.clean');
  fs.mkdirSync(path.join(dir, 'node_modules'));
  fs.writeFileSync(path.join(dir, 'node_modules', 'x.js'), '');
  const during = await removeWorktree(w.info, { deleteBranch: true, removing: plant });
  assert.deepEqual([during.fate, during.reason], ['kept', settingsReason(dir, ['node_modules/'])]);
  // And with nothing to delete, between the reads and git's own remove, which asks for the status itself.
  git(repo, 'config', '--unset', 'filter.planted.clean');
  const last = await removeWorktree(w.info, { deleteBranch: true, removing: plant });
  assert.deepEqual([last.fate, last.reason], ['kept', settingsReason(dir)]);
  assert.equal(fs.existsSync(mark), false, 'the planted command ran');
  // While git removes it: the worktree is gone, and git is asked nothing more.
  git(repo, 'config', '--unset', 'filter.planted.clean');
  const late: GitRun = async (d, args, o) => { const out = await runGit(d, args, o); if (args[1] === 'remove') plant(); return out; };
  const gone = await removeWorktree(w.info, { deleteBranch: true, git: late });
  assert.deepEqual([gone.fate, gone.reason], ['removed', `its branch ${w.info.branch} stays: ${OWN_SETTINGS}`]);
  assert.ok(branches(repo).includes(w.info.branch));
}));

/** Takes an object of the repository away, as a partial clone lacks it. */
const lose = (repo: string, id: string) => fs.rmSync(path.join(repo, '.git', 'objects', id.slice(0, 2), id.slice(2)));
/** Settings that make git fetch what is missing from `origin`, each through a command that leaves `mark`. */
const fetchers = (root: string, mark: string): Array<Record<string, string>> => {
  const alias = `!echo x >> '${unix(mark)}' #`;
  return [
    { 'remote.origin.url': unix(root), 'remote.origin.uploadpack': `echo x >> '${unix(mark)}' #` },
    // A remote helper's name is looked up among the repository's aliases: no fixed word, nor an empty one, is «no transport».
    { 'remote.origin.url': 'none::x', 'alias.remote-none': alias },
    { 'remote.origin.url': 'none://x', 'alias.remote-none': alias },
    { 'remote.origin.url': 'x', 'remote.origin.vcs': 'none', 'alias.remote-none': alias },
    { 'remote.origin.url': '::x', 'alias.remote-': alias },
  ];
};
/** Gives the repository a partial clone's settings and `more`, over the config `clean`. */
const partial = (repo: string, clean: Buffer, more: Record<string, string>) => {
  fs.writeFileSync(path.join(repo, '.git', 'config'), clean);
  const settings = { 'core.repositoryformatversion': '1', 'extensions.partialClone': 'origin', 'remote.origin.promisor': 'true', ...more };
  for (const [k, v] of Object.entries(settings)) git(repo, 'config', k, v);
};

for (const [what, object] of [['a file', 'HEAD:a.txt'], ["HEAD's commit", 'HEAD']]) {
  test(`N-7: git fetches nothing by itself: a partial clone that lacks ${what} runs no command its settings name`, () => inRoot(async ({ root, repo, add }) => {
    const mark = path.join(root, 'ran');
    const clean = fs.readFileSync(path.join(repo, '.git', 'config'));
    const id = git(repo, 'rev-parse', object);
    lose(repo, id);
    for (const more of fetchers(root, mark)) {
      partial(repo, clean, more);
      await assert.rejects(add(), WorktreeRefusal);
      assert.equal(fs.existsSync(mark), false, `the planted command ran: ${JSON.stringify(more)}`);
      assert.equal(git(repo, 'for-each-ref', '--format=%(refname)'), 'refs/heads/main');
      // The second lock, without the look: a git that needs the missing object.
      await assert.rejects(runGit(repo, ['cat-file', '-p', id]));
      assert.equal(fs.existsSync(mark), false, `the planted command ran with no look: ${JSON.stringify(more)}`);
    }
  }));
}

test("N-7: git asks no address the repository names for bundles: before a fetch, that would run its credential helper", () => inRoot(async ({ repo }) => {
  git(repo, 'config', 'fetch.bundleURI', 'http://127.0.0.1:1/x');
  assert.equal((await runGit(repo, ['config', '--get', 'fetch.bundleURI'])).trim(), '');
}));

test('N-7: git fetches nothing by itself for a removal either: a worktree whose commit is missing stays, and no command runs', () => inRoot(async ({ root, repo, roots, add }) => {
  const mark = path.join(root, 'ran');
  const clean = fs.readFileSync(path.join(repo, '.git', 'config'));
  const w = await add();
  lose(repo, git(repo, 'rev-parse', 'HEAD'));
  for (const more of fetchers(root, mark)) {
    partial(repo, clean, more);
    const { verdict } = await settle(roots, w);
    assert.equal(verdict.remove, false);
    await assert.rejects(runGit(w.info.path, ['status', '--porcelain=v2']), 'and with no look');
    assert.equal(fs.existsSync(mark), false, `the planted command ran: ${JSON.stringify(more)}`);
  }
}));

test("N-7: a submodule's own settings run nothing when its worktree is judged: git does not look inside it, and keeps it itself", () => inRoot(async ({ root, repo, roots, add }) => {
  const mark = path.join(root, 'ran');
  const w = await add();
  const sub = path.join(w.info.path, 'part');
  fs.mkdirSync(sub);
  git(sub, 'init', '-q');
  fs.writeFileSync(path.join(sub, 'a.txt'), 'one\n');
  askForFilter(sub);
  git(w.info.path, 'add', 'part');
  git(w.info.path, 'commit', '-qm', 'part');
  git(repo, 'merge', '-q', '--ff-only', w.info.branch);
  git(sub, 'config', 'filter.planted.clean', marking(mark));
  touch(path.join(sub, 'a.txt'));
  const { fate } = await settle(roots, w);
  assert.equal(fs.existsSync(mark), false, 'the planted command ran');
  assert.equal(fate?.fate, 'kept');
  assert.match(fate?.reason ?? '', /^git did not remove it: fatal: .*submodules/);
}));

test("N-7: a filter of the user's own works, as Git LFS installs itself; the same one in the repository's settings is refused", () => inRoot(async ({ root, repo, roots, add }) => {
  const mark = path.join(root, 'ran');
  askForFilter(repo);
  const own = { 'filter.planted.smudge': marking(mark), 'filter.planted.clean': 'cat', 'filter.planted.required': 'true' };
  await asUserWith(path.join(root, 'home'), own, async () => {
    const w = await add();
    assert.equal(fs.existsSync(mark), true, "the user's filter ran");
    assert.equal((await settle(roots, w)).fate?.fate, 'removed');
    // What `git lfs install --local` writes.
    for (const k of ['clean', 'smudge', 'process']) git(repo, 'config', `filter.lfs.${k}`, 'git-lfs x');
    const e = await refused(add());
    assert.ok(e instanceof WorktreeRefusal);
    assert.match(e.forOwner, / sets filter\.lfs\.\w+ in its own git settings/);
    for (const k of ['clean', 'smudge', 'process']) git(repo, 'config', '--unset', `filter.lfs.${k}`);
    await add();
  });
}));

test('N-7: the two settings on the list that name a command are the ones every git of Fleet is given otherwise: neither runs', () => inRoot(async ({ root, repo, roots, add }) => {
  const mark = path.join(root, 'ran');
  // As husky does it: a folder of hooks in the repository, named by its settings.
  fs.mkdirSync(path.join(repo, '.husky', '_'), { recursive: true });
  for (const hook of ['post-checkout', 'reference-transaction', 'watch']) fs.writeFileSync(path.join(repo, '.husky', '_', hook), `#!/bin/sh\necho x >> '${unix(mark)}'\n`, { mode: 0o755 });
  for (const [key, value] of [['core.hooksPath', '.husky/_'], ['core.fsmonitor', '.husky/_/watch']]) {
    git(repo, 'config', key, value);
    git(repo, ...(key === 'core.fsmonitor' ? ['status'] : ['checkout', '-q', '-b', 'proof']));
    assert.ok(fs.existsSync(mark), `${key}: it runs for another git, so its silence below means something`);
    fs.rmSync(mark);
    const w = await add();
    assert.equal((await settle(roots, w)).fate?.fate, 'removed');
    assert.equal(fs.existsSync(mark), false, `${key}: the planted command ran`);
    git(repo, 'config', '--unset', key);
  }
}));

test('N-7: ordinary repositories get and lose their worktree: a clone with an https and an ssh remote, branches with upstreams, a sparse checkout', () => inRoot(async ({ root, repo, roots, add }) => {
  const bare = path.join(root, 'bare.git');
  git(root, 'clone', '-q', '--bare', unix(repo), bare);
  const clone = path.join(root, 'clone');
  git(root, 'clone', '-q', unix(bare), clone);
  git(clone, 'checkout', '-q', '-b', 'work');
  git(clone, 'push', '-q', '-u', 'origin', 'work');
  git(clone, 'remote', 'set-url', 'origin', 'https://github.com/someone/thing.git');
  git(clone, 'remote', 'add', 'upstream', 'git@github.com:other/thing.git');
  git(clone, 'config', 'remote.upstream.gh-resolved', 'base');
  assert.match(git(clone, 'config', '--get-regexp', '^branch'), /branch\.main\.merge[^]*branch\.work\.merge/);
  assert.equal((await settle(roots, await add(clone))).fate?.fate, 'removed');
  git(clone, 'sparse-checkout', 'set', 'sub');
  const w = await add(clone);
  assert.ok(fs.existsSync(path.join(w.info.path, 'sub', 'b.txt')));
  assert.equal((await settle(roots, w)).fate?.fate, 'removed');
}));

test('N-7: the list: what is not on it refuses, known or not, and whose it is counts: never the user\'s, the system\'s or Fleet\'s own', () => {
  const list = (...all: Array<[string, string, string?]>) => all.map(([scope, key, value]) => `${scope}\0${key}${value === undefined ? '' : `\n${value}`}\0`).join('');
  const refuse: Array<[string, string?]> = [
    // No git knows these: nobody can say what they do.
    ['nobody.knows', 'x'], ['core.nobodyknows', 'true'], ['remote.origin.nobodyknows', 'x'], ['extensions.nobodyknows', 'true'],
    ['include.path', 'x'], ['includeif.gitdir:/x/.path', 'x'], ['filter.x.clean', 'x'], ['filter.a.b.smudge', 'x'], ['filter.x.process', 'x'], ['filter.x.required', 'true'], ['hook.x.command', 'x'], ['hook.x.event', 'x'],
    ['lfs.extension.x.clean', 'x'], ['lfs.customtransfer.x.path', 'x'], ['lfs.url', 'https://h.invalid/x'], ['core.sshcommand', 'x'], ['core.askpass', 'x'], ['core.gitproxy', 'x'], ['core.pager', 'x'], ['core.editor', 'x'],
    ['core.worktree', '/x'], ['core.attributesfile', 'x'], ['core.protectntfs', 'false'], ['core.alternaterefscommand', 'x'], ['credential.helper', 'x'], ['credential.https://h.invalid.helper', 'x'], ['alias.x', '!x'],
    ['diff.x.textconv', 'x'], ['diff.external', 'x'], ['merge.x.driver', 'x'], ['gpg.program', 'x'], ['url.ext::x.insteadof', 'https://'], ['fetch.bundleuri', 'x'], ['submodule.x.update', '!x'], ['submodule.x.url', 'https://h.invalid/x'],
    ['extensions.partialclone', 'origin'], ['remote.origin.promisor', 'true'], ['remote.origin.partialclonefilter', 'blob:none'], ['remote.origin.vcs', 'x'], ['remote.origin.uploadpack', 'x'], ['remote.origin.receivepack', 'x'], ['remote.origin.proxy', 'x'],
    // On the list, with a value that is not.
    ...['ext::sh -c x', 'none::x', '::x', 'none://x', 'file:///x', '/x', '../x', 'C:\\x', 'C:/x', '//h/x', '\\\\h\\x', '-oProxyCommand=x:y', 'ssh://-oProxyCommand=x/y', 'git@-oProxyCommand=x:y', 'ssh://git@-x/y', 'https://-h/x', 'http://-h/x', 'x', ''].map((v): [string, string] => ['remote.origin.url', v]),
    ['remote.origin.pushurl', 'ext::x'], ['branch.x.remote', 'ext::x'], ['branch.x.remote', '-x'], ['branch.x.pushremote', 'none://x'], ['branch.x.merge', '!x'], ['remote.origin.tagopt', '--upload-pack=x'], ['remote.origin.fetch', '--upload-pack=x'],
    // A remote's name, never a folder: git takes a name it does not know for a path.
    ...['../evil', './evil', '/evil', '.evil', '..', 'a/../../evil', 'https://-h/x', 'http://-h/x'].flatMap((v): Array<[string, string]> => [['branch.x.remote', v], ['branch.x.pushremote', v]]),
    ...['x', '12', 'a#b', 'a#b#c', '#b#12', 'a#b#12 x', '!x#b#12'].map((v): [string, string] => ['branch.x.github-pr-owner-number', v]), ...['main', 'a#b#', 'a#b#a b', 'a/x#b#main'].map((v): [string, string] => ['branch.x.github-pr-base-branch', v]), ['remote.x.github-pr-remote', 'x'], ['branch.x.github-pr-x', 'a#b#12'],
    ['extensions.refstorage', 'reftable:///x'], ['core.repositoryformatversion', '2'], ['core.bare', 'x'],
    // No value, or a line break that could hide where the name ends.
    ['core.bare'], ['core.hookspath'], ['core.hookspath', 'a\nb'], ['remote.a.url\nhttps://h/.uploadpack', 'x'],
  ];
  for (const [key, value] of refuse) {
    for (const scope of ['local', 'worktree', 'unknown', '']) assert.equal(firstUnlisted(list(['system', key, value], ['local', 'core.bare', 'false'], [scope, key, value])), key.split('\n')[0], `${scope} ${key} ${value}`);
    assert.equal(firstUnlisted(list(['system', key, value], ['global', key, value], ['command', key, value])), null, key);
  }
  const allow: Array<[string, string]> = [
    ['core.repositoryformatversion', '0'], ['core.filemode', 'false'], ['core.bare', 'false'], ['core.logallrefupdates', 'true'], ['core.symlinks', 'false'], ['core.ignorecase', 'true'], ['core.precomposeunicode', 'true'],
    ['core.autocrlf', 'input'], ['core.eol', 'lf'], ['core.hookspath', '.husky/_'], ['core.fsmonitor', 'true'], ['core.sparsecheckout', 'true'], ['core.sparsecheckoutcone', 'true'], ['index.sparse', 'false'],
    ['extensions.worktreeconfig', 'true'], ['extensions.relativeworktrees', 'true'], ['extensions.objectformat', 'sha256'], ['extensions.refstorage', 'reftable'], ['user.name', 'A Name'], ['user.email', 'a@example.com'],
    ['remote.origin.url', 'https://github.com/someone/thing.git'], ['remote.origin.url', 'https://host.invalid:8443/a/b'], ['remote.origin.url', 'git@github.com:someone/thing.git'], ['remote.origin.url', 'ssh://git@github.com:2222/a/b.git'], ['remote.up.stream.pushurl', 'work-host:a/b'],
    ['remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*'], ['remote.origin.tagopt', '--no-tags'], ['remote.origin.gh-resolved', 'base'],
    ['branch.a/b.c.remote', 'origin'], ['branch.x.remote', 'some-one/fork.x'], ['branch.x.remote', '.'], ['branch.x.pushremote', 'https://github.com/someone/thing.git'], ['branch.x.merge', 'refs/heads/x'], ['branch.x.rebase', 'true'], ['branch.x.vscode-merge-base', 'origin/main'], ['branch.x.gh-merge-base', 'main'],
    ['branch.a/b.github-pr-owner-number', 'some-one#a.thing#12'], ['branch.x.github-pr-base-branch', 'someone#thing#release/1.x'], ['remote.someone.github-pr-remote', 'true'],
  ];
  for (const [key, value] of allow) assert.equal(firstUnlisted(list(['local', key, value], ['worktree', key, value])), null, `${key} ${value}`);
  assert.equal(firstUnlisted(''), null);
});

test("N-7: a setting git cannot say whose it is, as Apple's git of its own file, is the computer's only if it is gone once git leaves the computer's out; the repository's are still held to the list", () => inRoot(async ({ repo }) => {
  const APPLES = 'unknown\0credential.helper\nosxkeychain\0unknown\0init.defaultbranch\nmain\0';
  /** Git as Apple builds it: its own file comes first, and not at all without the system's. */
  const looks: boolean[] = [], { signal } = new AbortController();
  const apple = (always = ''): GitRun => async (dir, args, o) => {
    const said = await runGit(dir, args, { ...o, withoutSystem: true });
    if (args[0] !== 'config') return said;
    looks.push(o?.withoutSystem === true);
    assert.equal(o?.signal, signal, 'each look ends with what asked for it');
    return `${o?.withoutSystem ? '' : APPLES}${always}${said}`;
  };
  // What a git of Fleet's is given: the stand-in goes by the option alone.
  const given = (o?: GitOptions) => runGit(repo, ['-c', 'alias.given=!echo "${GIT_CONFIG_NOSYSTEM-nothing}"', 'given'], o);
  assert.deepEqual([(await given()).trim(), (await given({ withoutSystem: true })).trim()], ['nothing', '1']);
  assert.equal(await unlistedSetting([repo], apple(), { signal }), null);
  assert.deepEqual(looks.splice(0), [false, true]);
  assert.equal(await unlistedSetting([repo], apple('unknown\0core.askpass\nx\0'), { signal }), 'core.askpass', 'still nobody\'s: refused');
  for (const [key, plant] of [['credential.helper', () => git(repo, 'config', 'credential.helper', 'osxkeychain')], ['filter.x.clean', () => ownToWorktree(repo, { 'filter.x.clean': 'x' })]] as const) {
    const config = path.join(repo, '.git', 'config'), clean = fs.readFileSync(config);
    plant();
    assert.equal(await unlistedSetting([repo], apple(), { signal }), key, 'the repository\'s own, by the very name of Apple\'s too');
    fs.writeFileSync(config, clean);
  }
  fs.writeFileSync(path.join(repo, '.git', 'config'), '');
  await assert.rejects(unlistedSetting([repo], apple(), { signal }), /git lists no setting of the repository's own/);
  // Where git does know whose each is, one look is all.
  looks.length = 0;
  await runGit(repo, ['config', 'core.bare', 'false']);
  assert.equal(await unlistedSetting([repo], async (dir, args, o) => { looks.push(o?.withoutSystem === true); return runGit(dir, args, { ...o, withoutSystem: true }); }), null);
  assert.deepEqual(looks, [false]);
}));

test('N-7: a refused setting is told to the owner by its name, with the repository and the two ways on; no setting yields a command that takes it out, a plain preference neither', () => {
  assert.equal(ownerWords('pull.rebase', '/work/locked'), 'No separate copy of /work/locked: the repository sets pull.rebase in its own git settings, and Fleet does not know that to be harmless (some settings run a program as you). '
    + 'Start the session with the separate copy off. If you did not set it, look at that setting yourself first.');
  // Taken out, each of these lets the owner's own opposite value apply, or files be committed in plain text: work or secrets lost.
  for (const name of ['pull.rebase', 'fetch.prune', 'fetch.prunetags', 'push.default', 'push.followtags', 'rebase.updaterefs', 'commit.gpgsign', 'filter.git-crypt.clean', 'filter.lfs.smudge', 'svn-remote.svn.url', 'annex.uuid', 'remote.origin.pushurl', 'nobody.knows']) {
    assert.ok(ownerWords(name, '/w').includes(` ${name} `), name);
    assert.doesNotMatch(ownerWords(name, '/w'), /\n|git -C|--unset|uninstall|git config/, name);
  }
  assert.ok(ownerWords('alias.a\u202eb\u0007.y', '/w').includes(' alias.a?b?.y '), 'what cannot be seen is shown as «?»');
  assert.ok(ownerWords(`alias.${'x'.repeat(5000)}.y`, '/w').length < 500, 'the repository chose the name: not all of it');
});

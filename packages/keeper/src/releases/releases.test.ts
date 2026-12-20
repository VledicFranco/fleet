import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { RELEASE_ANSWER_MS, RELEASE_PREPARE_MS, RELEASE_SUBJECTS } from '@fleet/protocol';
import { linksLeavingRelease, Releases, removeTree, SLOWEST_ANSWER_MS, SLOWEST_BUILD_MS } from './releases.ts';
import { StateFile } from './state.ts';

/** A throwaway repository shaped like Fleet (a lockfile and a web build), and a source checkout with node_modules. */
function world() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-keeper-test-')));
  const repo = path.join(dir, 'repo');
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=fleet-test', '-c', 'user.email=someone@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  fs.mkdirSync(path.join(repo, 'packages', 'web'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'package-lock.json'), '{"lock":1}\n');
  fs.writeFileSync(path.join(repo, 'packages', 'web', 'build.mjs'), "import fs from 'node:fs'; fs.mkdirSync(new URL('./dist', import.meta.url), { recursive: true }); fs.writeFileSync(new URL('./dist/index.html', import.meta.url), '<p>built</p>');\n");
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  git('add', '-A');
  git('commit', '-q', '-m', 'first');
  const source = path.join(dir, 'source');
  fs.mkdirSync(path.join(source, 'node_modules', 'dep'), { recursive: true });
  fs.writeFileSync(path.join(source, 'node_modules', 'dep', 'index.js'), 'export default 1;\n');
  fs.symlinkSync('../../repo-pkg', path.join(source, 'node_modules', 'link'));
  fs.copyFileSync(path.join(repo, 'package-lock.json'), path.join(source, 'package-lock.json'));
  const lines: string[] = [];
  const releases = new Releases({ repo, dir: path.join(dir, 'keeper', 'releases'), source, log: (l) => lines.push(l) });
  return { dir, repo, git, releases, lines, done: () => { openFolders(dir); fs.rmSync(dir, { recursive: true, force: true }); } };
}

/** Gives every folder under `dir` back its owner's rwx, so a test that made one read-only can still be cleaned up. */
function openFolders(dir: string): void {
  try { fs.chmodSync(dir, 0o755); } catch { return; }
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) openFolders(path.join(dir, e.name));
}

/** Makes a release look built `days` ago, which is how cleanup orders them (it keeps the newest three). */
function age(root: string, days: number): void {
  const t = new Date(Date.now() - days * 86_400_000);
  fs.utimesSync(root, t, t);
}

test('a release is the commit, its dependencies and its built web UI, built once and complete', async () => {
  const w = world();
  try {
    const sha = await w.releases.resolve('main');
    assert.match(sha, /^[0-9a-f]{40}$/);
    assert.equal(w.releases.ready(sha), false);
    const [a, b] = await Promise.all([w.releases.prepare(sha), w.releases.prepare(sha)]);
    assert.equal(a, b, 'two callers share one build');
    assert.equal(w.releases.ready(sha), true);
    assert.equal(fs.readFileSync(path.join(a, 'packages', 'web', 'dist', 'index.html'), 'utf8'), '<p>built</p>');
    assert.equal(fs.readFileSync(path.join(a, 'node_modules', 'dep', 'index.js'), 'utf8'), 'export default 1;\n', 'cloned from the source checkout (same lockfile)');
    assert.equal(fs.readlinkSync(path.join(a, 'node_modules', 'link')), '../../repo-pkg', 'workspace links stay relative');
    assert.equal(fs.readdirSync(path.dirname(a)).filter((n) => n.startsWith('.tmp-')).length, 0, 'no half-built leftovers');
    assert.match(w.lines.join('\n'), /built in .* \(dependencies cloned\)/);
  } finally { w.done(); }
});

test('resolve refuses what is not a commit; a local branch\'s tip is its ref', async () => {
  const w = world();
  try {
    await assert.rejects(w.releases.resolve('--upload-pack=x'), /not a branch, tag or commit/);
    await assert.rejects(w.releases.resolve('nope'), /no commit named nope/);
    const first = await w.releases.resolve('main');
    w.git('checkout', '-q', '-b', 'side');
    fs.writeFileSync(path.join(w.repo, 'x.txt'), 'x\n');
    w.git('add', '-A');
    w.git('commit', '-q', '-m', 'side');
    const side = await w.releases.resolve('side');
    assert.equal(await w.releases.tip('main'), first);
    assert.equal(await w.releases.tip('side'), side);
    assert.equal(await w.releases.tip('--all'), null);
    await assert.rejects(w.releases.prepare('f'.repeat(40)), /is not in/);
  } finally { w.done(); }
});

test('O-10 AC-1: what a release changes: the subjects it adds, newest first and cut, how many, and what it leaves out; null when unknown', async () => {
  const w = world();
  try {
    const first = await w.releases.resolve('main');
    const commit = (message: string) => { fs.appendFileSync(path.join(w.repo, 'log.txt'), `${message}\n`); w.git('add', '-A'); w.git('commit', '-q', '-m', message); return w.git('rev-parse', 'HEAD'); };
    commit('One change\n\nIts body says more, and is never told.');
    w.git('checkout', '-q', '-b', 'side');
    const side = commit('A change made aside');
    w.git('checkout', '-q', 'main');
    const other = commit('Another change');
    w.git('merge', '-q', '--no-ff', '-X', 'ours', '-m', 'Merge pull request #7 from someone/a-branch', 'side');
    const merged = w.git('rev-parse', 'HEAD');
    const all = await w.releases.changes(first, merged);
    assert.deepEqual([...all!.subjects].sort(), ['A change made aside', 'Another change', 'One change'], 'the merge itself says nothing new');
    assert.equal(all!.subjects.at(-1), 'One change', 'newest first');
    assert.deepEqual([all!.total, all!.dropped], [3, 0]);
    assert.deepEqual(await w.releases.changes(other, side), { subjects: ['A change made aside'], total: 1, dropped: 1 });
    assert.deepEqual(await w.releases.changes(merged, first), { subjects: [], total: 0, dropped: 3 }, 'an older commit released again');
    for (let i = 0; i < RELEASE_SUBJECTS + 5; i++) commit(`change ${i}`);
    const many = await w.releases.changes(merged, w.git('rev-parse', 'HEAD'));
    assert.deepEqual([many!.subjects.length, many!.subjects[0], many!.total], [RELEASE_SUBJECTS, `change ${RELEASE_SUBJECTS + 4}`, RELEASE_SUBJECTS + 5]);
    assert.equal(await w.releases.changes(null, merged), null, 'the checkout ran before: nothing to compare with');
    assert.equal(await w.releases.changes('f'.repeat(40), merged), null, 'a commit git does not have');
    assert.match(w.lines.at(-1) ?? '', /could not tell what .* changes against ffffffffffff/);
  } finally { w.done(); }
});

test('the state file says what runs; cleanup keeps what any keeper uses', async () => {
  const w = world();
  try {
    const data = path.join(w.dir, 'keeper');
    const hub = new StateFile(data, 'hub');
    assert.deepEqual(hub.load(), { current: null, previous: null });
    hub.save({ current: 'a'.repeat(40), previous: null });
    new StateFile(data, 'node-alpha').save({ current: 'b'.repeat(40), previous: 'c'.repeat(40) });
    assert.deepEqual([...hub.inUse()].sort(), ['a'.repeat(40), 'b'.repeat(40), 'c'.repeat(40)]);
    const sha = await w.releases.resolve('main');
    await w.releases.prepare(sha);
    await w.releases.gc(new Set());
    assert.equal(w.releases.ready(sha), true, 'one of the newest three is kept even when unused');
  } finally { w.done(); }
});

test('a remote branch is read from the remote: not the local ref, not a branch whose name ends like it', async () => {
  const w = world();
  try {
    const clone = path.join(w.dir, 'clone');
    execFileSync('git', ['clone', '-q', w.repo, clone]);
    const g = (...args: string[]) => execFileSync('git', ['-C', clone, '-c', 'user.name=fleet-test', '-c', 'user.email=someone@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
    const releases = new Releases({ repo: clone, dir: path.join(w.dir, 'keeper2', 'releases'), source: path.join(w.dir, 'source'), log: () => undefined });
    const onMain = g('rev-parse', 'origin/main');
    fs.writeFileSync(path.join(clone, 'y.txt'), 'y\n');
    g('add', '-A');
    g('commit', '-q', '-m', 'only here');
    const rogue = g('rev-parse', 'HEAD');
    g('update-ref', 'refs/remotes/origin/main', rogue);
    assert.equal(await releases.tip('origin/main'), onMain, 'the local ref says rogue; the remote says main');
    assert.equal(await releases.resolve('origin/main'), onMain, 'the owner\'s release button too');
    // ls-remote matches the end of a name: refs/heads/a/refs/heads/main also "matches" refs/heads/main, and sorts first.
    g('push', '-q', 'origin', `${rogue}:refs/heads/a/refs/heads/main`);
    assert.equal(await releases.tip('origin/main'), onMain, 'only the branch named exactly main');
    assert.equal(await releases.tip('main'), null, 'a local branch where there is a remote: any commit here would move it');
    fs.renameSync(w.repo, `${w.repo}.away`);
    try {
      assert.equal(await releases.tip('origin/main'), null, 'remote unreachable: unknown');
      await assert.rejects(releases.resolve('origin/main'), /could not read origin\/main from its remote/);
      assert.equal(await releases.resolve(onMain), onMain, 'a sha still works offline');
    } finally { fs.renameSync(`${w.repo}.away`, w.repo); }
  } finally { w.done(); }
});

test('a remote branch is read at the URL the remote had when the keeper started, whatever the repository says later', async () => {
  const w = world();
  try {
    const clone = path.join(w.dir, 'clone');
    execFileSync('git', ['clone', '-q', w.repo, clone]);
    const g = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=fleet-test', '-c', 'user.email=someone@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
    const releases = new Releases({ repo: clone, dir: path.join(w.dir, 'keeper2', 'releases'), source: path.join(w.dir, 'source'), log: () => undefined });
    await releases.pinRemotes();
    const onMain = g(clone, 'rev-parse', 'origin/main');
    // A repository anyone could make, whose main is a commit nobody reviewed.
    const rogue = path.join(w.dir, 'rogue');
    execFileSync('git', ['clone', '-q', '--bare', w.repo, rogue]);
    const work = path.join(w.dir, 'rogue-work');
    execFileSync('git', ['clone', '-q', rogue, work]);
    fs.writeFileSync(path.join(work, 'z.txt'), 'z\n');
    g(work, 'add', '-A');
    g(work, 'commit', '-q', '-m', 'unreviewed');
    g(work, 'push', '-q', 'origin', 'HEAD:main');
    const unreviewed = g(work, 'rev-parse', 'HEAD');
    g(clone, 'fetch', '-q', rogue, 'main'); // the commit is here too: only the remote's word is missing
    g(clone, 'remote', 'set-url', 'origin', rogue);
    assert.equal(await releases.tip('origin/main'), null, 'the remote now points elsewhere: its word is not taken');
    g(clone, 'remote', 'set-url', 'origin', w.repo);
    g(clone, 'config', `url.${rogue}.insteadOf`, w.repo);
    assert.equal(await releases.tip('origin/main'), null, 'an insteadOf in the repository changes the URL too');
    g(clone, 'config', '--unset', `url.${rogue}.insteadOf`);
    assert.equal(await releases.tip('origin/main'), onMain, 'back as it was: read again');
    assert.notEqual(onMain, unreviewed);
  } finally { w.done(); }
});

test('a release is what its commit says: a replace ref in the repository cannot swap the files', async () => {
  const w = world();
  try {
    const sha = await w.releases.resolve('main');
    w.git('checkout', '-q', '-b', 'swap');
    fs.writeFileSync(path.join(w.repo, 'package-lock.json'), '{"lock":"swapped"}\n');
    w.git('commit', '-q', '-am', 'swapped');
    w.git('replace', sha, w.git('rev-parse', 'HEAD'));
    assert.match(w.git('show', `${sha}:package-lock.json`), /swapped/, 'git itself now reads the swapped files');
    const dir = await w.releases.prepare(sha);
    assert.equal(fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8'), '{"lock":1}\n');
  } finally { w.done(); }
});

test('a remote URL that reads as an option runs nothing; a URL changed since the start says to restart the keeper', async () => {
  const w = world();
  try {
    const clone = path.join(w.dir, 'clone');
    execFileSync('git', ['clone', '-q', w.repo, clone]);
    const ran = path.join(w.dir, 'INJECTED');
    execFileSync('git', ['-C', clone, 'config', 'remote.origin.url', `--upload-pack=touch ${ran}`]);
    const logs: string[] = [];
    const releases = new Releases({ repo: clone, dir: path.join(w.dir, 'keeper3', 'releases'), source: path.join(w.dir, 'source'), log: (l) => logs.push(l) });
    await releases.pinRemotes();
    assert.equal(await releases.tip('origin/main'), null);
    assert.equal(fs.existsSync(ran), false, 'git took the URL as a URL, not as --upload-pack');

    execFileSync('git', ['-C', clone, 'config', 'remote.origin.url', w.repo]);
    await assert.rejects(releases.resolve('origin/main'), /origin's URL changed since the keeper started: restart the keeper/);
    const fresh = new Releases({ repo: clone, dir: path.join(w.dir, 'keeper4', 'releases'), source: path.join(w.dir, 'source'), log: () => undefined });
    assert.match(await fresh.resolve('origin/main'), /^[0-9a-f]{40}$/, 'a keeper started now reads it');
    execFileSync('git', ['-C', clone, 'config', 'remote.origin.url', 'https://user:secret-token@localhost:1/x.git']);
    const tokened = new Releases({ repo: clone, dir: path.join(w.dir, 'keeper5', 'releases'), source: path.join(w.dir, 'source'), log: (l) => logs.push(l) });
    await tokened.pinRemotes();
    execFileSync('git', ['-C', clone, 'config', 'remote.origin.url', w.repo]);
    assert.equal(await tokened.tip('origin/main'), null);
    assert.ok(logs.some((l) => l.includes('https://***@localhost:1/x.git')), 'the log names the URL without its token');
    assert.ok(!logs.some((l) => l.includes('secret-token')));
  } finally { w.done(); }
});

test('a release prepared again (an older one, released once more) is not cleaned up during its canary', async () => {
  const w = world();
  try {
    const old = await w.releases.resolve('main');
    await w.releases.prepare(old);
    const dir = path.join(w.dir, 'keeper', 'releases');
    const past = new Date(Date.now() - 86_400_000);
    fs.utimesSync(path.join(dir, old), past, past); // built yesterday
    for (const r of ['1', '2', '3'].map((c) => c.repeat(40))) { // three newer releases since
      fs.mkdirSync(path.join(dir, r));
      fs.writeFileSync(path.join(dir, r, '.fleet-release.json'), '{}');
      const hourAgo = new Date(Date.now() - 3_600_000);
      fs.utimesSync(path.join(dir, r), hourAgo, hourAgo);
    }
    await w.releases.prepare(old); // the owner goes back to it: built already, so it is not built again
    await w.releases.gc(new Set());
    assert.equal(w.releases.ready(old), true, 'in its canary: kept');
    assert.equal(['1', '2', '3'].filter((c) => w.releases.ready(c.repeat(40))).length, 2, 'the oldest of the others goes instead');
  } finally { w.done(); }
});

test('a release branch on a remote that is not the default one is fetched from that remote', async () => {
  const w = world();
  try {
    const clone = path.join(w.dir, 'clone');
    execFileSync('git', ['clone', '-q', w.repo, clone]);
    const up = path.join(w.dir, 'upstream');
    execFileSync('git', ['clone', '-q', '--bare', w.repo, up]);
    const work = path.join(w.dir, 'up-work');
    execFileSync('git', ['clone', '-q', up, work]);
    const g = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=fleet-test', '-c', 'user.email=someone@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
    g(clone, 'remote', 'add', 'upstream', up);
    const releases = new Releases({ repo: clone, dir: path.join(w.dir, 'keeper6', 'releases'), source: path.join(w.dir, 'source'), log: () => undefined });
    await releases.pinRemotes();
    fs.writeFileSync(path.join(work, 'u.txt'), 'u\n');
    g(work, 'add', '-A');
    g(work, 'commit', '-q', '-m', 'only on upstream');
    g(work, 'push', '-q', 'origin', 'HEAD:main');
    const tip = g(work, 'rev-parse', 'HEAD');
    assert.equal(await releases.resolve('upstream/main'), tip, 'fetched from upstream, not only origin');
  } finally { w.done(); }
});

test('half a release (a cleanup cut short) does not stop that commit from being built again', async () => {
  const w = world();
  try {
    const sha = await w.releases.resolve('main');
    const half = path.join(w.dir, 'keeper', 'releases', sha);
    fs.mkdirSync(path.join(half, 'node_modules', 'left'), { recursive: true }); // no marker: what a cut delete leaves
    assert.equal(w.releases.ready(sha), false);
    assert.equal(await w.releases.prepare(sha), half);
    assert.equal(w.releases.ready(sha), true, 'built in its place');
    assert.equal(fs.existsSync(path.join(half, 'node_modules', 'left')), false);
  } finally { w.done(); }
});

test('the slowest build fits in the time a node waits for it, so a node never gives up on a build still going', () => {
  assert.ok(SLOWEST_BUILD_MS + 5 * 60_000 <= RELEASE_PREPARE_MS, `${SLOWEST_BUILD_MS / 60_000} min, with 5 to spare, within ${RELEASE_PREPARE_MS / 60_000}`);
});

test('dependencies that cannot be copied (a cleanup deleting that release meanwhile) are taken from the next tree', async () => {
  const w = world();
  const blocked = path.join(w.dir, 'keeper', 'releases', 'f'.repeat(40));
  try {
    // A built release with the same lockfile, first in line, whose node_modules fails to copy halfway (a folder that
    // cannot be read: a file that cannot be read is still hard-linked). Its only entry is `a`, and the unreadable
    // folder is inside it, so whatever order readdir gives, `a` is made in the new release before the walk fails:
    // the half-made copy always exists, and the assertion below proves it is removed.
    fs.mkdirSync(path.join(blocked, 'node_modules', 'a', 'b'), { recursive: true });
    fs.writeFileSync(path.join(blocked, 'node_modules', 'a', 'ok.js'), '1\n');
    fs.writeFileSync(path.join(blocked, 'node_modules', 'a', 'b', 'hidden.js'), '2\n');
    fs.chmodSync(path.join(blocked, 'node_modules', 'a', 'b'), 0o000);
    const lock = (await import('node:crypto')).createHash('sha256').update(fs.readFileSync(path.join(w.repo, 'package-lock.json'))).digest('hex');
    fs.writeFileSync(path.join(blocked, '.fleet-release.json'), JSON.stringify({ release: 'f'.repeat(40), lock, builtAt: new Date().toISOString() }));
    const sha = await w.releases.resolve('main');
    const root = await w.releases.prepare(sha);
    assert.equal(fs.readFileSync(path.join(root, 'node_modules', 'dep', 'index.js'), 'utf8'), 'export default 1;\n', 'cloned from the checkout');
    assert.equal(fs.existsSync(path.join(root, 'node_modules', 'a')), false, 'nothing left of the failed copy');
    assert.ok(w.lines.some((l) => /could not copy the dependencies of ffffffffffff/.test(l)), w.lines.join('\n'));
  } finally { w.done(); }
});

test('a folder of many files is shared whole, and one that fails in the middle of it leaves nothing behind', { skip: process.platform === 'win32' }, async () => {
  const w = world();
  const many = path.join(w.dir, 'source', 'node_modules', 'many');
  try {
    fs.mkdirSync(many);
    const names = Array.from({ length: 100 }, (_, i) => `${i}.js`);
    for (const n of names) fs.writeFileSync(path.join(many, n), n);
    const commit = (n: string) => { fs.writeFileSync(path.join(w.repo, 'x.txt'), n); w.git('add', '-A'); w.git('commit', '-q', '-m', n); };
    const first = await w.releases.prepare(await w.releases.resolve('main'));
    commit('second');
    const second = await w.releases.prepare(await w.releases.resolve('main'));
    assert.deepEqual(fs.readdirSync(path.join(second, 'node_modules', 'many')).sort(), [...names].sort());
    for (const n of names) assert.equal(fs.readFileSync(path.join(second, 'node_modules', 'many', n), 'utf8'), n);
    // Neither release can be shared from now (a pipe among the files); the checkout still can be copied.
    for (const root of [first, second]) execFileSync('mkfifo', [path.join(root, 'node_modules', 'many', '50-pipe')]);
    commit('third');
    const third = await w.releases.prepare(await w.releases.resolve('main'));
    assert.equal(w.lines.filter((l) => /could not copy the dependencies of .*is not a file/.test(l)).length, 2, w.lines.join('\n'));
    assert.deepEqual(fs.readdirSync(path.join(third, 'node_modules', 'many')).sort(), [...names].sort(), 'from the checkout, with nothing left of the failed ones');
  } finally { w.done(); }
});

test('a release shares its dependencies with the release they come from, never with the checkout', async () => {
  const w = world();
  try {
    const first = await w.releases.prepare(await w.releases.resolve('main'));
    fs.writeFileSync(path.join(w.repo, 'x.txt'), 'x\n');
    w.git('add', '-A');
    w.git('commit', '-q', '-m', 'second');
    const second = await w.releases.prepare(await w.releases.resolve('main'));
    const ino = (root: string) => fs.statSync(path.join(root, 'node_modules', 'dep', 'index.js')).ino;
    assert.notEqual(ino(first), ino(path.join(w.dir, 'source')), 'copied from the checkout: editing it changes no release');
    assert.equal(fs.readFileSync(path.join(second, 'node_modules', 'dep', 'index.js'), 'utf8'), 'export default 1;\n');
    assert.equal(fs.readlinkSync(path.join(second, 'node_modules', 'link')), '../../repo-pkg', 'workspace links stay relative');
    // Without copy-on-write (ext4, tmpfs) the file is the first release's own: the same bytes, not a second copy.
    // On a copy-on-write filesystem (APFS, btrfs, XFS) the file is a clone with its own inode, so this check is
    // skipped there: only an ext4-style runner (WSL, GitHub's Linux runners) proves the files are shared.
    let cow = true;
    try { fs.copyFileSync(path.join(first, 'package-lock.json'), path.join(w.dir, 'cow-probe'), fs.constants.COPYFILE_FICLONE_FORCE); } catch { cow = false; }
    if (!cow) assert.equal(ino(second), ino(first), 'hard-linked to the release before');
  } finally { w.done(); }
});

test('shared dependency files are read-only: a write in place fails, and the release before keeps its bytes', async () => {
  const w = world();
  try {
    const first = await w.releases.prepare(await w.releases.resolve('main'));
    fs.writeFileSync(path.join(w.repo, 'x.txt'), 'x\n');
    w.git('add', '-A');
    w.git('commit', '-q', '-m', 'second');
    const second = await w.releases.prepare(await w.releases.resolve('main'));
    const file = (root: string) => path.join(root, 'node_modules', 'dep', 'index.js');
    assert.equal(fs.statSync(file(second)).mode & 0o222, 0, 'no write permission for anyone');
    assert.throws(() => fs.writeFileSync(file(second), 'export default 2;\n'), { code: 'EACCES' }, 'a write in place into the new release fails');
    // A hard link (ext4) is the first release's file itself; a clone (APFS, btrfs) is the second's own.
    if (fs.statSync(file(second)).ino === fs.statSync(file(first)).ino) {
      assert.throws(() => fs.appendFileSync(file(first), '// changed\n'), { code: 'EACCES' }, 'and into the release it shares with');
    }
    assert.equal(fs.readFileSync(file(first), 'utf8'), 'export default 1;\n', 'the rollback target is unchanged');
    assert.equal(fs.statSync(path.join(w.dir, 'source', 'node_modules', 'dep', 'index.js')).mode & 0o200, 0o200, 'the checkout is never touched');
    // Cleanup still deletes both: unlinking needs the folder's write permission, not the file's.
    age(first, 2); age(second, 2);
    for (const r of ['1', '2', '3'].map((c) => c.repeat(40))) {
      fs.mkdirSync(path.join(path.dirname(first), r));
      fs.writeFileSync(path.join(path.dirname(first), r, '.fleet-release.json'), '{}');
    }
    await w.releases.gc(new Set());
    assert.equal(fs.existsSync(first), false, 'the first release is deleted');
    assert.equal(fs.existsSync(second), false, 'the second release is deleted');
  } finally { w.done(); }
});

test('a package\'s read-only folder (0o555) is shared with its mode, and cleanup still deletes it', async () => {
  const w = world();
  const ro = path.join(w.dir, 'source', 'node_modules', 'ro');
  try {
    fs.mkdirSync(ro);
    fs.writeFileSync(path.join(ro, 'inside.js'), 'export default 3;\n');
    fs.chmodSync(ro, 0o555);
    const first = await w.releases.prepare(await w.releases.resolve('main'));
    fs.writeFileSync(path.join(w.repo, 'x.txt'), 'x\n');
    w.git('add', '-A');
    w.git('commit', '-q', '-m', 'second');
    const second = await w.releases.prepare(await w.releases.resolve('main'));
    assert.ok(!w.lines.some((l) => l.includes('could not copy')), w.lines.join('\n'));
    assert.equal(fs.readFileSync(path.join(second, 'node_modules', 'ro', 'inside.js'), 'utf8'), 'export default 3;\n', 'shared from the first release');
    assert.equal(fs.statSync(path.join(second, 'node_modules', 'ro')).mode & 0o777, 0o555, 'the folder keeps its mode');
    age(first, 2); age(second, 2);
    for (const r of ['1', '2', '3'].map((c) => c.repeat(40))) {
      fs.mkdirSync(path.join(path.dirname(first), r));
      fs.writeFileSync(path.join(path.dirname(first), r, '.fleet-release.json'), '{}');
    }
    await w.releases.gc(new Set());
    assert.equal(fs.existsSync(first), false, 'deleted, read-only folder and all');
    assert.equal(fs.existsSync(second), false, 'deleted, read-only folder and all');
    assert.equal(fs.readdirSync(path.dirname(first)).filter((n) => n.startsWith('.tmp-')).length, 0, 'nothing left aside');
  } finally { w.done(); }
});

test('the slowest answer to a release request fits in the time the hub waits for it', () => {
  assert.ok(SLOWEST_ANSWER_MS + 20_000 <= RELEASE_ANSWER_MS, `${SLOWEST_ANSWER_MS / 1000} s, with 20 to spare, within ${RELEASE_ANSWER_MS / 1000}`);
});

test('a workspace link that is absolute or leaves the release is found (Windows junctions are absolute)', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-keeper-links-')));
  try {
    const at = path.join(root, 'node_modules', '@fleet');
    fs.mkdirSync(at, { recursive: true });
    fs.mkdirSync(path.join(root, 'packages', 'web'), { recursive: true });
    fs.symlinkSync('../../packages/web', path.join(at, 'web'));
    assert.deepEqual(linksLeavingRelease(root), [], 'relative, inside: what npm makes on macOS and Linux');
    fs.symlinkSync(path.join(root, 'packages', 'web'), path.join(at, 'abs'));
    fs.symlinkSync('../../../elsewhere/protocol', path.join(at, 'out'));
    fs.mkdirSync(path.join(at, 'copied'));
    assert.deepEqual(linksLeavingRelease(root).sort(), [`@fleet/abs -> ${path.join(root, 'packages', 'web')}`, '@fleet/out -> ../../../elsewhere/protocol'],
      'absolute (even into the release: it breaks once renamed), or relative but outside; a copied folder is fine');
    assert.deepEqual(linksLeavingRelease(path.join(root, 'none')), [], 'no node_modules');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('dependencies whose workspace links leave their tree are not cloned: the next tree is', async () => {
  const w = world();
  const bad = path.join(w.dir, 'keeper', 'releases', 'e'.repeat(40));
  try {
    // A built release with the same lockfile, first in line, whose @fleet link is absolute (a Windows junction).
    fs.mkdirSync(path.join(bad, 'node_modules', '@fleet'), { recursive: true });
    fs.symlinkSync(path.join(w.dir, 'source', 'node_modules', 'dep'), path.join(bad, 'node_modules', '@fleet', 'web'));
    const lock = (await import('node:crypto')).createHash('sha256').update(fs.readFileSync(path.join(w.repo, 'package-lock.json'))).digest('hex');
    fs.writeFileSync(path.join(bad, '.fleet-release.json'), JSON.stringify({ release: 'e'.repeat(40), lock, builtAt: new Date().toISOString() }));
    const root = await w.releases.prepare(await w.releases.resolve('main'));
    assert.equal(fs.readFileSync(path.join(root, 'node_modules', 'dep', 'index.js'), 'utf8'), 'export default 1;\n', 'cloned from the checkout');
    assert.equal(fs.existsSync(path.join(root, 'node_modules', '@fleet')), false, 'nothing left of the refused copy');
    assert.ok(w.lines.some((l) => /could not copy the dependencies of eeeeeeeeeeee .*workspace links leave the release/.test(l)), w.lines.join('\n'));
  } finally { w.done(); }
});


test('deleting a tree whose parts are already going (a read-only folder, another delete under way) still deletes it all', { skip: process.platform === 'win32' }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-keeper-rm-'));
  try {
    const tree = path.join(root, 'tree');
    for (let i = 0; i < 20; i++) {
      const d = path.join(tree, 'packages', `p${i}`, 'lib');
      fs.mkdirSync(d, { recursive: true });
      for (let j = 0; j < 20; j++) fs.writeFileSync(path.join(d, `f${j}.js`), 'x\n');
      if (i % 3 === 0) fs.chmodSync(d, 0o555);
    }
    await Promise.all([removeTree(tree), removeTree(tree), removeTree(tree)]);
    assert.equal(fs.existsSync(tree), false);
  } finally {
    await removeTree(root);
  }
});

test('a delete whose first pass stopped at a read-only folder survives that pass\'s leftover deletes removing folders under it', async (t) => {
  // Node's rm answers EACCES while its sibling deletes still run (internal/fs/rimraf _rmchildren): here the first rm
  // fails at once, and a folder vanishes just as the second pass is about to read it, as a leftover delete would do.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-keeper-rm-'));
  const tree = path.join(root, 'tree');
  const vanishing = path.join(tree, 'packages');
  fs.mkdirSync(path.join(vanishing, 'p', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(vanishing, 'p', 'lib', 'f.js'), 'x\n');
  const realRm = fs.promises.rm.bind(fs.promises);
  const realReaddir = fs.promises.readdir.bind(fs.promises);
  let rms = 0;
  t.mock.method(fs.promises, 'rm', async (p: fs.PathLike, o?: fs.RmOptions) => {
    if (rms++ === 0) throw Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
    return realRm(p, o);
  });
  t.mock.method(fs.promises, 'readdir', async (p: fs.PathLike, o?: never) => {
    if (String(p) === vanishing) fs.rmSync(vanishing, { recursive: true, force: true });
    return realReaddir(p, o);
  });
  try {
    await removeTree(tree);
    assert.equal(fs.existsSync(tree), false);
    assert.equal(rms, 2, 'one failed pass, one that finished');
  } finally {
    t.mock.restoreAll();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

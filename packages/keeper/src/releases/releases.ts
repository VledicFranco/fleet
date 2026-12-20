// Releases (ADR-006): an immutable copy of one commit of the keeper's repository, ready to run, in <dir>/<sha>/. It
// holds the commit's files (git archive), its dependencies and its built web UI. The dependencies come from a built
// release with the same package-lock.json, their files shared and made read-only (ADR-011: a copy-on-write clone, else
// a hard link), else from the source checkout as a copy (copy-on-write where the filesystem has it), else `npm ci`. A
// release is built once, under a temporary name, and renamed into place only when complete, so a half-built one is
// never run. Its tools run without credentials and end when the keeper stops (procs.ts). A ref is checked (validRef)
// before git sees it. Whether a commit is on a remote branch is asked of the remote itself, at the URL it had when the
// keeper first looked (pinRemotes), from outside the repository: its config is anyone's to change.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { RELEASE_ID, RELEASE_SUBJECTS, type ReleaseChanges } from '@fleet/protocol';
import { label, releasesToDelete, validRef } from '../rules.ts';
import { capture, git, run, stopAll } from './procs.ts';

const MARKER = '.fleet-release.json';
const FETCH_MS = 60_000;
const NPM_CI_MS = 20 * 60_000;
const BUILD_MS = 5 * 60_000;
/** `git archive`, then `tar -x`: each. */
const EXTRACT_MS = 5 * 60_000;
/** git's local steps (rev-parse, cat-file, remote): its default timeout. */
const GIT_MS = 30_000;
/** What a release changes is read beside its canary: it is worth no longer a wait than this (git takes milliseconds). */
const CHANGES_MS = 5_000;
/**
 * The slowest a build can be (a node waits RELEASE_PREPARE_MS): is the commit here, a fetch, is it here now, the
 * extract, `npm ci`, the web build. Cloning dependencies in place of `npm ci` has no timeout: it copies files.
 */
export const SLOWEST_BUILD_MS = 2 * GIT_MS + FETCH_MS + 2 * EXTRACT_MS + NPM_CI_MS + BUILD_MS;
/**
 * The slowest answer to a release request (the hub waits RELEASE_ANSWER_MS): resolving a remote branch reads its tip
 * from the remote (ls-remote) and fetches that remote if the commit is not here; the supervisor's tip check does both
 * again (the fetch only if the branch moved meanwhile). Each is a network call of up to FETCH_MS, and a tool that
 * times out gets 2 s more to end (procs.ts); git's local steps take milliseconds.
 */
export const SLOWEST_ANSWER_MS = 4 * (FETCH_MS + 2_000);

export interface ReleasesConfig {
  /** The git repository releases are built from. */
  repo: string;
  /** Where releases live: <dir>/<sha>/. */
  dir: string;
  /** The checkout the keeper itself runs from: what runs before the first release, and a source of node_modules. */
  source: string;
  log(line: string): void;
}

interface Marker { release: string; lock: string; builtAt: string }

export class Releases {
  private readonly building = new Map<string, Promise<string>>();
  private pins: Promise<Map<string, string>> | null = null;

  constructor(private readonly cfg: ReleasesConfig) {
    fs.mkdirSync(cfg.dir, { recursive: true });
  }

  /** Where `release` runs from: its directory, or the source checkout for null. */
  root(release: string | null): string { return release ? path.join(this.cfg.dir, release) : this.cfg.source; }

  /** Built and complete on this computer. */
  ready(release: string): boolean { return RELEASE_ID.test(release) && fs.existsSync(path.join(this.cfg.dir, release, MARKER)); }

  /**
   * Records each remote's URL (the keeper calls it at start; otherwise the first `tip` does). A remote branch's tip is
   * read from that URL from then on, so a later change to the repository's config (a remote's URL, insteadOf, an ssh
   * command, a hook) cannot answer for the remote.
   */
  pinRemotes(): Promise<Map<string, string>> {
    this.pins ??= (async () => {
      const pins = new Map<string, string>();
      for (const remote of await this.remotes()) {
        const u = (await git(this.cfg.repo, ['remote', 'get-url', remote])).out.trim();
        if (u) pins.set(remote, u.startsWith('.') ? path.resolve(this.cfg.repo, u) : u);
      }
      return pins;
    })();
    return this.pins;
  }

  /** The remote's URL is no longer the one pinned when the keeper started (a remote it did not have counts as moved). */
  private async urlMoved(remote: string): Promise<boolean> {
    const pinned = (await this.pinRemotes()).get(remote);
    const now = (await git(this.cfg.repo, ['remote', 'get-url', remote])).out.trim();
    return !pinned || (now.startsWith('.') ? path.resolve(this.cfg.repo, now) : now) !== pinned;
  }

  /** The commit `ref` names. Unless it is a full sha already here, the repository's remote is fetched first (best effort). */
  async resolve(ref: string): Promise<string> {
    if (!validRef(ref)) throw new Error(`not a branch, tag or commit: ${JSON.stringify(ref)}`);
    // A remote branch (the release button's origin/main) is what the remote says now, for the owner too: the local
    // ref is anyone's to move.
    const remote = await this.remoteOf(ref);
    if (remote !== null) {
      const tip = await this.tip(ref);
      if (!tip && (await this.urlMoved(remote))) throw new Error(`${remote}'s URL changed since the keeper started: restart the keeper to read ${ref} there, or release a commit by its sha`);
      if (!tip) throw new Error(`could not read ${ref} from its remote (offline?); release a commit by its sha instead`);
      return tip;
    }
    if (!(RELEASE_ID.test(ref) && (await this.has(ref)))) await this.fetch();
    const r = await git(this.cfg.repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    if (r.code !== 0) throw new Error(`no commit named ${ref} in ${this.cfg.repo}`);
    return r.out.trim();
  }

  /**
   * The commit at the tip of `branch`, present here; null if it cannot be known. A remote branch (`origin/main`) is
   * read from the remote itself, never from the local ref, which anything in the repository can move; unreachable, the
   * answer is null, and so it is if the remote's URL is no longer the pinned one. A local branch (a repository with no
   * remote) is only as trustworthy as the ref.
   */
  async tip(branch: string): Promise<string | null> {
    if (!validRef(branch)) return null;
    const remotes = await this.remotes();
    const slash = branch.indexOf('/');
    const remote = slash > 0 ? branch.slice(0, slash) : '';
    if (!remotes.includes(remote)) {
      // A local branch moves with any commit made here (a session's): only a repository with no remote may use one.
      if (remotes.length) { this.cfg.log(`${branch} is a local branch of a repository with a remote: name the remote's (${remotes[0]}/${branch})`); return null; }
      const r = await git(this.cfg.repo, ['rev-parse', '--verify', '--quiet', `${branch}^{commit}`]);
      return r.code === 0 ? r.out.trim() : null;
    }
    const url = (await this.pinRemotes()).get(remote);
    if (!url || (await this.urlMoved(remote))) {
      this.cfg.log(`${remote}'s URL is not the one it had when the keeper started (${url ? redact(url) : 'none'}): its branches are not read`);
      return null;
    }
    // ls-remote matches the end of a ref name (refs/heads/x/refs/heads/main matches refs/heads/main): keep the exact one.
    // It runs outside the repository (no repository config), against the pinned URL, after `--`: a URL is never an option.
    const want = `refs/heads/${branch.slice(slash + 1)}`;
    const r = await capture('git', ['ls-remote', '--exit-code', '--', url, want], { cwd: this.cfg.dir, timeoutMs: FETCH_MS, git: true, outside: true });
    const line = r.code === 0 ? r.out.split('\n').map((l) => l.split('\t')).find(([, name]) => name?.trim() === want) : undefined;
    const sha = line?.[0]?.trim() ?? '';
    if (!RELEASE_ID.test(sha)) { this.cfg.log(`could not read ${branch} from ${remote}: ${r.err.trim().split('\n')[0] ?? `exit ${r.code}`}`); return null; }
    // The branch's own remote, which need not be the default one (upstream/main): the commit is checked by its sha.
    if (!(await this.has(sha))) await this.fetch(remote);
    return (await this.has(sha)) ? sha : null;
  }

  private async remotes(): Promise<string[]> {
    return (await git(this.cfg.repo, ['remote'])).out.split('\n').map((r) => r.trim()).filter(Boolean);
  }

  /** The remote a ref names a branch of (`origin/main` → origin), or null for anything else (`origin/main~1` too). */
  private async remoteOf(ref: string): Promise<string | null> {
    const slash = ref.indexOf('/');
    if (slash <= 0 || /[~^]/.test(ref)) return null;
    const remote = ref.slice(0, slash);
    return (await this.remotes()).includes(remote) ? remote : null;
  }

  /**
   * What `to` changes against `from`, the release it replaces, or null when that cannot be told (nothing but the checkout
   * ran before, or git does not know one of them). Never rejects: a release is not held up by its own changelog.
   */
  async changes(from: string | null, to: string): Promise<ReleaseChanges | null> {
    if (!from || !RELEASE_ID.test(from) || !RELEASE_ID.test(to)) return null;
    const count = (range: string) => git(this.cfg.repo, ['rev-list', '--count', '--no-merges', range], CHANGES_MS);
    const [log, total, dropped] = await Promise.all([
      git(this.cfg.repo, ['log', '--no-show-signature', '--no-merges', `--max-count=${RELEASE_SUBJECTS}`, '--format=%s', `${from}..${to}`], CHANGES_MS),
      count(`${from}..${to}`),
      count(`${to}..${from}`),
    ]);
    if ([log, total, dropped].some((r) => r.code !== 0)) {
      this.cfg.log(`could not tell what ${label(to)} changes against ${label(from)}: ${(log.err || total.err || dropped.err).trim().split('\n')[0] ?? ''}`);
      return null;
    }
    return { subjects: log.out.split('\n').filter((l) => l.trim()), total: Number(total.out), dropped: Number(dropped.out) };
  }

  /** Ends any build still running (the keeper is stopping). */
  stop(): void { stopAll(); }

  /**
   * Builds `release` (once: concurrent callers share the build) and returns its directory. It is then the newest here,
   * so cleanup (which keeps the newest three) leaves it alone through the canary that follows, built long ago or not.
   */
  prepare(release: string): Promise<string> {
    if (!RELEASE_ID.test(release)) return Promise.reject(new Error(`not a release id: ${release}`));
    if (this.ready(release)) return Promise.resolve(this.touch(release));
    let p = this.building.get(release);
    if (!p) {
      p = this.build(release).then(() => this.touch(release)).finally(() => this.building.delete(release));
      this.building.set(release, p);
    }
    return p;
  }

  private touch(release: string): string {
    const dir = this.root(release);
    try { const now = new Date(); fs.utimesSync(dir, now, now); } catch { /* gone meanwhile: the caller finds out */ }
    return dir;
  }

  /** Deletes releases nobody uses past the newest three, and builds abandoned over an hour ago (off the event loop). */
  async gc(inUse: Set<string>): Promise<void> {
    const dirs: Array<{ name: string; mtimeMs: number }> = [];
    for (const name of fs.readdirSync(this.cfg.dir)) {
      const full = path.join(this.cfg.dir, name);
      try {
        const st = fs.statSync(full);
        if (name.startsWith('.tmp-') && Date.now() - st.mtimeMs > 3600_000) await removeTree(full);
        else if (RELEASE_ID.test(name) && this.ready(name)) dirs.push({ name, mtimeMs: st.mtimeMs });
      } catch { /* gone meanwhile */ }
    }
    for (const name of releasesToDelete(dirs, inUse)) {
      this.cfg.log(`deleting release ${label(name)} (unused)`);
      // Moved aside first: a delete cut short leaves a .tmp- folder (cleaned up later), never half a release.
      const gone = path.join(this.cfg.dir, `.tmp-gone-${name.slice(0, 12)}-${process.pid}-${Date.now()}`);
      try { fs.renameSync(path.join(this.cfg.dir, name), gone); } catch { continue; }
      await removeTree(gone);
    }
  }

  private async has(sha: string): Promise<boolean> {
    return (await git(this.cfg.repo, ['cat-file', '-e', `${sha}^{commit}`])).code === 0;
  }

  /** Fetches `remote`, or the repository's default one. Offline, or no remote: the refs already here are used. */
  private async fetch(remote?: string): Promise<void> {
    const r = await git(this.cfg.repo, ['fetch', '--quiet', ...(remote ? ['--', remote] : [])], FETCH_MS);
    if (r.code !== 0) this.cfg.log(`git fetch failed (using what ${this.cfg.repo} has): ${r.err.trim().split('\n')[0] ?? ''}`);
  }

  private async build(release: string): Promise<string> {
    if (!(await this.has(release))) await this.fetch();
    if (!(await this.has(release))) throw new Error(`commit ${label(release)} is not in ${this.cfg.repo} (push it, or fetch it there)`);
    const t0 = Date.now();
    const tmp = path.join(this.cfg.dir, `.tmp-${release.slice(0, 12)}-${process.pid}-${t0}`);
    fs.mkdirSync(tmp, { recursive: true });
    try {
      await extract(this.cfg.repo, release, tmp, `${tmp}.tar`);
      const lock = lockHash(tmp);
      const from = await this.cloneDeps(lock, path.join(tmp, 'node_modules'));
      if (!from) {
        await run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['ci', '--no-audit', '--no-fund'], tmp, NPM_CI_MS);
        // npm links the workspace packages relatively where it can; where it cannot (Windows makes junctions, always
        // absolute), the release would run another tree's packages, or break once renamed into place.
        const outside = linksLeavingRelease(tmp);
        if (outside.length) throw new Error(`npm ci linked workspace packages outside the release (${outside.join(', ')}); fleet-keeper needs relative links, which npm does not make on Windows`);
      }
      const webBuild = path.join(tmp, 'packages', 'web', 'build.mjs');
      if (fs.existsSync(webBuild)) await run(process.execPath, [webBuild], tmp, BUILD_MS);
      const marker: Marker = { release, lock, builtAt: new Date().toISOString() };
      fs.writeFileSync(path.join(tmp, MARKER), JSON.stringify(marker, null, 1));
      const done = this.root(release);
      // A folder there without its marker is half of one (a cleanup cut short): it goes, and this build takes its place.
      if (fs.existsSync(done) && !this.ready(release)) await removeTree(done);
      try {
        fs.renameSync(tmp, done);
      } catch (e) {
        // Another keeper on this computer built the same release meanwhile: use theirs.
        if (!this.ready(release)) throw e;
        await removeTree(tmp);
      }
      this.cfg.log(`release ${label(release)} built in ${((Date.now() - t0) / 1000).toFixed(1)}s (dependencies ${from ? 'cloned' : 'installed'})`);
      return done;
    } catch (e) {
      await removeTree(tmp);
      throw e;
    } finally {
      fs.rmSync(`${tmp}.tar`, { force: true });
    }
  }

  /**
   * Fills `to` with the node_modules of a tree whose lockfile is `lock`: shared with a built release (read-only,
   * ADR-011), else copied from the source checkout.
   * One that cannot be copied (a cleanup deleting it meanwhile, by this keeper or another) is passed over. Returns the
   * tree cloned from, or null: none, and `npm ci` installs them.
   */
  private async cloneDeps(lock: string, to: string): Promise<string | null> {
    const trees: string[] = [];
    for (const name of fs.readdirSync(this.cfg.dir)) {
      if (!this.ready(name)) continue;
      try {
        const m = JSON.parse(fs.readFileSync(path.join(this.cfg.dir, name, MARKER), 'utf8')) as Marker;
        if (m.lock === lock) trees.push(path.join(this.cfg.dir, name));
      } catch { /* unreadable marker: not a source */ }
    }
    if (lockHash(this.cfg.source) === lock) trees.push(this.cfg.source);
    for (const tree of trees) {
      if (!fs.existsSync(path.join(tree, 'node_modules'))) continue;
      try {
        // From the checkout, a copy: a session editing the checkout's files must never change a release's.
        await (tree === this.cfg.source ? copyTree : shareTree)(path.join(tree, 'node_modules'), to);
        const outside = linksLeavingRelease(path.dirname(to));
        if (outside.length) throw new Error(`its workspace links leave the release: ${outside.join(', ')}`);
        return tree;
      } catch (e) {
        this.cfg.log(`could not copy the dependencies of ${tree === this.cfg.source ? 'the checkout' : label(path.basename(tree))} (${e instanceof Error ? e.message : e}); trying the next`);
        await removeTree(to);
      }
    }
    return null;
  }
}

/**
 * The workspace links in `root`/node_modules/@fleet that are absolute or resolve outside `root`: a release must run
 * its own packages, from wherever it is renamed to. Pure but for reading the links.
 */
export function linksLeavingRelease(root: string): string[] {
  const dir = path.join(root, 'node_modules', '@fleet');
  let names: string[];
  try { names = fs.readdirSync(dir); } catch { return []; }
  const out: string[] = [];
  for (const name of names) {
    const link = path.join(dir, name);
    let target: string;
    try { target = fs.readlinkSync(link); } catch { continue; } // not a link: a copied package, inside the release
    const resolved = path.resolve(dir, target);
    if (path.isAbsolute(target) || path.relative(root, resolved).startsWith('..')) out.push(`@fleet/${name} -> ${target}`);
  }
  return out;
}

function lockHash(dir: string): string {
  try { return crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, 'package-lock.json'))).digest('hex'); } catch { return 'none'; }
}

/** How many files of a folder are shared at once. */
const SHARE_BATCH = 32;

/** Copies a tree, symlinks as they are (workspace links stay relative), cloning file data where the filesystem can. */
function copyTree(from: string, to: string): Promise<void> {
  return fs.promises.cp(from, to, { recursive: true, verbatimSymlinks: true, mode: fs.constants.COPYFILE_FICLONE });
}

/**
 * Shares a built release's tree with a new one: folders made anew, symlinks as they are (workspace links stay
 * relative), each file cloned where the filesystem can (copy-on-write) and hard-linked where it cannot, a plain copy
 * only if neither works. A full copy is about 1 GB here (onnxruntime alone is 700 MB): on a filesystem without clones
 * (ext4), every release wrote that much, and the disk's flush stalled the running hub's and node's writes for seconds
 * (seen: a hub blocked 32 s on an event insert, failing its canary; packages/e2e/tests/release.spec.ts).
 * Each shared file is made read-only (ADR-011): a hard link is the other release's file itself, so a write in place
 * would change both, the rollback target included; read-only, it fails with EACCES instead. Nothing Fleet runs writes
 * into a release's node_modules once it is built (the embedder's model goes to <hub data>/models).
 */
async function shareTree(from: string, to: string, can = { clone: true }): Promise<void> {
  // stat, not lstat: a node_modules that is itself a link gets its folder's mode, never the link's 0o777.
  const mode = (await fs.promises.stat(from)).mode & 0o7777;
  // Open to us while it is filled (a package may ship a read-only folder, 0o555), then given the source's mode.
  await fs.promises.mkdir(to, { mode: 0o700 });
  const entries = await fs.promises.readdir(from, { withFileTypes: true });
  const folders = entries.filter((e) => e.isDirectory());
  const rest = entries.filter((e) => !e.isDirectory());
  // A folder's files a batch at a time, its folders one by one. A batch is waited for whole before a failure in it
  // stops the walk, so nothing is still being written when the caller removes `to`.
  for (let i = 0; i < rest.length; i += SHARE_BATCH) {
    const done = await Promise.allSettled(rest.slice(i, i + SHARE_BATCH).map(async (e) => {
      const a = path.join(from, e.name);
      const b = path.join(to, e.name);
      if (e.isSymbolicLink()) await fs.promises.symlink(await fs.promises.readlink(a), b);
      else if (e.isFile()) await shareFile(a, b, can);
      else throw new Error(`${a} is not a file, a folder or a link`);
    }));
    const failed = done.find((d) => d.status === 'rejected');
    if (failed) throw failed.reason;
  }
  for (const e of folders) await shareTree(path.join(from, e.name), path.join(to, e.name), can);
  await fs.promises.chmod(to, mode);
}

/** `can.clone`: whether this filesystem clones files, as the files shared so far showed: asked again for each, it doubled the time. */
async function shareFile(from: string, to: string, can: { clone: boolean }): Promise<void> {
  let cloned = false;
  if (can.clone) {
    try { await fs.promises.copyFile(from, to, fs.constants.COPYFILE_FICLONE_FORCE); cloned = true; } catch { can.clone = false; }
  }
  if (!cloned) {
    try { await fs.promises.link(from, to); } catch { await fs.promises.copyFile(from, to); }
  }
  try { await readOnly(to); } catch {
    // A hard link to a file the keeper does not own (one built with sudo) cannot be made read-only: that file alone is
    // copied, so it is the keeper's own, rather than the whole tree falling back to a 1 GB copy.
    await fs.promises.unlink(to);
    await fs.promises.copyFile(from, to);
    await readOnly(to);
  }
}

async function readOnly(file: string): Promise<void> {
  const { mode } = await fs.promises.stat(file);
  if (mode & 0o222) await fs.promises.chmod(file, mode & 0o7555);
}

/**
 * Deletes a tree (a release, a half-built one, a failed copy). Unlinking needs write permission on the folder, not on
 * the file, so read-only shared files go as they are; a folder a package ships read-only (0o555) is opened first.
 */
export async function removeTree(dir: string): Promise<void> {
  // Node's rm stops at the first EACCES (a read-only folder) and answers while its sibling deletes still run, so the
  // folders are opened and the delete runs again; openFolders skips what those leftover deletes remove meanwhile.
  for (let pass = 1; ; pass++) {
    try { await fs.promises.rm(dir, { recursive: true, force: true }); return; } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (pass >= 5 || (code !== 'EACCES' && code !== 'EPERM')) throw e;
      await openFolders(dir);
    }
  }
}

/** Gives the owner write permission on every folder under `dir`, so its entries can be unlinked; a folder gone meanwhile is skipped. */
async function openFolders(dir: string): Promise<void> {
  try {
    const st = await fs.promises.lstat(dir);
    if (!st.isDirectory()) return;
    if ((st.mode & 0o700) !== 0o700) await fs.promises.chmod(dir, (st.mode & 0o7777) | 0o700);
    for (const e of await fs.promises.readdir(dir, { withFileTypes: true })) {
      if (e.isDirectory()) await openFolders(path.join(dir, e.name));
    }
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
}

/** The commit's files into `dest`: `git archive` to a file, then `tar -x`. */
async function extract(repo: string, sha: string, dest: string, tarball: string): Promise<void> {
  const a = await git(repo, ['archive', '--format=tar', '-o', tarball, sha], EXTRACT_MS);
  if (a.code !== 0) throw new Error(`git archive failed (${a.code}): ${a.err.trim()}`);
  const t = await capture('tar', ['-x', '-f', tarball, '-C', dest], { timeoutMs: EXTRACT_MS });
  if (t.code !== 0) throw new Error(`tar failed (${t.code}): ${t.err.trim()}`);
}

/** A URL fit for the log: a password or token in it is not written there. */
function redact(url: string): string { return url.replace(/\/\/[^/@]*@/, '//***@'); }


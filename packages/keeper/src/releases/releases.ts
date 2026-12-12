// Releases (ADR-006): an immutable copy of one commit of the keeper's repository, ready to run, in <dir>/<sha>/. It holds
// the commit's files (git archive), its dependencies and its built web UI. The dependencies are cloned from a release
// or the source checkout with the same package-lock.json (a copy-on-write clone where the filesystem has one), else
// installed with `npm ci`. A release is built once, under a temporary name, and renamed into place only when complete,
// so a half-built one is never run. Git runs with prompts off; a ref is checked (validRef) before git sees it.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { RELEASE_ID } from '@fleet/protocol';
import { label, releasesToDelete, validRef } from '../rules.ts';

const MARKER = '.fleet-release.json';
const FETCH_MS = 60_000;
const NPM_CI_MS = 20 * 60_000;
const BUILD_MS = 5 * 60_000;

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

  constructor(private readonly cfg: ReleasesConfig) {
    fs.mkdirSync(cfg.dir, { recursive: true });
  }

  /** Where `release` runs from: its directory, or the source checkout for null. */
  root(release: string | null): string { return release ? path.join(this.cfg.dir, release) : this.cfg.source; }

  /** Built and complete on this computer. */
  ready(release: string): boolean { return RELEASE_ID.test(release) && fs.existsSync(path.join(this.cfg.dir, release, MARKER)); }

  /** The commit `ref` names. Unless it is a full sha already here, the repository's remote is fetched first (best effort). */
  async resolve(ref: string): Promise<string> {
    if (!validRef(ref)) throw new Error(`not a branch, tag or commit: ${JSON.stringify(ref)}`);
    if (!(RELEASE_ID.test(ref) && (await this.has(ref)))) await this.fetch();
    const r = await git(this.cfg.repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    if (r.code !== 0) throw new Error(`no commit named ${ref} in ${this.cfg.repo}`);
    return r.out.trim();
  }

  /** `release` is `branch` or one of its ancestors. */
  async contains(branch: string, release: string): Promise<boolean> {
    if (!validRef(branch) || !RELEASE_ID.test(release)) return false;
    return (await git(this.cfg.repo, ['merge-base', '--is-ancestor', release, branch])).code === 0;
  }

  /** Builds `release` (once: concurrent callers share the build) and returns its directory. */
  prepare(release: string): Promise<string> {
    if (!RELEASE_ID.test(release)) return Promise.reject(new Error(`not a release id: ${release}`));
    if (this.ready(release)) return Promise.resolve(this.root(release));
    let p = this.building.get(release);
    if (!p) {
      p = this.build(release).finally(() => this.building.delete(release));
      this.building.set(release, p);
    }
    return p;
  }

  /** Deletes releases nobody uses past the newest three, and builds abandoned over an hour ago. */
  gc(inUse: Set<string>): void {
    const dirs: Array<{ name: string; mtimeMs: number }> = [];
    for (const name of fs.readdirSync(this.cfg.dir)) {
      const full = path.join(this.cfg.dir, name);
      try {
        const st = fs.statSync(full);
        if (name.startsWith('.tmp-') && Date.now() - st.mtimeMs > 3600_000) fs.rmSync(full, { recursive: true, force: true });
        else if (RELEASE_ID.test(name) && this.ready(name)) dirs.push({ name, mtimeMs: st.mtimeMs });
      } catch { /* gone meanwhile */ }
    }
    for (const name of releasesToDelete(dirs, inUse)) {
      this.cfg.log(`deleting release ${label(name)} (unused)`);
      fs.rmSync(path.join(this.cfg.dir, name), { recursive: true, force: true });
    }
  }

  private async has(sha: string): Promise<boolean> {
    return (await git(this.cfg.repo, ['cat-file', '-e', `${sha}^{commit}`])).code === 0;
  }

  /** Fetches the repository's default remote. Offline, or no remote: the refs already here are used. */
  private async fetch(): Promise<void> {
    const r = await git(this.cfg.repo, ['fetch', '--quiet'], FETCH_MS);
    if (r.code !== 0) this.cfg.log(`git fetch failed (using what ${this.cfg.repo} has): ${r.err.trim().split('\n')[0] ?? ''}`);
  }

  private async build(release: string): Promise<string> {
    if (!(await this.has(release))) await this.fetch();
    if (!(await this.has(release))) throw new Error(`commit ${label(release)} is not in ${this.cfg.repo} (push it, or fetch it there)`);
    const t0 = Date.now();
    const tmp = path.join(this.cfg.dir, `.tmp-${release.slice(0, 12)}-${process.pid}-${t0}`);
    fs.mkdirSync(tmp, { recursive: true });
    try {
      await extract(this.cfg.repo, release, tmp);
      const lock = lockHash(tmp);
      const from = this.depsFrom(lock);
      if (from) cloneTree(path.join(from, 'node_modules'), path.join(tmp, 'node_modules'));
      else await run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['ci', '--no-audit', '--no-fund'], tmp, NPM_CI_MS);
      const webBuild = path.join(tmp, 'packages', 'web', 'build.mjs');
      if (fs.existsSync(webBuild)) await run(process.execPath, [webBuild], tmp, BUILD_MS);
      const marker: Marker = { release, lock, builtAt: new Date().toISOString() };
      fs.writeFileSync(path.join(tmp, MARKER), JSON.stringify(marker, null, 1));
      const done = this.root(release);
      try {
        fs.renameSync(tmp, done);
      } catch (e) {
        // Another keeper on this computer built the same release meanwhile: use theirs.
        if (!this.ready(release)) throw e;
        fs.rmSync(tmp, { recursive: true, force: true });
      }
      this.cfg.log(`release ${label(release)} built in ${((Date.now() - t0) / 1000).toFixed(1)}s (dependencies ${from ? 'cloned' : 'installed'})`);
      return done;
    } catch (e) {
      fs.rmSync(tmp, { recursive: true, force: true });
      throw e;
    }
  }

  /** A tree whose node_modules matches `lock`: a built release first, else the source checkout. */
  private depsFrom(lock: string): string | null {
    for (const name of fs.readdirSync(this.cfg.dir)) {
      if (!this.ready(name)) continue;
      try {
        const m = JSON.parse(fs.readFileSync(path.join(this.cfg.dir, name, MARKER), 'utf8')) as Marker;
        if (m.lock === lock && fs.existsSync(path.join(this.cfg.dir, name, 'node_modules'))) return path.join(this.cfg.dir, name);
      } catch { /* unreadable marker: not a source */ }
    }
    if (fs.existsSync(path.join(this.cfg.source, 'node_modules')) && lockHash(this.cfg.source) === lock) return this.cfg.source;
    return null;
  }
}

function lockHash(dir: string): string {
  try { return crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, 'package-lock.json'))).digest('hex'); } catch { return 'none'; }
}

/** Copies a tree, symlinks as they are (workspace links stay relative), cloning file data where the filesystem can. */
function cloneTree(from: string, to: string): void {
  fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true, mode: fs.constants.COPYFILE_FICLONE });
}

interface Ran { code: number | null; out: string; err: string }

function git(repo: string, args: string[], timeoutMs = 30_000): Promise<Ran> {
  return capture('git', ['-C', repo, ...args], { timeoutMs });
}

function capture(cmd: string, args: string[], o: { cwd?: string; timeoutMs: number }): Promise<Ran> {
  return new Promise((resolve) => {
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -o BatchMode=yes' };
    const p = spawn(cmd, args, { cwd: o.cwd, env, stdio: ['ignore', 'pipe', 'pipe'], shell: cmd.endsWith('.cmd') });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d; if (out.length > 1 << 20) out = out.slice(-(1 << 19)); });
    p.stderr.on('data', (d) => { err += d; if (err.length > 1 << 16) err = err.slice(-(1 << 15)); });
    const t = setTimeout(() => { err += `\n(timed out after ${o.timeoutMs / 1000}s)`; p.kill('SIGKILL'); }, o.timeoutMs);
    p.on('error', (e) => { clearTimeout(t); resolve({ code: -1, out, err: e.message }); });
    p.on('close', (code) => { clearTimeout(t); resolve({ code, out, err }); });
  });
}

async function run(cmd: string, args: string[], cwd: string, timeoutMs: number): Promise<void> {
  const r = await capture(cmd, args, { cwd, timeoutMs });
  if (r.code !== 0) throw new Error(`${path.basename(cmd)} ${args[0] ?? ''} failed (${r.code}): ${(r.err || r.out).trim().split('\n').slice(-5).join(' | ')}`);
}

/** The commit's files into `dest`: git archive piped into tar. */
function extract(repo: string, sha: string, dest: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const g = spawn('git', ['-C', repo, 'archive', '--format=tar', sha], { stdio: ['ignore', 'pipe', 'pipe'] });
    const t = spawn('tar', ['-x', '-f', '-', '-C', dest], { stdio: ['pipe', 'ignore', 'pipe'] });
    g.stdout.pipe(t.stdin);
    let err = '';
    g.stderr.on('data', (d) => { err += d; });
    t.stderr.on('data', (d) => { err += d; });
    let left = 2;
    let failed = false;
    const fail = (why: string) => { if (!failed) { failed = true; g.kill(); t.kill(); reject(new Error(`${why}: ${err.trim()}`)); } };
    g.on('error', (e) => fail(`git archive: ${e.message}`));
    t.on('error', (e) => fail(`tar: ${e.message}`));
    t.stdin.on('error', () => { /* tar ended early; its close reports why */ });
    const closed = (who: string) => (code: number | null) => {
      if (code !== 0) fail(`${who} exited ${code}`);
      else if (--left === 0 && !failed) resolve();
    };
    g.on('close', closed('git archive'));
    t.on('close', closed('tar'));
  });
}

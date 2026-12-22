// A git worktree of its own for one session (N-7), so several sessions work in one repository without sharing files: a
// new folder under the repository's own `.claude/worktrees/`, on a new branch from the chosen folder's last commit. It
// is made or refused, never swapped for the shared folder. Being inside the repository it is inside the node's roots;
// every step of the way there is resolved through symlinks before anything is written. The session's name reaches git
// (git.ts) only as letters, digits and dashes after a fixed prefix. When its session is removed (ADR-025), what git and the
// disk say of it (its status, the files git is told not to check, a link in the way, its commits) is read without writing
// anything (`worktreeFacts`, judged by worktree-rules.ts), and a worktree judged clean and merged is removed by `git
// worktree remove` without `--force`, its branch only by `git branch -d`: never by force. Only one git did not finish
// making, where nothing ever ran, is. Nothing is deleted through a link: git on Windows would follow a junction out of
// the worktree. Nothing here holds the thread up (cwd.ts). Whether this computer's git can make one is asked once. A
// worktree refused is told twice (`WorktreeRefusal`): in Fleet's words for anyone, and with git's own line for the owner.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WORKTREE_FORGET_MS, type SessionWorktree, type WorktreeFate } from '@fleet/protocol';
import { isWithin } from '../util.ts';
import { resolveCwd } from './cwd.ts';
import { git, GitError, type GitOptions, type GitRun } from './git.ts';
import { realPathAsync } from './real-path.ts';
import { OWN_SETTINGS, unlistedSetting } from './repo-settings.ts';
import { afterRemove, capped, deletedFirst, gitRefusal, linkReason, parseStatus, settingsReason, statusRefusal, unwatchedFiles, unwatchedReason, type WorktreeFacts } from './worktree-rules.ts';

/** Where worktrees live in a repository: where Claude Code keeps its own, so tools that skip those skip these. */
const PLACE = ['.claude', 'worktrees'];
/** A checkout of a large repository takes a while; the hub waits longer than all of it together (WORKTREE_SPAWN_MS). */
const CHECKOUT_MS = 90_000;
/** Deleting what a checkout wrote takes a good part of its time. */
const REMOVE_MS = 60_000;
/**
 * The git calls that decide whether a removed session's worktree goes, all together: they only read, so they may be ended,
 * and the hub's wait for the answer (WORKTREE_FORGET_MS) covers them and the end of the last one (END_MS), with room to spare.
 */
export const DECIDE_MS = WORKTREE_FORGET_MS - 15_000;

export interface MadeWorktree {
  /** Where the session runs: the same subfolder of the repository as the one asked for. */
  cwd: string;
  info: SessionWorktree;
  /** The session never ran: takes the worktree and its branch away again, if still untouched. Returns the error to throw. */
  undo(why: unknown): Promise<Error>;
}

/**
 * `Fix the login!` + id → `fix-the-login-1a2b3c4d`: a folder and branch name no shell, git or file system reads otherwise.
 * Of a name that is a path only the last part counts: a branch gets pushed, and a home folder has a person's name in it.
 */
export function worktreeName(name: string, id: string): string {
  const last = name.split(/[\\/]/).filter(Boolean).pop() ?? '';
  const slug = last.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 32).replace(/-+$/, '');
  const tail = id.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8);
  return slug ? `${slug}-${tail}` : tail;
}

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * A worktree refused, told twice (ADR-025). `message`, for anyone who asked (the supervisor too, whose tools the hub counts
 * as steering nothing): Fleet's own words, its limits and the branch it names, and of folders only the one the caller gave;
 * never git's own line (a repository makes it say anything: a file's name in a filter's failure, the gitdir a `.git` file
 * names), nor a folder git or the disk named. `forOwner`: the same with those, git's line capped to REASON_MAX. The node
 * answers with both (`rpc.result`'s `ownerError`); the hub gives the second to the owner alone.
 */
export class WorktreeRefusal extends Error {
  constructor(message: string, readonly forOwner: string) { super(message); }
}

/** Where git's own words, or the words of what failed, went instead: the owner reads them, on their page. */
export const GIT_SAID = 'git\'s own words are on the owner\'s page';
const WHAT_FAILED = 'what failed is on the owner\'s page';

/** A cause's words, twice: Fleet's own (its limit, a stop, git missing) for anyone; git's own line, or any other error's words, for the owner only, capped. */
function cause(e: unknown): { anyone: string; owner: string } {
  if (e instanceof WorktreeRefusal) return { anyone: e.message, owner: e.forOwner };
  if (e instanceof GitError && !e.saidByGit) return { anyone: e.message, owner: e.message };
  return { anyone: e instanceof GitError ? GIT_SAID : WHAT_FAILED, owner: capped(text(e)) };
}

/** The folder a worktree is asked for: `cwd` resolved, and `given`, as the caller wrote it, the only folder `message` names. */
interface Asked { cwd: string; given: string }

/** `no worktree for <folder>: <reason>` twice: `reason` for anyone, `owner` (the same with folders) for the owner, then the cause's words if any. */
function refusal(at: Asked, reason: string, o: { owner?: string; cause?: unknown } = {}): WorktreeRefusal {
  const why = o.cause === undefined ? null : cause(o.cause);
  return new WorktreeRefusal(`no worktree for ${at.given}: ${reason}${why ? ` (${why.anyone})` : ''}`, `no worktree for ${at.cwd}: ${o.owner ?? reason}${why ? ` (${why.owner})` : ''}`);
}

/** Anything else that failed on the way (a disk's error names folders): told for anyone only as a failure. */
const asRefusal = (at: Asked, e: unknown): WorktreeRefusal => (e instanceof WorktreeRefusal ? e : new WorktreeRefusal(`no worktree for ${at.given}: ${WHAT_FAILED}`, `no worktree for ${at.cwd}: ${capped(text(e))}`));

const there = (p: string) => fs.promises.lstat(p).then(() => true, () => false);
/** Nothing is at that path: the one error that says a folder is gone. Any other (no access, a drive offline) says nothing of it. */
export const absent = (e: unknown) => ['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException | null)?.code ?? '');
/** Whether its folder is there: false only when nothing is at the path; a look that fails otherwise, or a file there, throws. */
async function folderAt(p: string): Promise<boolean> {
  const st = await fs.promises.stat(p).catch((e: unknown) => { if (absent(e)) return null; throw e; });
  if (st && !st.isDirectory()) throw new Error(`${p} is not a folder`);
  return st !== null;
}
/** One path, however it is written (git writes `C:/…` on Windows; Windows ignores capitals). */
const samePath = (a: string, b: string) => path.relative(path.resolve(a), path.resolve(b)) === '';
const COMMIT = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
/** `dirty`: git does not look inside a submodule, where it would run the filters of that repository's own settings. */
const STATUS = ['status', '--porcelain=v2', '-z', '--branch', '--untracked-files=all', '--ignored=matching', '--ignore-submodules=dirty'];

/**
 * Why this computer cannot make a session's worktree (git missing, or older than 2.31), or null: asked once as the node
 * starts, so the hub and New session know before anyone asks for one (its hello).
 */
export async function worktreeRefusal(run: GitRun = git): Promise<string | null> {
  try { return gitRefusal(await run(os.tmpdir(), ['--version'])); } catch (e) { return text(e); }
}

/** Refuses a repository with a setting of its own, as git reads them in `dir`, that is not on Fleet's list (repo-settings.ts). */
async function lookAtSettings(at: Asked, dir: string, run: GitRun, unlistable = 'git could not list the repository\'s settings'): Promise<void> {
  const setting = await unlistedSetting([dir], run).catch((e: unknown) => { throw refusal(at, unlistable, { cause: e }); });
  if (setting === null) return;
  throw refusal(at, `${OWN_SETTINGS} (which one is on the owner's page)`, {
    owner: `${OWN_SETTINGS} (${capped(setting)}). If it is yours, take it out of the repository's settings (your user's can hold it: for Git LFS, git lfs uninstall --local, then git lfs install), or start the session without a worktree. If it is not, look at that folder before you use it`,
  });
}

/**
 * The main checkout of the repository `at.cwd` (resolved) is in, and its folder inside its own checkout ('' at the top).
 * Its settings are looked at before git is asked anything else there: in `cwd`, and in the main checkout of a linked
 * worktree, which can have settings of its own.
 */
async function repositoryOf(at: Asked, run: GitRun): Promise<{ main: string; prefix: string }> {
  const { cwd } = at;
  await lookAtSettings(at, cwd, run, 'it needs a folder in a git repository');
  let out: string;
  // --show-toplevel is there to fail outside a work tree (a bare repository, or inside .git itself).
  try { out = await run(cwd, ['rev-parse', '--show-toplevel', '--show-cdup', '--show-prefix', '--path-format=absolute', '--git-dir', '--git-common-dir']); } catch (e) {
    throw refusal(at, 'it needs a folder in a git repository', { cause: e });
  }
  const [, up, prefix, gitDir, common] = out.split(/\r?\n/);
  // Git before 2.31 does not know --path-format: it answers with relative paths, which would be read from the node's own folder.
  if (!path.isAbsolute(common ?? '')) throw refusal(at, 'git on this computer is too old (2.31 or newer is needed)');
  // A linked worktree's session gets its worktree beside that one, not inside it: removing the outer would take it along.
  if (gitDir === common) return { main: await realPathAsync(path.resolve(cwd, up)), prefix };
  if (path.basename(common) !== '.git') throw refusal(at, 'its repository has no main checkout to keep it in');
  const main = await realPathAsync(path.dirname(common));
  await lookAtSettings(at, main, run);
  return { main, prefix };
}

/** `<main>/.claude/worktrees`, made if missing. A link on the way that leads out of the repository is refused before anything is written past it. */
async function placeIn(at: Asked, main: string): Promise<string> {
  let dir = main;
  for (const part of PLACE) {
    const next = path.join(dir, part);
    if (!await there(next)) await fs.promises.mkdir(next).catch((e: NodeJS.ErrnoException) => { if (e.code !== 'EEXIST') throw e; });
    dir = await realPathAsync(next);
    if (!isWithin(dir, main)) throw new WorktreeRefusal(`no worktree for ${at.given}: where its repository keeps worktrees leads outside the repository`, `no worktree: ${next} leads outside the repository`);
  }
  // Git in the main checkout must not see the worktrees as new files (`git add -A` would commit them as broken links).
  await fs.promises.writeFile(path.join(dir, '.gitignore'), '*\n', { flag: 'wx' }).catch((e: NodeJS.ErrnoException) => { if (e.code !== 'EEXIST') throw e; });
  return dir;
}

/**
 * The repository a worktree from `cwd` (resolved inside `roots`) is made in, as its main checkout and `cwd`'s folder
 * inside its own checkout, or why none can be: the same refusals a spawn gets (`WorktreeRefusal`). The hub asks it
 * (`workdirs.resolve` with `repository`) to keep a worktree out of an active task's repository (ADR-025). `given`: the
 * folder as the caller wrote it, the only one the refusal's words for anyone name.
 */
export async function worktreeRepository(roots: string[], cwd: string, run: GitRun = git, given = cwd): Promise<{ main: string; prefix: string }> {
  const at = { cwd, given };
  try {
    return await repositoryIn(roots, at, run);
  } catch (e) { throw asRefusal(at, e); }
}

async function repositoryIn(roots: string[], at: Asked, run: GitRun): Promise<{ main: string; prefix: string }> {
  const repo = await repositoryOf(at, run);
  if (!roots.some((r) => isWithin(repo.main, r))) throw refusal(at, 'its repository is outside the allowed roots', { owner: `its repository ${repo.main} is outside the allowed roots` });
  return repo;
}

/**
 * Makes the worktree. `cwd` is already resolved inside `roots` (resolveCwd); so must the repository's main checkout be.
 * `signal`: the node stops. It waits for nothing else: git's own locks keep two at once in one repository apart (each its
 * branch and its `.git/worktrees` entry), and a removal under way there never holds a start up (daemon/worktrees.ts).
 * Refused, it throws a WorktreeRefusal; `given` is `cwd` as the caller wrote it, the only folder its words for anyone name.
 */
export async function addWorktree(o: { roots: string[]; cwd: string; given?: string; name?: string; id: string; signal?: AbortSignal; checkoutMs?: number; git?: GitRun }): Promise<MadeWorktree> {
  const at = { cwd: o.cwd, given: o.given ?? o.cwd };
  try {
    return await makeWorktree(o, at, o.git ?? git);
  } catch (e) { throw asRefusal(at, e); }
}

async function makeWorktree(o: { roots: string[]; cwd: string; name?: string; id: string; signal?: AbortSignal; checkoutMs?: number }, at: Asked, run: GitRun): Promise<MadeWorktree> {
  const { main, prefix } = await repositoryIn(o.roots, at, run);
  const base = (await run(o.cwd, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).catch(() => '')).trim();
  if (!base) throw refusal(at, 'the repository has no commit to start from yet');
  const name = worktreeName(o.name ?? '', o.id);
  const branch = `fleet/${name}`;
  const undo = async (dir: string, why: unknown, half = false): Promise<Error> => {
    // A setting not on the list, there by now: git does nothing there, so it stays (nor when they cannot be listed).
    const left = await unlistedSetting(await there(dir) ? [main, dir] : [main], run).then((c) => c !== null, () => true);
    // Without --force git refuses when anything in it changed. A half-made one (`half`) is all missing files to git, and
    // still locked by the `add` that made it (the second --force). The branch goes only if it still is where it started.
    if (!left) await run(main, ['worktree', 'remove', ...(half ? ['--force', '--force'] : []), '--', dir], { timeout: REMOVE_MS }).catch(() => undefined);
    if (await there(dir)) {
      // Why it was taken back: a refusal's two tellings, else the words of the start that failed (Fleet's own).
      const [anyone, owner] = why instanceof WorktreeRefusal ? [why.message, why.forOwner] : [text(why), text(why)];
      return new WorktreeRefusal(`${anyone} (its worktree stays, on branch ${branch})`, `${owner} (its worktree stays in ${dir}, branch ${branch})`);
    }
    if (!left) await run(main, ['update-ref', '-d', `refs/heads/${branch}`, base]).catch(() => undefined);
    return why instanceof Error ? why : new Error(String(why));
  };
  const dir = path.join(await placeIn(at, main), name);
  const taken = await run(main, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]).then(() => true, () => false);
  if (taken || await there(dir)) throw new WorktreeRefusal(`no worktree for ${at.given}: ${branch} is taken in its repository`, `no worktree: ${branch} is taken in this repository`);
  // Again as the last thing before the checkout. The new worktree gets a copy of the main checkout's own settings
  // (config.worktree): these ones, none of which means anything else in another folder.
  await lookAtSettings(at, main, run);
  try {
    await run(main, ['worktree', 'add', '--no-track', '-b', branch, '--', dir, base], { timeout: o.checkoutMs ?? CHECKOUT_MS, signal: o.signal });
  } catch (e) {
    const c = cause(e);
    const [anyone, owner] = [`could not make a worktree in the repository of ${at.given}: ${c.anyone}`, `could not make a worktree in ${main}: ${c.owner}`];
    // A git that would not end may still write there: nothing is taken from under it.
    if (e instanceof GitError && e.running) throw new WorktreeRefusal(`${anyone} (git may still be writing to its worktree, on branch ${branch})`, `${owner} (git may still be writing to ${dir}, branch ${branch})`);
    throw await undo(dir, new WorktreeRefusal(anyone, owner), true);
  }
  const back = (why: unknown) => undo(dir, why);
  try {
    const cwd = await resolveCwd(o.roots, path.join(dir, prefix));
    if (!isWithin(cwd, dir)) throw new Error(`${prefix} leads outside the worktree`);
    return { cwd, info: { path: dir, branch, base, repo: main }, undo: back };
  } catch (e) {
    throw await back(await there(path.join(dir, prefix))
      ? new WorktreeRefusal(`no worktree for ${at.given}: that folder cannot be used in the worktree (${WHAT_FAILED})`, text(e))
      : refusal(at, 'that folder is not in the repository\'s last commit', { owner: `${prefix} is not in the repository's last commit` }));
  }
}

/**
 * What the disk and git say of a removed session's worktree, without writing anything (`GIT_OPTIONAL_LOCKS=0`: a status
 * ended at the limit leaves no lock). `inside` and `alive` come from the daemon, which knows the sessions. Everything is
 * read within `limitMs` (DECIDE_MS) or until `signal` (the node stops); what was not read by then is `failed`, so it stays.
 */
export async function worktreeFacts(w: SessionWorktree, o: { roots: string[]; inside: string[]; alive: number | null; signal?: AbortSignal; limitMs?: number; git?: GitRun }): Promise<WorktreeFacts> {
  const f: WorktreeFacts = { inside: [...o.inside], alive: o.alive };
  const limit = new AbortController();
  const ms = o.limitMs ?? DECIDE_MS;
  const timer = setTimeout(() => limit.abort(new Error(`git took longer than ${Math.max(1, Math.round(ms / 1000))} s`)), ms);
  const signal = o.signal ? AbortSignal.any([o.signal, limit.signal]) : limit.signal;
  const cut = new Promise<void>((resolve) => { if (signal.aborted) resolve(); else signal.addEventListener('abort', () => resolve(), { once: true }); });
  const read = gather(w, f, { ...o, signal, run: o.git ?? git }).catch((e: unknown) => { f.failed = capped(text(e)); });
  await Promise.race([read, cut]);
  clearTimeout(timer);
  // Cut short (a disk that does not answer holds up even what git is not asked): what was not read keeps it.
  if (signal.aborted && f.merged === undefined && !f.failed) f.failed = capped(text(signal.reason));
  return { ...f, inside: [...f.inside], ...(f.status ? { status: { ...f.status, ignored: [...f.status.ignored] } } : {}) };
}

async function gather(w: SessionWorktree, f: WorktreeFacts, o: { roots: string[]; signal: AbortSignal; run: GitRun }): Promise<void> {
  // Each call may take what is left of the one limit (`o.signal`), however long that is.
  const only = { timeout: null, signal: o.signal };
  const name = path.basename(w.path);
  const named = /^[a-z0-9-]+$/.test(name) && w.branch === `fleet/${name}`;
  f.exists = await folderAt(w.path);
  // Nothing is left to delete: only the name and the branch need to be Fleet's for the event's words.
  if (!f.exists) { f.placed = named; return; }
  const repo = await realPathAsync(w.repo).catch(() => null);
  const place = repo && await realPathAsync(path.join(repo, ...PLACE)).catch(() => null);
  const real = await realPathAsync(w.path).catch(() => null);
  f.placed = Boolean(named && repo && place && real && o.roots.some((r) => isWithin(repo, r)) && isWithin(place, repo) && !samePath(place, repo) && samePath(real, path.join(place, name)));
  if (!f.placed || !repo) return;
  f.unlisted = await unlistedSetting([w.path, repo], o.run, only) !== null;
  if (f.unlisted) return;
  const s = parseStatus(await o.run(w.path, STATUS, only));
  f.status = s;
  // The rest matters only for one that is otherwise clean, on its branch.
  if (s.changed || s.untracked || s.head !== w.branch || !s.tip) return;
  if (!COMMIT.test(s.tip) || !COMMIT.test(w.base)) throw new Error(`its commits are not what Fleet recorded (${capped(`${w.base} ${s.tip}`)})`);
  // Both read now so the answer is right, and again by removeWorktree just before anything is deleted.
  f.unwatched = await unwatchedIn(w.path, o.run, only);
  f.link = await linkIn(w.path, s.ignored);
  // What «merged» is measured against, and `git branch -d` too: `HEAD` when the main checkout is detached.
  f.mainBranch = (await o.run(repo, ['rev-parse', '--abbrev-ref', 'HEAD'], only)).trim() || 'HEAD';
  if (s.tip === w.base) { f.merged = 'untouched'; return; }
  const ancestor = await o.run(repo, ['merge-base', '--is-ancestor', s.tip, 'HEAD'], only).then(() => true, (e: unknown) => {
    if (e instanceof GitError && e.code === 1) return false;
    throw e;
  });
  if (ancestor) { f.merged = 'ancestor'; return; }
  // A squash or a rebase merge leaves its commits out of HEAD's history: then every file it changed stands in HEAD as it left it.
  const names = (out: string) => out.split('\0').filter(Boolean);
  const changed = names(await o.run(repo, ['diff', '--no-ext-diff', '--no-renames', '--name-only', '-z', w.base, s.tip], only));
  const differ = new Set(names(await o.run(repo, ['diff', '--no-ext-diff', '--no-renames', '--name-only', '-z', s.tip, 'HEAD'], only)));
  f.merged = changed.some((p) => differ.has(p)) ? 'no' : 'content';
}

/**
 * The first link inside `dir` (relative, with `/`), or null: a symbolic link, or a junction on Windows (Node reads both as
 * links), never followed. What is in `skip` (git's ignored folders, `pkg/node_modules/`) is not looked into: Fleet deletes
 * those itself, without following a link (npm and pnpm make them there).
 */
export async function firstLink(dir: string, skip: readonly string[] = []): Promise<string | null> {
  const skipped = new Set(skip.map((e) => e.replace(/\/+$/, '')));
  const walk = async (rel: string): Promise<string | null> => {
    for (const e of await fs.promises.readdir(path.join(dir, ...rel.split('/').filter(Boolean)), { withFileTypes: true })) {
      const at = rel ? `${rel}/${e.name}` : e.name;
      if (skipped.has(at)) continue;
      if (e.isSymbolicLink()) return at;
      if (e.isDirectory()) { const found = await walk(at); if (found) return found; }
    }
    return null;
  };
  return walk('');
}

/** The first folder on the way to one of `entries` (relative, with `/`) that is a link, or null: nothing is deleted through one. */
export async function linkOnTheWay(dir: string, entries: readonly string[]): Promise<string | null> {
  for (const entry of entries) {
    const parts = entry.split('/').filter(Boolean);
    for (let i = 1; i < parts.length; i++) {
      if ((await fs.promises.lstat(path.join(dir, ...parts.slice(0, i)))).isSymbolicLink()) return parts.slice(0, i).join('/');
    }
  }
  return null;
}

/**
 * The first link where deleting `dir` could pass through one, or null: on Windows any link in it but inside what git ignores
 * (git there deletes through a junction as through a folder, and Fleet deletes those folders itself), elsewhere one on the
 * way to such a folder. `ignored`: git's ignored entries, whole folders once.
 */
const linkIn = (dir: string, ignored: readonly string[]) => (process.platform === 'win32' ? firstLink(dir, ignored) : linkOnTheWay(dir, ignored));

/** The files in `dir` that git is told not to check for changes and that are there on disk: one left out (a sparse checkout) holds no edit. */
async function unwatchedIn(dir: string, run: GitRun, o: GitOptions): Promise<string[]> {
  const on: string[] = [];
  for (const p of unwatchedFiles(await run(dir, ['ls-files', '-v', '-z'], o))) if (await there(path.join(dir, ...p.split('/')))) on.push(p);
  return on;
}

/**
 * Removes a worktree its verdict let go. Its status and the files git is told not to check are read once more first (git
 * checks for changed and new files itself, but not for ignored ones, nor in such a file), and a link where deleting could
 * pass through it keeps it: anywhere in it on Windows, where git deletes through a junction as through a folder; elsewhere
 * on the way to a folder Fleet deletes. Then `removing` (the daemon notes it, for a stop in the middle), the ignored
 * folders one command rebuilds (the owner's rule, `rebuildable`) deleted by Fleet without following a link, then both
 * read again with nothing ignored left and, on Windows, every link looked for once more (one put there while Fleet
 * deleted), `git worktree remove` without `--force` and, for a removed one whose branch `-d` may take (`deleteBranch`),
 * `git branch -d`. Neither git has a time limit or an abort: a removal cut short leaves half a folder. The answer says
 * what came of it, with the tip that undoes it.
 */
export async function removeWorktree(w: SessionWorktree, o: { deleteBranch: boolean; reason?: string; signal?: AbortSignal; removing?: (tip: string | null) => void; git?: GitRun }): Promise<WorktreeFate> {
  const run = o.git ?? git;
  const fate = (x: Pick<WorktreeFate, 'fate' | 'reason'>, tip?: string | null): WorktreeFate => ({ path: w.path, branch: w.branch, fate: x.fate, ...(x.reason ? { reason: x.reason } : {}), ...(tip ? { tip } : {}) });
  // Asked before each git that could run a command: a setting can turn up after the decision, or while Fleet deletes.
  const unlisted = async (signal?: AbortSignal) => await unlistedSetting([w.path, w.repo], run, { signal }) !== null;
  // Before anything is deleted the node's stop may cut the reads short; after, nothing does (they are the removal's own).
  const read = async (signal?: AbortSignal, deleted?: readonly string[]) => {
    if (await unlisted(signal)) return settingsReason(w.path, deleted);
    const s = parseStatus(await run(w.path, STATUS, { timeout: DECIDE_MS, signal }));
    return { s, unwatched: await unwatchedIn(w.path, run, { timeout: DECIDE_MS, signal }) };
  };
  // The verdict's reasons 4 to 7, in its order (worktree-rules.ts), as they read now.
  const refusal = ({ s, unwatched }: Exclude<Awaited<ReturnType<typeof read>>, string>, o: { mayGo?: (entry: string) => boolean; deleted?: readonly string[] } = {}) => statusRefusal(s, o.mayGo, { path: w.path, deleted: o.deleted })
    ?? (s.head !== w.branch ? `it is on ${s.head ?? 'a detached HEAD'}, not ${w.branch}${deletedFirst(o.deleted)}`
      : unwatched.length ? `${unwatchedReason(unwatched)}${deletedFirst(o.deleted)}` : null);
  let there: boolean;
  try { there = await folderAt(w.path); } catch (e) {
    return fate({ fate: 'kept', reason: `Fleet could not look at its folder (${capped(text(e))})` });
  }
  if (!there) return fate({ fate: 'removed', reason: `its folder was already gone; its branch ${w.branch} stays` });
  let tip: string | null = null;
  let clear: string[];
  try {
    const now = await read(o.signal);
    if (typeof now === 'string') return fate({ fate: 'kept', reason: now });
    tip = now.s.tip;
    const why = refusal(now);
    if (why) return fate({ fate: 'kept', reason: why }, tip);
    clear = now.s.ignored;
    const link = await linkIn(w.path, clear);
    if (link) return fate({ fate: 'kept', reason: linkReason(link) }, tip);
  } catch (e) {
    return fate({ fate: 'kept', reason: `Fleet could not tell whether anything would be lost (${capped(text(e))})` }, tip);
  }
  o.removing?.(tip);
  if (clear.length) {
    try {
      // A link in one (npm's `file:` and `npm link`, pnpm's store) is taken away itself, never what it leads to.
      for (const entry of clear) await fs.promises.rm(path.join(w.path, ...entry.split('/').filter(Boolean)), { recursive: true, force: true });
    } catch (e) {
      return fate({ fate: 'kept', reason: `Fleet could not delete what git ignores in it (${capped(text(e))}); the rest of it is whole` }, tip);
    }
    // That took a while: what was put there meanwhile is looked for again, nothing git ignores may be left now, and on
    // Windows no link anywhere in it (a junction in place of a tracked folder, to a copy just like it, shows in no status).
    try {
      const again = await read(undefined, clear);
      const why = typeof again === 'string' ? again : refusal(again, { mayGo: () => false, deleted: clear });
      if (why) return fate({ fate: 'kept', reason: why }, tip);
      const link = await linkIn(w.path, []);
      if (link) return fate({ fate: 'kept', reason: `${linkReason(link)}${deletedFirst(clear)}` }, tip);
    } catch (e) {
      return fate({ fate: 'kept', reason: `Fleet could not tell whether anything would be lost (${capped(text(e))})${deletedFirst(clear)}` }, tip);
    }
  }
  // Looking for links took a while in a large one, and git asks for the status itself.
  const last = await unlisted().then((c) => (c ? settingsReason(w.path, clear) : null), (e: unknown) => `Fleet could not tell whether anything would be lost (${capped(text(e))})${deletedFirst(clear)}`);
  if (last) return fate({ fate: 'kept', reason: last }, tip);
  const error = await run(w.repo, ['worktree', 'remove', '--', w.path], { timeout: null }).then(() => undefined, (e: unknown) => text(e));
  const listed = error === undefined ? false : await run(w.repo, ['worktree', 'list', '--porcelain'])
    .then((out) => out.split(/\r?\n/).some((l) => l.startsWith('worktree ') && samePath(l.slice(9), w.path)), () => true);
  // Something there that cannot be looked at is something there.
  const after = afterRemove(w, { exists: await fs.promises.lstat(w.path).then(() => true, (e: unknown) => !absent(e)), listed, error, deleted: clear });
  if (after.fate !== 'removed') return fate(after, tip);
  if (!o.deleteBranch) return fate({ fate: 'removed', reason: o.reason }, tip);
  const kept = await unlistedSetting([w.repo], run).then((c) => (c === null ? run(w.repo, ['branch', '-d', '--', w.branch], { timeout: null }).then(() => undefined) : OWN_SETTINGS)).catch((e: unknown) => text(e));
  return fate({ fate: 'removed', reason: kept === undefined ? undefined : `its branch ${w.branch} stays: ${capped(kept)}` }, tip);
}

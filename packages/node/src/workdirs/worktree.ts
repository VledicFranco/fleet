// A git worktree of its own for one session (N-7), so several sessions work in one repository without sharing files: a
// new folder under the repository's own `.claude/worktrees/`, on a new branch from the chosen folder's last commit. It
// is made or refused, never swapped for the shared folder. Being inside the repository it is inside the node's roots;
// every step of the way there is resolved through symlinks before anything is written. Git runs without a shell, the
// session's name reaches it only as letters, digits and dashes after a fixed prefix, and no hook of the repository runs.
// Nothing here ever forces: a worktree with anything in it stays, and the message says where.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { SessionWorktree } from '@fleet/protocol';
import { isWithin } from '../util.ts';
import { resolveCwd } from './cwd.ts';

/** Where worktrees live in a repository: where Claude Code keeps its own, so tools that skip those skip these. */
const PLACE = ['.claude', 'worktrees'];
const QUICK_MS = 15_000;
/** A checkout of a large repository takes a while; the hub waits longer than all of it together (WORKTREE_SPAWN_MS). */
const CHECKOUT_MS = 90_000;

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

/**
 * The environment git gets: not the variables that would point it at another repository (a node started from a git hook
 * has them), nor Fleet's and Claude's own, which a checkout filter of the repository has no business reading.
 */
export function gitEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const kept = Object.entries(base).filter(([k]) => !/^(GIT_|FLEET_|CLAUDE|ANTHROPIC_|GEMINI_)/i.test(k));
  return { ...Object.fromEntries(kept), GIT_TERMINAL_PROMPT: '0' };
}

/** Runs git in `dir`. The folder goes in `-C`, not as the process's own: Windows would look for git.exe there first. */
function git(dir: string, args: string[], timeout = QUICK_MS): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', ...args], { env: gitEnv(process.env), timeout, windowsHide: true, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
      if (!err) { resolve(stdout); return; }
      if (err.code === 'ENOENT') { reject(new Error('git is not installed on this computer')); return; }
      if (err.killed) { reject(new Error(`git took longer than ${Math.round(timeout / 1000)} s`)); return; }
      const lines = stderr.split('\n').map((l) => l.trim()).filter(Boolean);
      reject(new Error(lines.find((l) => l.startsWith('fatal:')) ?? lines.at(-1) ?? `git ended with code ${err.code}`));
    });
  });
}

const text = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The main checkout of the repository `cwd` (resolved) is in, and `cwd`'s folder inside its own checkout ('' at the top). */
async function repositoryOf(cwd: string): Promise<{ main: string; prefix: string }> {
  let out: string;
  // --show-toplevel is there to fail outside a work tree (a bare repository, or inside .git itself).
  try { out = await git(cwd, ['rev-parse', '--show-toplevel', '--show-cdup', '--show-prefix', '--path-format=absolute', '--git-dir', '--git-common-dir']); } catch (e) {
    throw new Error(`no worktree for ${cwd}: it needs a folder in a git repository (${text(e)})`);
  }
  const [, up, prefix, gitDir, common] = out.split(/\r?\n/);
  // A linked worktree's session gets its worktree beside that one, not inside it: removing the outer would take it along.
  if (gitDir === common) return { main: path.resolve(cwd, up), prefix };
  if (path.basename(common) !== '.git') throw new Error(`no worktree for ${cwd}: its repository has no main checkout to keep it in`);
  return { main: fs.realpathSync(path.dirname(common)), prefix };
}

/** `<main>/.claude/worktrees`, made if missing. A link on the way that leads out of the repository is refused before anything is written past it. */
function placeIn(main: string): string {
  let dir = main;
  for (const part of PLACE) {
    const next = path.join(dir, part);
    if (!fs.lstatSync(next, { throwIfNoEntry: false })) fs.mkdirSync(next);
    dir = fs.realpathSync(next);
    if (!isWithin(dir, main)) throw new Error(`no worktree: ${next} leads outside the repository`);
  }
  // Git in the main checkout must not see the worktrees as new files (`git add -A` would commit them as broken links).
  try { fs.writeFileSync(path.join(dir, '.gitignore'), '*\n', { flag: 'wx' }); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
  }
  return dir;
}

/** Makes the worktree. `cwd` is already resolved inside `roots` (resolveCwd); so must the repository's main checkout be. */
export async function addWorktree(o: { roots: string[]; cwd: string; name?: string; id: string }): Promise<MadeWorktree> {
  const { main, prefix } = await repositoryOf(o.cwd);
  if (!o.roots.some((r) => isWithin(main, r))) throw new Error(`no worktree for ${o.cwd}: its repository ${main} is outside the allowed roots`);
  const base = (await git(o.cwd, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).catch(() => '')).trim();
  if (!base) throw new Error(`no worktree for ${o.cwd}: the repository has no commit to start from yet`);
  const name = worktreeName(o.name ?? '', o.id);
  const branch = `fleet/${name}`;
  const dir = path.join(placeIn(main), name);
  const taken = await git(main, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]).then(() => true, () => false);
  if (taken || fs.existsSync(dir)) throw new Error(`no worktree: ${branch} is taken in this repository`);
  const undo = async (why: unknown): Promise<Error> => {
    // Without --force: git refuses when anything in it changed. The branch goes only if it still is where it started.
    await git(main, ['worktree', 'remove', '--', dir]).catch(() => undefined);
    if (fs.existsSync(dir)) return new Error(`${text(why)} (its worktree stays in ${dir}, branch ${branch})`);
    await git(main, ['update-ref', '-d', `refs/heads/${branch}`, base]).catch(() => undefined);
    return why instanceof Error ? why : new Error(String(why));
  };
  try {
    await git(main, ['worktree', 'add', '--no-track', '-b', branch, '--', dir, base], CHECKOUT_MS);
  } catch (e) { throw await undo(new Error(`could not make a worktree in ${main}: ${text(e)}`)); }
  try {
    const cwd = resolveCwd(o.roots, path.join(dir, prefix));
    if (!isWithin(cwd, dir)) throw new Error(`${prefix} leads outside the worktree`);
    return { cwd, info: { path: dir, branch, base, repo: main }, undo };
  } catch (e) {
    throw await undo(fs.existsSync(path.join(dir, prefix)) ? e : new Error(`no worktree for ${o.cwd}: ${prefix} is not in the repository's last commit`));
  }
}

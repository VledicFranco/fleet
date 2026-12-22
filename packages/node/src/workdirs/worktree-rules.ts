// What becomes of a session's worktree when the session is removed (N-7, ADR-025), decided from what the disk and git said
// of it (worktree.ts gathers that): pure, so every reason is a unit test. It goes only when nothing would be lost: nothing
// changed or new in it, nothing git ignores but whole folders that one command rebuilds (the owner's rule), no file git is
// told not to check, no link a delete could pass through, every setting its repository itself defines on Fleet's list of
// harmless ones (repo-settings.ts), on its own branch, and its work in the main checkout's branch.
// Otherwise it stays, and the reason says why in Fleet's words. Also which git can make one at all (2.31 or newer).
import { removeByHand, unconfirmedReason, type SessionWorktree, type WorktreeFate } from '@fleet/protocol';

/** Why a repository is left alone, for anyone: never the setting's name, which the repository chose (repo-settings.ts). */
export const OWN_SETTINGS = 'the repository\'s own git settings (.git/config) hold one that is not on Fleet\'s short list of settings that run no command';

/**
 * The folders git ignores that may go with a clean, merged worktree: what one command rebuilds. The owner's rule (ADR-025,
 * their answer (b)): any other file git ignores keeps the worktree.
 */
export const REBUILDABLE = ['node_modules', '.venv', '__pycache__', 'dist', 'build', 'target'] as const;

/** What `git status --porcelain=v2 --branch` says of a worktree. */
export interface WorktreeStatus {
  /** The branch it is on; null on a detached HEAD. */
  head: string | null;
  /** The commit it is on; null before the first one. */
  tip: string | null;
  /** Changed, staged or unmerged paths. */
  changed: number;
  untracked: number;
  /** What git ignores there, a whole ignored folder once (`node_modules/`). */
  ignored: string[];
}

/** Whether its commits are in the main checkout's branch: its branch never moved, by ancestry, by content (a squash or a rebase), or not. */
export type Merged = 'untouched' | 'ancestor' | 'content' | 'no';

/** Everything the verdict reads, gathered without writing anything (worktree.ts `worktreeFacts`). Absent: not read (in time). */
export interface WorktreeFacts {
  /** It is where Fleet makes worktrees: `<repo>/.claude/worktrees/<name>`, on `fleet/<the same>` in the form of `WORKTREE_BRANCH`, the repository in the roots. */
  placed?: boolean;
  /** The other sessions on this node that run in it. */
  inside: string[];
  /** The pid of the session's own claude, when it still runs. */
  alive: number | null;
  /** Its folder is there. */
  exists?: boolean;
  /** The repository has a setting of its own that is not on Fleet's list (repo-settings.ts): git was asked nothing more. */
  unlisted?: boolean;
  status?: WorktreeStatus;
  merged?: Merged;
  /** The branch the main checkout is on, `HEAD` when it is detached: what «merged» is measured against. */
  mainBranch?: string;
  /** Its files that git is told not to check for changes (assume-unchanged, skip-worktree), there on disk: `git status` shows none. */
  unwatched?: string[];
  /** The first link in it where deleting could pass through one (worktree.ts `linkIn`), or null: there is none. */
  link?: string | null;
  /** Git failed, or did not answer in time: Fleet's words, then git's line. */
  failed?: string;
}

export type WorktreeVerdict =
  | { remove: true; deleteBranch: boolean; reason?: string }
  /** `fate`: `removed` for a folder that was already gone (nothing for git to do), else `kept`. */
  | { remove: false; fate: 'kept' | 'removed'; reason: string };

/** Git's line, never longer than this in a reason. */
export const REASON_MAX = 200;
export const capped = (s: string) => (s.length > REASON_MAX ? `${s.slice(0, REASON_MAX - 1)}…` : s);

/** Whether an ignored entry may go: a whole folder named as one of REBUILDABLE, at any depth (`pkg/node_modules/`), never a file. */
export function rebuildable(entry: string): boolean {
  if (!entry.endsWith('/')) return false;
  const name = entry.slice(0, -1).split('/').pop() ?? '';
  return (REBUILDABLE as readonly string[]).includes(name);
}

/** `git status --porcelain=v2 -z --branch --untracked-files=all --ignored=matching`, read. */
export function parseStatus(out: string): WorktreeStatus {
  const s: WorktreeStatus = { head: null, tip: null, changed: 0, untracked: 0, ignored: [] };
  const fields = out.split('\0');
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    if (f.startsWith('# branch.oid ')) s.tip = f.slice(13) === '(initial)' ? null : f.slice(13);
    else if (f.startsWith('# branch.head ')) s.head = f.slice(14) === '(detached)' ? null : f.slice(14);
    else if (f.startsWith('1 ') || f.startsWith('u ')) s.changed++;
    else if (f.startsWith('2 ')) { s.changed++; i++; } // a rename: the path it had follows
    else if (f.startsWith('? ')) s.untracked++;
    else if (f.startsWith('! ')) s.ignored.push(f.slice(2));
  }
  return s;
}

const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** The first three of a list, and how many more. */
const few = (list: readonly string[]) => `${list.slice(0, 3).join(', ')}${list.length > 3 ? ` and ${list.length - 3} more` : ''}`;

/**
 * What `git ls-files -v -z` marks as not to be checked for changes: a lowercase tag (assume-unchanged) or `S`
 * (skip-worktree). Neither `git status` nor the check of `git worktree remove` looks at what is in such a file.
 */
export function unwatchedFiles(out: string): string[] {
  return out.split('\0').filter((e) => /^([a-z]|S) ./.test(e)).map((e) => e.slice(2));
}

/** Why files git is told not to check keep it (reason 7): an edit in one shows in no status, nor in git's own check. */
export const unwatchedReason = (files: readonly string[]) => `git is told not to check ${files.length === 1 ? 'a file' : 'files'} in it for changes (assume-unchanged or skip-worktree): ${few(files)}`;

/** Why a link keeps it: deleting the folder could pass through it (git on Windows deletes through a junction). */
export const linkReason = (link: string) => `${link} in it is a link: deleting the folder could delete what it leads to outside`;

/** Why the repository's own settings keep it, and how it goes by hand. `deleted`: what Fleet had deleted in it by then. */
export const settingsReason = (at: string, deleted: readonly string[] = []) => `${OWN_SETTINGS}${deletedFirst(deleted)}; once they hold only those (a new worktree asked for there names it on the owner's page) and nothing in it is needed, remove it by hand: ${removeByHand(at)}`;

/** What Fleet deleted in a worktree that then stays, said: the folders of the owner's rule, before git ran. */
export const deletedFirst = (deleted: readonly string[] = []) => (deleted.length ? `; Fleet had deleted ${few(deleted)} in it first, which one command rebuilds` : '');

/**
 * Why what is in it now keeps it (reasons 4 and 5), or null: read at the decision, and again just before git removes it.
 * `mayGo`: what of what git ignores may be there (the owner's rule; nothing, once Fleet has deleted those folders itself).
 * `path`: the worktree's, for how to remove one kept for what git ignores by hand: those files first, by the owner's hand,
 * since `git worktree remove` would delete them itself, and on Windows through a link among them. `deleted`: what Fleet
 * had deleted in it by then.
 */
export function statusRefusal(s: WorktreeStatus, mayGo: (entry: string) => boolean = rebuildable, o: { path?: string; deleted?: readonly string[] } = {}): string | null {
  if (s.changed || s.untracked) {
    const parts = [s.changed ? `${counted(s.changed, 'change', 'changes')} not committed` : '', s.untracked ? counted(s.untracked, 'new file', 'new files') : ''];
    return `it has ${parts.filter(Boolean).join(' and ')}${deletedFirst(o.deleted)}`;
  }
  const kept = s.ignored.filter((e) => !mayGo(e));
  const byHand = o.path ? `; once none of those files is needed, delete them, then remove it by hand: ${removeByHand(o.path)}` : '';
  if (kept.length) return `it has files that git ignores and no commit holds: ${few(kept)}${deletedFirst(o.deleted)}${byHand}`;
  return null;
}

/**
 * The first reason that keeps it, in this order, or that it goes, and whether its branch goes too: only by ancestry into a
 * branch the main checkout is on (`git branch -d` measures against `HEAD`, which a detached main checkout holds alone).
 */
export function worktreeVerdict(w: Pick<SessionWorktree, 'path' | 'branch'>, f: WorktreeFacts): WorktreeVerdict {
  const keep = (reason: string): WorktreeVerdict => ({ remove: false, fate: 'kept', reason });
  const main = f.mainBranch === undefined ? 'the main checkout' : f.mainBranch === 'HEAD' ? 'the main checkout\'s HEAD' : f.mainBranch;
  if (f.placed === false) return keep('it is not where Fleet makes worktrees (.claude/worktrees of a repository inside this computer\'s roots, on its own fleet/ branch)');
  if (f.inside.length) return keep(`session ${f.inside.join(', ')} runs in it`);
  if (f.alive !== null) return keep(`its claude (pid ${f.alive}) still runs`);
  if (f.exists === false) return { remove: false, fate: 'removed', reason: `its folder was already gone; its branch ${w.branch} stays` };
  if (f.unlisted) return keep(settingsReason(w.path));
  if (f.status) {
    const now = statusRefusal(f.status, rebuildable, { path: w.path });
    if (now) return keep(now);
    if (f.status.head !== w.branch) return keep(`it is on ${f.status.head ?? 'a detached HEAD'}, not ${w.branch}`);
    if (f.unwatched?.length) return keep(unwatchedReason(f.unwatched));
    if (f.link) return keep(linkReason(f.link));
    // Its commits are not in that branch's history, and a file it changed stands otherwise there: work never merged, or a
    // squash merge that the main branch changed again since. Fleet cannot tell them apart, so it says only what it knows.
    // By hand, what git ignores goes first (the folders of the owner's rule): git would delete it, on Windows through a link.
    const first = f.status.ignored.length ? `delete what git ignores in it (${few(f.status.ignored)}), then ` : '';
    if (f.merged === 'no') return keep(unconfirmedReason(w.branch, main, w.path, first));
  }
  if (f.failed || f.placed !== true || f.exists !== true || f.unlisted !== false || !f.status || !f.merged || f.mainBranch === undefined || !f.unwatched || f.link === undefined) return keep(`Fleet could not tell whether anything would be lost (${capped(f.failed ?? 'it did not answer')})`);
  if (f.merged === 'content') return { remove: true, deleteBranch: false, reason: `its branch ${w.branch} stays: its changes reached ${main} by a squash or a rebase` };
  if (f.mainBranch === 'HEAD') return { remove: true, deleteBranch: false, reason: `its branch ${w.branch} stays: the main checkout is on a detached HEAD, so no other branch is known to hold its commits` };
  return { remove: true, deleteBranch: true };
}

/**
 * What a `git worktree remove` without `--force` did, read after it: the folder is gone (`removed`); it is there and git
 * still lists it (`kept`: git refused); it is there and git no longer lists it (`partly`: git deletes the files first and
 * unregisters the worktree even when that failed partway, so what is left is plain files). `deleted`: the folders Fleet
 * deleted before git ran (the owner's rule): a worktree git then keeps, for a reason Fleet does not look for (a locked one,
 * one with a submodule), says they are gone.
 */
export function afterRemove(w: Pick<SessionWorktree, 'path' | 'branch'>, o: { exists: boolean; listed: boolean; error?: string; deleted?: readonly string[] }): Pick<WorktreeFate, 'fate' | 'reason'> {
  const said = o.error ? `: ${capped(o.error)}` : '';
  const gone = deletedFirst(o.deleted);
  if (!o.exists) return { fate: 'removed' };
  if (o.listed) return { fate: 'kept', reason: `git did not remove it${said}${gone}` };
  return { fate: 'partly', reason: `git removed part of it and gave up${said}${gone}; what is left stays in ${w.path}, and its branch ${w.branch} too` };
}

/** The oldest git that can make a session's worktree: `rev-parse --path-format`, which says where a repository is, is 2.31's. */
const OLDEST_GIT = [2, 31] as const;

/** Why the git whose `git --version` said this cannot make a session's worktree, or null when it can. */
export function gitRefusal(version: string): string | null {
  const said = version.trim();
  const m = /^git version (\d+)\.(\d+)/.exec(said);
  if (!m) return `git on this computer did not say which version it is (${capped(said || 'nothing')})`;
  const [major, minor] = [Number(m[1]), Number(m[2])];
  if (major > OLDEST_GIT[0] || (major === OLDEST_GIT[0] && minor >= OLDEST_GIT[1])) return null;
  return `git on this computer is ${major}.${minor}, too old (${OLDEST_GIT.join('.')} or newer is needed)`;
}

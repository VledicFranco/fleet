// Which settings a repository may bring for Fleet's git to work in it (N-7, ADR-025 decision 10). A folder can arrive with
// its `.git` (an archive, a synced folder), and git runs what `.git/config` names as this computer's user, outside Claude
// Code's question whether the folder is trusted. The settings that can are too many to name, so the harmless ones are: every
// setting the repository itself defines (its config, its worktrees') must be on the short list below, with a value of the
// shape given there, or Fleet's hands stay off. The user's own and the system's stay allowed: Git LFS installs itself
// there. The look is the first git Fleet runs in a repository: it starts no program and opens no file an include names. What can change between this look and git's own is in ADR-025, «What is not guarded».
import { GitError, type GitOptions, type GitRun } from './git.ts';

const YES_NO = /^(true|false|yes|no|on|off|1|0)$/i;
const ANY = /^.*$/;
const WORD = /^\S+$/;
const REF = /^refs\/\S+$/;
/**
 * An address only http(s) or ssh reaches. Any other form can name a program: `ext::<command>`, `<word>::x` and `<word>://x`
 * run `git-remote-<word>`, which an alias answers; a path is a repository with settings of its own; a host that starts
 * with a dash is an option of ssh's. A host of one letter is a drive on Windows.
 */
const ADDRESS = [
  /^https?:\/\/(?!-)[^\s\\]+$/.source,
  /^ssh:\/\/(?!-)([\w.+~-]+@)?(?!-)[\w.-]+(:\d+)?\/\S+$/.source,
  /^(?!-)([\w.+~-]+@)?(?!-)[\w.-]{2,}:(?!:|\\|\/\/)\S+$/.source,
].join('|');
const URL = new RegExp(ADDRESS);
/** A remote's name, `.` (this repository) or an address. Git takes a name it does not know for a folder, so none that is spelled as one. */
const REMOTE = new RegExp(`^\\.$|^(?![-./])(?!.*\\.\\.)[\\w./-]+$|${ADDRESS}`);

/**
 * The settings that run nothing, each with the values it may have, by git's own documentation (git-config): what git init,
 * clone, branch, push -u, sparse-checkout and worktree write, husky, gh and VS Code. Names as git lists them (the section
 * and the last part in lower case). A new one belongs here only if no value it may have names a command, a helper, an
 * include or a file git reads settings from.
 */
const HARMLESS: ReadonlyArray<readonly [RegExp, RegExp]> = [
  [/^core\.repositoryformatversion$/, /^[01]$/],
  [/^core\.(filemode|bare|ignorecase|precomposeunicode|symlinks|sparsecheckout|sparsecheckoutcone)$/, YES_NO],
  [/^core\.logallrefupdates$/, /^(true|false|always)$/i],
  [/^core\.autocrlf$/, /^(true|false|input)$/i],
  [/^core\.eol$/, /^(lf|crlf|native)$/i],
  // These two do name commands. Every git Fleet runs, and what that git runs, is given others by `-c` (git.ts).
  [/^core\.(hookspath|fsmonitor)$/, ANY],
  [/^index\.sparse$/, YES_NO],
  [/^extensions\.(worktreeconfig|relativeworktrees)$/, YES_NO],
  [/^extensions\.objectformat$/, /^sha(1|256)$/],
  // Only the bare name: with an address behind it (`reftable://…`) the refs are elsewhere.
  [/^extensions\.refstorage$/, /^(files|reftable)$/],
  [/^user\.(name|email)$/, ANY],
  [/^remote\..+\.(url|pushurl)$/, URL],
  [/^remote\..+\.fetch$/, /^[+^]?refs\/\S+$/],
  [/^remote\..+\.tagopt$/, /^--(no-)?tags$/],
  [/^branch\..+\.(remote|pushremote)$/, REMOTE],
  [/^branch\..+\.merge$/, REF],
  [/^branch\..+\.rebase$/, /^(true|false|merges|interactive)$/i],
  // Written by gh, VS Code and its GitHub Pull Requests extension for themselves: git knows none of them.
  [/^remote\..+\.gh-resolved$/, WORD],
  [/^branch\..+\.(gh-merge-base|vscode-merge-base)$/, WORD],
  [/^branch\..+\.github-pr-owner-number$/, /^[\w.-]+#[\w.-]+#\d+$/],
  [/^branch\..+\.github-pr-base-branch$/, /^[\w.-]+#[\w.-]+#\S+$/],
  [/^remote\..+\.github-pr-remote$/, /^true$/],
];

/**
 * The name of the first setting of the repository's own that is not on the list, or null, from `git config --list
 * --show-scope -z`: a scope, then the name, a line break and the value, in turn. Only what git says is the system's, the
 * user's or Fleet's own (`-c`) is not the repository's. One without a value, or whose name or value holds a line break,
 * is on no list: where its name ends could not be told.
 */
export function firstUnlisted(listing: string): string | null {
  const fields = listing.split('\0');
  for (let i = 0; i + 1 < fields.length; i += 2) {
    if (['system', 'global', 'command'].includes(fields[i])) continue;
    const [key, ...value] = fields[i + 1].split('\n');
    if (value.length !== 1 || !HARMLESS.some(([name, may]) => name.test(key) && may.test(value[0]))) return key;
  }
  return null;
}

const scopesIn = (listing: string): string[] => listing.split('\0').filter((_, i) => i % 2 === 0);

/**
 * The first such setting git finds in any of `dirs` (a worktree can have settings of its own), or null. Throws when git
 * cannot list them, or lists none of the repository's: where git takes the folder for no repository (an extension it does
 * not know, another user's folder) it lists the user's alone and says nothing, and every repository git init makes has some.
 */
export async function unlistedSetting(dirs: readonly string[], run: GitRun, o?: GitOptions): Promise<string | null> {
  for (const dir of dirs) {
    const look = (more?: GitOptions) => run(dir, ['config', '--list', '--show-scope', '--no-includes', '-z'], { ...o, ...more });
    let listing = await look();
    // Apple's git reads a file of its own (credential.helper, in every Mac's Xcode) and cannot say whose it is. Without the computer's settings it is not
    // read, and all of the repository's still are: what is nobody's then is on no list.
    if (scopesIn(listing).includes('unknown')) listing = await look({ withoutSystem: true });
    const found = firstUnlisted(listing);
    if (found !== null) return found;
    if (scopesIn(listing).includes('local')) continue;
    // Asked only for why, in git's own words: it starts no program either, and fails where git takes the folder for no repository.
    await run(dir, ['rev-parse', '--git-dir'], o);
    throw new GitError('git lists no setting of the repository\'s own');
  }
  return null;
}

/**
 * Why no worktree is made for `dir`, for the owner alone (it names the setting, which the repository chose), and the two ways on.
 * Never a command that takes the setting out: what depends on one cannot be known. Without git-crypt's filter secrets are
 * committed in plain text, and without its `fetch.prune` the user's own opposite one deletes work that was never pushed.
 */
export function ownerWords(setting: string, dir: string): string {
  const shown = setting.replace(/\p{C}/gu, '?');
  return `No separate copy of ${dir}: the repository sets ${shown.length > 120 ? `${shown.slice(0, 119)}…` : shown} in its own git settings, and Fleet does not know that to be harmless (some settings run a program as you). `
    + 'Start the session with the separate copy off. If you did not set it, look at that setting yourself first.';
}

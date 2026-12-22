// The command that the owner pastes into a shell of theirs to remove a session's copy by hand (N-7): the node writes it into why
// the copy stays, and the page offers it to copy. What one side writes and the other looks for is spelled once, here. Whoever
// sent a folder chose its name, so what may go in as one word is decided here too. Zod-free: the browser bundle uses it.

/** `s` as it goes into the command, in quotes where it needs them, or null when sh, PowerShell or cmd could read more into it than one word: then no command is given. */
export function shellWord(s: string): string | null {
  if (/^[\w/][\w./:@+=-]*$/.test(s)) return s;
  // In double quotes none of these means anything to any of the three, but for the backslash in sh: two in a row are one there,
  // so a network share would be another folder, and one at the end takes the closing quote along.
  return /^[\p{L}\p{N}_/\\][\p{L}\p{N}\p{M}_ ./\\:@+=,()~#*-]*$/u.test(s) && !s.includes('\\\\') && !s.endsWith('\\') ? `"${s}"` : null;
}

/** The command that removes a session's copy by hand; with `repo`, from any folder. */
export const removeByHand = (path: string, repo?: string): string => `git ${repo === undefined ? '' : `-C ${repo} `}worktree remove ${path}`;

/**
 * How the one reason opens whose command the page offers to copy: git showed nothing else in the copy that could be lost. The
 * other reasons that name the command stay words: git would delete what they say it ignores, or nobody looked at.
 */
export const UNCONFIRMED = 'Fleet could not confirm that the work on ';
/** That reason, whole. `first`: what goes before the command. */
export const unconfirmedReason = (branch: string, main: string, path: string, first = ''): string => `${UNCONFIRMED}${branch} reached ${main}; once it has, remove it by hand: ${first}${removeByHand(path)}`;

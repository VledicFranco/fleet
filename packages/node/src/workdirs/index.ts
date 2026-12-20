// The node's workdirs door: the folders the New session picker offers (git repos first, most recently touched
// first), the check that a session's working directory lies inside the allowed roots, and a git worktree for one session.
export { listWorkdirItems, listWorkdirs } from './workdirs.ts';
export { resolveCwd } from './cwd.ts';
export { addWorktree } from './worktree.ts';

// The node's workdirs door: the folders the New session picker offers (git repos first, most recently touched
// first), the check that a session's working directory lies inside the allowed roots, a path's one spelling, and a git
// worktree for one session (N-7): made, and when its session is removed judged and removed only if nothing would be lost,
// the repository one from a folder would be made in, and whether this computer's git can make one at all; one refused
// is a WorktreeRefusal, told in Fleet's words for anyone and with git's own line for the owner.
export { listWorkdirItems, listWorkdirs } from './workdirs.ts';
export { resolveCwd } from './cwd.ts';
export { realPath } from './real-path.ts';
export { absent, addWorktree, GIT_SAID, removeWorktree, worktreeFacts, WorktreeRefusal, worktreeRefusal, worktreeRepository, type MadeWorktree } from './worktree.ts';
export { worktreeVerdict } from './worktree-rules.ts';

// The node's workdirs door: the folders the New session picker offers (git repos first, most recently touched
// first) and the check that a session's working directory lies inside the allowed roots.
export { listWorkdirItems, listWorkdirs } from './workdirs.ts';
export { resolveCwd } from './cwd.ts';

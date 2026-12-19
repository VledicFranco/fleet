// A worktree as a commit, uncommitted edits and new files included, without touching the checkout: a private index,
// then commit-tree. Ignored files (.env, node_modules) are never in it. And that commit handed to a pod as a git
// bundle, so a test environment releases it exactly as production releases origin/main.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { git, kubectlAsync, run } from './kube.mjs';

/** The commit to test: HEAD itself when the worktree is clean, else a new commit on top of it, on no branch. */
export function snapshot(cwd) {
  const top = git(['rev-parse', '--show-toplevel'], { cwd });
  const head = git(['rev-parse', 'HEAD'], { cwd: top });
  if (!git(['status', '--porcelain'], { cwd: top })) return { sha: head, dirty: false, top };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-snap-'));
  try {
    const env = { ...process.env, GIT_INDEX_FILE: path.join(dir, 'index') };
    // Starting from the real index keeps its file times, so only changed files are read.
    fs.copyFileSync(git(['rev-parse', '--path-format=absolute', '--git-path', 'index'], { cwd: top }), env.GIT_INDEX_FILE);
    run('git', ['add', '-A'], { cwd: top, env });
    const tree = git(['write-tree'], { cwd: top, env });
    if (tree === git(['rev-parse', 'HEAD^{tree}'], { cwd: top })) return { sha: head, dirty: false, top };
    // Fixed identity and date: the same files on the same HEAD are the same commit, so nothing is released twice.
    const who = { GIT_AUTHOR_NAME: 'fleet-env', GIT_AUTHOR_EMAIL: 'fleet-env@example.com', GIT_COMMITTER_NAME: 'fleet-env', GIT_COMMITTER_EMAIL: 'fleet-env@example.com', GIT_AUTHOR_DATE: '2000-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2000-01-01T00:00:00Z' };
    const sha = git(['commit-tree', tree, '-p', head, '-m', 'worktree snapshot for a test environment'], { cwd: top, env: { ...env, ...who } });
    return { sha, dirty: true, top };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** What an image is built from besides Fleet's releases: the same key means the same image will do. */
export const IMAGE_INPUTS = ['deploy/docker', 'packages/keeper', 'packages/protocol', 'package-lock.json'];
export function imageKey(sha, cwd) {
  const ids = IMAGE_INPUTS.map((p) => git(['rev-parse', `${sha}:${p}`], { cwd })).join('\n');
  return run('git', ['hash-object', '--stdin'], { input: ids, cwd }).trim().slice(0, 12);
}

const has = (sha, cwd) => { try { git(['cat-file', '-e', `${sha}^{commit}`], { cwd }); return true; } catch { return false; } };

/** Puts `sha` into the release repository (/data/repo) of a pod, sending only what it lacks. */
export async function sendCommit(ns, deploy, sha, cwd) {
  const exec = (script, input) => kubectlAsync(['-n', ns, 'exec', ...(input ? ['-i'] : []), `deploy/${deploy}`, '--', 'sh', '-c', script], { input });
  const state = await exec(`cd /data/repo && git cat-file -e ${sha}^{commit} 2>/dev/null && echo have; git for-each-ref --format='%(objectname)' refs/fleet refs/remotes`);
  const lines = state.split('\n').filter(Boolean);
  if (lines[0] === 'have') return;
  const known = [...new Set(lines)].filter((c) => /^[0-9a-f]{40}$/.test(c) && has(c, cwd));
  // A name per pod: the two sends run side by side.
  const ref = `refs/fleet-env/${deploy}-${sha}`;
  git(['update-ref', ref, sha], { cwd });
  try {
    const bundle = run('git', ['bundle', 'create', '-q', '-', ref, ...known.map((c) => `^${c}`)], { cwd, binary: true });
    // The ref keeps it from git's cleanup there.
    await exec(`cat > /tmp/b && cd /data/repo && git fetch -q /tmp/b '+${ref}:refs/fleet/env'; s=$?; rm -f /tmp/b; exit $s`, bundle);
  } finally {
    git(['update-ref', '-d', ref], { cwd });
  }
}

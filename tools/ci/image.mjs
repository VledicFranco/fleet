// The image local CI's containers start from: this lockfile's dependencies already installed (Dockerfile).
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { git, run } from '../k8s/kube.mjs';

/** The image for the dependencies of commit `sha` of the clone at `cwd`, built when no image has them, and the files of the commit. */
export function image(sha, cwd) {
  const tracked = git(['ls-tree', '-r', '-z', '--name-only', sha], { cwd }).split('\0').filter(Boolean);
  // Only what `npm ci` reads (its postinstall script and the workspaces' bins included).
  const files = tracked.filter((f) => /^(package(-lock)?\.json|scripts\/fix-node-pty\.mjs|packages\/[^/]+\/(package\.json|bin\/.+))$/.test(f));
  const version = JSON.parse(git(['show', `${sha}:package-lock.json`], { cwd })).packages['node_modules/@playwright/test'].version;
  // The Dockerfile is this checkout's, like the rest of this runner.
  const dockerfile = new URL('./Dockerfile', import.meta.url);
  const key = crypto.createHash('sha256').update(fs.readFileSync(dockerfile)).update(git(['ls-tree', sha, '--', ...files], { cwd })).digest('hex').slice(0, 12);
  const tag = `fleet-ci:${key}`;
  if (spawnSync('docker', ['image', 'inspect', tag], { stdio: 'ignore' }).status === 0) return { tag, tracked };
  console.log(`local-ci: building ${tag} (the dependencies changed; once per lockfile)`);
  const ctx = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-ci-image-'));
  try {
    fs.mkdirSync(path.join(ctx, 'files'));
    run('git', ['archive', '--format=tar', '-o', path.join(ctx, 'files.tar'), sha, '--', ...files], { cwd });
    run('tar', ['-xf', 'files.tar', '-C', 'files'], { cwd: ctx });
    fs.copyFileSync(dockerfile, path.join(ctx, 'Dockerfile'));
    run('docker', ['build', '-q', '--build-arg', `PLAYWRIGHT_VERSION=${version}`, '-t', tag, '-f', path.join(ctx, 'Dockerfile'), path.join(ctx, 'files')], { show: true });
  } finally { fs.rmSync(ctx, { recursive: true, force: true }); }
  return { tag, tracked };
}

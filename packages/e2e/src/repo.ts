// A throwaway Fleet repository for the release suite (ADR-006): a git repository holding a copy of this checkout's
// working tree (tracked and new files, as git would commit them), so releases are built from the code under test.
// Commits change it the way a release would: a patch to one file, committed on a branch.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FLEET_ROOT } from './harness.ts';

export class TestRepo {
  private constructor(readonly dir: string) {}

  /** A `fleet-e2e-repo-*` temp dir with one commit on `main`: this checkout as it is now. */
  static snapshot(): TestRepo {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-e2e-repo-')));
    const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: FLEET_ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);
    for (const f of files) {
      const from = path.join(FLEET_ROOT, f);
      if (!fs.existsSync(from) || fs.statSync(from).isDirectory()) continue; // deleted but still tracked, or a submodule
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.copyFileSync(from, path.join(dir, f));
    }
    const r = new TestRepo(dir);
    r.git('init', '-q', '-b', 'main');
    r.git('add', '-A');
    r.git('commit', '-q', '-m', 'the code under test');
    return r;
  }

  git(...args: string[]): string {
    return execFileSync('git', ['-c', 'user.name=fleet-e2e', '-c', 'user.email=someone@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: this.dir, encoding: 'utf8' }).trim();
  }

  sha(ref = 'HEAD'): string { return this.git('rev-parse', ref); }

  /** Commits `change` to `file` on `branch` (created from main if new) and returns the commit; HEAD goes back to main. */
  commit(branch: string, file: string, change: (text: string) => string, message: string): string {
    this.git('checkout', '-q', '-B', branch, 'main');
    const p = path.join(this.dir, file);
    fs.writeFileSync(p, change(fs.readFileSync(p, 'utf8')));
    this.git('commit', '-q', '-am', message);
    const sha = this.sha();
    this.git('checkout', '-q', 'main');
    return sha;
  }

  remove(): void { fs.rmSync(this.dir, { recursive: true, force: true }); }
}

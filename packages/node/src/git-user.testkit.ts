// A stand-in for the user's own git settings, for the tests of workdirs/ and daemon/ whose git runs a filter as Git LFS's:
// theirs, not the repository's, which Fleet refuses (workdirs/repo-settings.ts).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** Runs `run` as a user whose own git configuration holds `settings`, in `home` (a temp folder): never this computer's. */
export async function asUserWith(home: string, settings: Record<string, string>, run: () => Promise<void>): Promise<void> {
  fs.mkdirSync(home, { recursive: true });
  for (const [k, v] of Object.entries(settings)) execFileSync('git', ['config', '--file', path.join(home, '.gitconfig'), k, v]);
  const was = process.env.HOME;
  process.env.HOME = home;
  try { await run(); } finally { if (was === undefined) delete process.env.HOME; else process.env.HOME = was; }
}

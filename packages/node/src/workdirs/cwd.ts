// Where a session may run: an existing directory inside one of the node's workdir roots (FLEET_ROOTS), resolved
// through symlinks, so a path cannot escape the roots by a link (H-3). The hub compares what this answers as text (the
// domain of a folder, ADR-021; one writer per folder), so one folder has one answer. Nothing here holds the thread up: a
// folder on a server that is off takes 20 s to be found missing, and the node has every terminal and hook to serve meanwhile.
import fs from 'node:fs';
import path from 'node:path';
import { isWithin } from '../util.ts';
import { realPathAsync } from './real-path.ts';

export async function resolveCwd(roots: string[], cwd: string): Promise<string> {
  const abs = path.resolve(cwd);
  const there = await fs.promises.stat(abs).then((s) => s.isDirectory(), () => false);
  if (!there) throw new Error(`cwd does not exist: ${abs}`);
  const real = await realPathAsync(abs);
  if (!roots.some((r) => isWithin(real, r))) throw new Error(`cwd ${real} is outside the allowed roots`);
  return real;
}

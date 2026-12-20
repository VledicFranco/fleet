// Where a session may run: an existing directory inside one of the node's workdir roots (FLEET_ROOTS), resolved
// through symlinks, so a path cannot escape the roots by a link (H-3). The hub compares what this answers as text (the
// domain of a folder, ADR-021; one writer per folder), so one folder has one answer.
import fs from 'node:fs';
import path from 'node:path';
import { isWithin, realPath } from '../util.ts';

export function resolveCwd(roots: string[], cwd: string): string {
  const abs = path.resolve(cwd);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) throw new Error(`cwd does not exist: ${abs}`);
  const real = realPath(abs);
  if (!roots.some((r) => isWithin(real, r))) throw new Error(`cwd ${real} is outside the allowed roots`);
  return real;
}

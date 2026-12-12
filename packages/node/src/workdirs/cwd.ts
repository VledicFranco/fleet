// Where a session may run: an existing directory inside one of the node's workdir roots (FLEET_ROOTS), resolved
// through symlinks, so a path cannot escape the roots by a link (H-3).
import fs from 'node:fs';
import path from 'node:path';
import { isWithin } from '../util.ts';

export function resolveCwd(roots: string[], cwd: string): string {
  const abs = path.resolve(cwd);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) throw new Error(`cwd does not exist: ${abs}`);
  const real = fs.realpathSync(abs);
  if (!roots.some((r) => isWithin(real, r))) throw new Error(`cwd ${real} is outside the allowed roots`);
  return real;
}

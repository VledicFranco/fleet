// @fleet/web's door for Node (no DOM): where the built UI is, so the hub can serve it. The UI itself is the
// browser bundle built from src/main.tsx (build.mjs), not something any package imports.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Absolute path to packages/web/dist (built by `npm --workspace @fleet/web run build`). */
export const webDistDir: string = fileURLToPath(new URL('../dist', import.meta.url));

/**
 * The id of the UI built in `dir` (its code by content, from `build.json`), which each page it serves also carries;
 * null when there is no build, or one from before ids. Read at each call: a rebuild changes it.
 */
export function webBuildId(dir: string = webDistDir): string | null {
  try {
    const id: unknown = JSON.parse(fs.readFileSync(path.join(dir, 'build.json'), 'utf8')).id;
    return typeof id === 'string' && /^[0-9a-f]{12}$/.test(id) ? id : null;
  } catch { return null; }
}

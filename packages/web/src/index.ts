// @fleet/web's door for Node (no DOM): where the built UI is, so the hub can serve it. The UI itself is the
// browser bundle built from src/main.tsx (build.mjs), not something any package imports.
import { fileURLToPath } from 'node:url';

/** Absolute path to packages/web/dist (built by `npm --workspace @fleet/web run build`). */
export const webDistDir: string = fileURLToPath(new URL('../dist', import.meta.url));

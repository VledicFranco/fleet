// Node-side entry (no DOM): lets the hub locate the built UI.
import { fileURLToPath } from 'node:url';

/** Absolute path to packages/web/dist (built by `npm --workspace @fleet/web run build`). */
export const webDistDir: string = fileURLToPath(new URL('../dist', import.meta.url));

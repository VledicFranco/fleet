// npm 11 `allowScripts` skips node-pty's install scripts, leaving the prebuilt spawn-helper without
// its exec bit ("posix_spawnp failed"). Restore it. Idempotent; safe on platforms without prebuilds.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let root;
try { root = path.dirname(require.resolve('node-pty/package.json')); } catch { process.exit(0); }
for (const dir of [path.join(root, 'prebuilds'), path.join(root, 'build', 'Release')]) {
  if (!fs.existsSync(dir)) continue;
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p); else if (e.name === 'spawn-helper') { fs.chmodSync(p, 0o755); console.log(`fix-node-pty: chmod +x ${p}`); }
  } };
  walk(dir);
}

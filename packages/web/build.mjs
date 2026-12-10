// Bundles the Fleet web UI into dist/ (app.js + app.css + index.html). Run: npm --workspace @fleet/web run build
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, '..', '..', 'package.json'));
const dist = path.join(here, 'dist');
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

const result = await esbuild.build({
  entryPoints: [path.join(here, 'src', 'main.tsx')],
  outfile: path.join(dist, 'app.js'),
  bundle: true,
  format: 'esm',
  minify: true,
  sourcemap: true,
  jsx: 'automatic',
  target: 'es2022',
  define: { 'process.env.NODE_ENV': '"production"' },
  metafile: true,
  logLevel: 'warning',
});

fs.copyFileSync(path.join(here, 'src', 'index.html'), path.join(dist, 'index.html'));
const xtermCss = fs.readFileSync(require.resolve('@xterm/xterm/css/xterm.css'), 'utf8');
const appCss = fs.readFileSync(path.join(here, 'src', 'app.css'), 'utf8');
fs.writeFileSync(path.join(dist, 'app.css'), `${xtermCss}\n${appCss}`);

const kb = (f) => (fs.statSync(path.join(dist, f)).size / 1024).toFixed(1);
console.log(`web: dist/app.js ${kb('app.js')} KiB, dist/app.css ${kb('app.css')} KiB` + (result.warnings.length ? `, ${result.warnings.length} warning(s)` : ''));

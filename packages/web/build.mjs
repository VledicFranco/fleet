// Bundles the Fleet web UI into dist/ (app.js + app.css + index.html), with each view's own stylesheet appended to
// app.css, Lysica's art (assets/lysica/, built by scripts/lysica/) copied to dist/lysica/, and what makes it installable:
// the manifest, its icons and the service worker stamped with this build. Run:
// npm --workspace @fleet/web run build
import * as esbuild from 'esbuild';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
// The release this build is of, stamped by fleet-keeper (FLEET_WEB_RELEASE); empty for the source checkout. The page
// compares it with the release the hub runs, and offers to reload when they differ (data/build.ts).
const release = process.env.FLEET_WEB_RELEASE ?? '';
if (release && !/^[0-9a-f]{40}$/.test(release)) throw new Error(`FLEET_WEB_RELEASE is not a release id: ${release}`);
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
  define: { 'process.env.NODE_ENV': '"production"', __FLEET_RELEASE__: JSON.stringify(release) },
  metafile: true,
  logLevel: 'warning',
});

fs.copyFileSync(path.join(here, 'src', 'manifest.webmanifest'), path.join(dist, 'manifest.webmanifest'));
// Only the rendered PNGs ship; icon.svg and its hash are their source (icons.mjs).
fs.cpSync(path.join(here, 'assets', 'icons'), path.join(dist, 'icons'), { recursive: true, filter: (f) => fs.statSync(f).isDirectory() || f.endsWith('.png') });
const xtermCss = fs.readFileSync(require.resolve('@xterm/xterm/css/xterm.css'), 'utf8');
const appCss = fs.readFileSync(path.join(here, 'src', 'app.css'), 'utf8');
const viewCss = ['lysica/lysica.css'].map((f) => fs.readFileSync(path.join(here, 'src', f), 'utf8'));
fs.writeFileSync(path.join(dist, 'app.css'), [xtermCss, appCss, ...viewCss].join('\n'));
const art = path.join(here, 'assets', 'lysica');
if (fs.existsSync(art)) fs.cpSync(art, path.join(dist, 'lysica'), { recursive: true });
// The page names its bundle by content (app.js?v=…): a browser never pairs a new page with the bundle of the release
// before from its HTTP cache (the hub lets it keep app.js and app.css for 5 minutes; the page itself, never).
const contentId = (f) => crypto.createHash('sha256').update(fs.readFileSync(path.join(dist, f))).digest('hex').slice(0, 12);
const page = fs.readFileSync(path.join(here, 'src', 'index.html'), 'utf8');
if (!page.includes('src="/app.js"') || !page.includes('href="/app.css"')) throw new Error('src/index.html no longer loads /app.js and /app.css');
fs.writeFileSync(path.join(dist, 'index.html'), page.replace('src="/app.js"', `src="/app.js?v=${contentId('app.js')}"`).replace('href="/app.css"', `href="/app.css?v=${contentId('app.css')}"`));

// Last, once every file it keeps is written: a change to any of them changes the worker's bytes, so browsers install
// the new worker and refresh the shell.
const shellFiles = ['index.html', 'app.js', 'app.css', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
const hash = crypto.createHash('sha256');
for (const f of shellFiles) hash.update(fs.readFileSync(path.join(dist, f)));
const sw = fs.readFileSync(path.join(here, 'src', 'sw.js'), 'utf8');
if (!sw.includes('__FLEET_BUILD__')) throw new Error('src/sw.js lost its __FLEET_BUILD__ marker: the worker would never update');
fs.writeFileSync(path.join(dist, 'sw.js'), sw.replace('__FLEET_BUILD__', hash.digest('hex').slice(0, 12)));

const kb = (f) => (fs.statSync(path.join(dist, f)).size / 1024).toFixed(1);
console.log(`web: dist/app.js ${kb('app.js')} KiB, dist/app.css ${kb('app.css')} KiB` + (result.warnings.length ? `, ${result.warnings.length} warning(s)` : ''));

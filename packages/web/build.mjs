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
const require = createRequire(path.join(here, '..', '..', 'package.json'));
const dist = path.join(here, 'dist');
const ID_PLACEHOLDER = '@@FLEETBUILD';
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
  // Replaced below by the build's id (same length, so the source map still lines up): see data/build.ts.
  define: { 'process.env.NODE_ENV': '"production"', __FLEET_PAGE_BUILD__: JSON.stringify(ID_PLACEHOLDER) },
  metafile: true,
  logLevel: 'warning',
});

fs.copyFileSync(path.join(here, 'src', 'manifest.webmanifest'), path.join(dist, 'manifest.webmanifest'));
// Only the rendered PNGs ship; icon.svg and its hash are their source (icons.mjs).
fs.cpSync(path.join(here, 'assets', 'icons'), path.join(dist, 'icons'), { recursive: true, filter: (f) => fs.statSync(f).isDirectory() || f.endsWith('.png') });
const xtermCss = fs.readFileSync(require.resolve('@xterm/xterm/css/xterm.css'), 'utf8');
const appCss = fs.readFileSync(path.join(here, 'src', 'app.css'), 'utf8');
const flowCss = fs.readFileSync(require.resolve('@xyflow/react/dist/style.css'), 'utf8');
const viewCss = ['lysica/lysica.css', 'decisions/decisions.css', 'map/map.css', 'measure/measure.css'].map((f) => fs.readFileSync(path.join(here, 'src', f), 'utf8'));
fs.writeFileSync(path.join(dist, 'app.css'), [xtermCss, flowCss, appCss, ...viewCss].join('\n'));
const art = path.join(here, 'assets', 'lysica');
if (fs.existsSync(art)) fs.cpSync(art, path.join(dist, 'lysica'), { recursive: true });
// The page names its bundle by content (app.js?v=…): a browser never pairs a new page with the bundle of the build
// before from its HTTP cache (the hub lets it keep app.js and app.css for 5 minutes; the page itself, never).
const contentId = (...files) => {
  const h = crypto.createHash('sha256');
  for (const f of files) h.update(fs.readFileSync(path.join(dist, f)));
  return h.digest('hex').slice(0, 12);
};
// The build's own id, the page's code by content, written into app.js itself (so the code always knows which build it
// is, whatever page loaded it) and into dist/build.json, which the hub reads (webBuildId) and tells every page it
// serves. A page whose id is not the hub's offers to reload.
const build = contentId('app.js', 'app.css');
const appJs = fs.readFileSync(path.join(dist, 'app.js'), 'utf8');
if (!appJs.includes(ID_PLACEHOLDER)) throw new Error('app.js lost __FLEET_PAGE_BUILD__ (data/build.ts): a page would never know its build');
fs.writeFileSync(path.join(dist, 'app.js'), appJs.replaceAll(ID_PLACEHOLDER, build));
fs.writeFileSync(path.join(dist, 'build.json'), JSON.stringify({ id: build }) + '\n');
const page = fs.readFileSync(path.join(here, 'src', 'index.html'), 'utf8');
const marks = ['src="/app.js"', 'href="/app.css"'];
for (const m of marks) if (!page.includes(m)) throw new Error(`src/index.html lost ${m}`);
fs.writeFileSync(path.join(dist, 'index.html'), page.replace(marks[0], `src="/app.js?v=${contentId('app.js')}"`).replace(marks[1], `href="/app.css?v=${contentId('app.css')}"`));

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

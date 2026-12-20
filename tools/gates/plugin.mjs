// G-PLUGIN: an ability plugs in as one package behind one contract, and only through it (ADR-017). Every
// packages/plugin-<id> (the kit aside) is held to this; what any package is held to (doors, levels, README) is G-FCA's
// and G-PACKAGE-SHAPE's.
//
//   [shape]      it exports `.` and `./hub`, perhaps `./web`, and nothing else: src/hub/ and src/web/ behind their index.ts
//   [wired]      the hub's registry names its ./hub half, and the page's its ./web half: one nobody reaches does not exist
//   [halves]     src/hub/ and src/web/ never import each other, nor does `.` either: they meet in `.`, which is data. Nobody
//                imports src/adapter/: the hub half names its file for ctx.child, new URL('../adapter/x.ts', import.meta.url)
//   [isolation]  the hub half reaches the world only through the context it is handed: no environment, global fetch, timer,
//                process or disk of its own. What must (a library that holds a socket) lives in src/adapter/, which its
//                README names under «Ports»
//   [adapter]    src/adapter/ is a process Node runs without the kit: of Fleet, and of src/ beside the manifest, it takes
//                types alone
//   [page]       nothing the page loads (src/web/ and what it imports) uses a Node built-in or the kit's hub side, asks the
//                network, keeps anything in the browser, moves the page, or reaches past what it draws itself
//   [style]      each selector of a plugin's stylesheet begins with a class of its own (.<the start of its id>-…), and so
//                does each name it gives an animation: a face cannot restyle the page or another plugin's
//   [address]    what draws (src/web/, and any .tsx) writes no address and no markup, nor does a plugin's stylesheet: a face
//                opens a link through `act`
//   [testing]    @fleet/plugin-kit/testing is for tests alone
import path from 'node:path';
import { readImports } from './imports.mjs';
import { readUses } from './uses.mjs';
import { exportKeys, isTestFile, SOURCE, UNSCANNED } from './fca.mjs';
import { isPlugin, PACKAGES } from './fca-map.mjs';

const P = path.posix;
export const HUB_REGISTRY = 'packages/hub/src/plugins/registry.ts';
export const WEB_REGISTRY = 'packages/web/src/plugins/registry.ts';

/** Names of the runtime, each with what is wrong about it. */
const table = (...rows) => new Map(rows.flatMap(([names, what]) => names.split(' ').map((n) => [n, what])));
/** What the hub half, and what both halves share, may not touch by itself. */
const WORLD = table(
  ['process', 'the process (process.env, process.on, …): settings come in ctx.config, secrets from ctx.secret'],
  ['fetch XMLHttpRequest', 'the global fetch: use ctx.fetch, which reaches only the manifest\'s hosts'],
  ['setTimeout setInterval setImmediate AbortSignal.timeout', 'a timer: the host calls refresh and cards on time, and ends what takes too long (ctx.signal)'],
  ['queueMicrotask MessageChannel BroadcastChannel', 'work that nobody waits for: what it throws reaches no one; await it'],
  ['console', 'the hub\'s log as it stands, other people\'s words and all: use ctx.log, an event and its counts'],
  ['WebSocket EventSource Worker', 'a socket or a worker: put it in src/adapter/, in a child process'],
  ['eval Function', 'code made at run time'],
  ['globalThis', 'the runtime whole, so nobody can read what of it is used: name the one thing'],
);
/** What the page half may not touch: it shows what it is given. */
const BROWSER = table(
  ['fetch XMLHttpRequest WebSocket EventSource WebTransport RTCPeerConnection Worker SharedWorker navigator.sendBeacon navigator.serviceWorker', 'the network: a face shows the card it is given, and asks through act'],
  ['localStorage sessionStorage indexedDB caches cookieStore document.cookie navigator.storage', 'what the browser keeps: what a plugin keeps is its state on the hub'],
  ['location document.location history navigation open', 'the page\'s address: a link is an item\'s or an action\'s, opened through act'],
  ['document.write document.writeln', 'markup: what others wrote is drawn as text'],
  ['document.body document.head document.documentElement document.querySelector document.querySelectorAll document.getElementById document.getElementsByClassName document.getElementsByTagName', 'the page beyond the face: what a face draws it reaches by a ref'],
  ['addEventListener document.addEventListener onkeydown document.onkeydown', 'what happens anywhere on the page, every key typed included: listen on what the face draws'],
  ['setInterval', 'a clock of its own: `now` ticks every half minute'],
  ['console', 'the browser\'s console, where other people\'s words do not belong'],
  ['eval Function', 'code made at run time'],
  ['globalThis', 'the page\'s window whole, so nobody can read what of it is used: name the one thing'],
);
/** Attributes and properties, in small letters; `form.action`: in that tag alone. */
const ADDRESSES = new Set(['href', 'xlinkhref', 'src', 'srcset', 'srcdoc', 'formaction', 'poster', 'form.action', 'object.data', 'meta.content']);
const MARKUP = new Set(['dangerouslysetinnerhtml', 'innerhtml', 'outerhtml', 'insertadjacenthtml', 'sethtmlunsafe', 'createcontextualfragment']);
/** In a string: an address, or a picture's that is neither in the page (#gradient) nor in the string (data:). */
const ADDRESS = /\b(?:https?|wss?):\/\/(?!www\.w3\.org\/)|\bjavascript:|\burl\((?!\s*["']?\s*(?:#|data:))/i;
/** In a stylesheet, where a relative one (./x.svg) is a file of the plugin's own. */
const STYLE_ADDRESS = /\b(?:https?|wss?):\/\/(?!www\.w3\.org\/)|(?:\burl\(|@import)\s*["']?\s*\/|["']\/\/\w/gi;
/** At-rules that hold rules, and those that name something for the whole page. */
const HOLDS = /^@(?:media|container|supports|layer|starting-style)\b/i, NAMES = /^@(?:keyframes|property|counter-style|container-name)\s+(\S+)/i;

/** The selectors and page-wide names of a stylesheet (comments blanked), each with where it is. */
function selectorsOf(text) {
  const out = [];
  const css = text.replace(/(["'])(?:\\.|(?!\1)[^\\])*\1/g, (s) => s[0] + s.slice(1, -1).replace(/[^\n]/g, ' ') + s[0]); // a brace in a string is none
  const walk = (from, to) => {
    let start = from;
    for (let i = from; i < to; i++) {
      const c = css[i];
      if (c === ';' || c === '}') { start = i + 1; continue; }
      if (c !== '{') continue;
      const raw = css.slice(start, i), head = raw.trim(), at = start + raw.indexOf(head);
      let deep = 1, end = i + 1;
      for (; end < to && deep; end++) deep += css[end] === '{' ? 1 : css[end] === '}' ? -1 : 0;
      if (HOLDS.test(head)) walk(i + 1, end - 1);
      else if (head.startsWith('@')) out.push({ name: NAMES.exec(head)?.[1] ?? head, at });
      else {
        // A comma inside :is(…) parts nothing.
        let depth = 0, one = '', from1 = at;
        for (const [k, ch] of [...head].entries()) {
          if (ch === ',' && !depth) { out.push({ selector: one.trim(), at: from1 }); one = ''; from1 = at + k + 1; continue; }
          depth += ch === '(' || ch === '[' ? 1 : ch === ')' || ch === ']' ? -1 : 0;
          one += ch;
        }
        out.push({ selector: one.trim(), at: from1 });
      }
      i = end - 1;
      start = end;
    }
  };
  walk(0, css.length);
  return out;
}
/** Whether a class or a name is the plugin's own: it begins as the plugin's id does, with three letters of it or more. */
const ownName = (id, name) => { const p = /^([a-z0-9]+)-/.exec(name)?.[1] ?? ''; return p.length >= Math.min(3, id.length) && id.replaceAll('-', '').startsWith(p); };

const THROUGH_ACT = 'every link is an item\'s or an action\'s, where the hub checked it, and opens through act';
/** Node built-ins that only compute. */
const PURE = new Set(['node:crypto', 'node:util', 'node:url', 'node:buffer', 'node:assert', 'node:path', 'node:querystring', 'node:string_decoder', 'node:events']);

/**
 * Pure: the findings for a virtual repository. repo = { packages: { <dir>: packageJson|null }, files: { <rel>: text },
 * styles: { <rel>: text }, readmes: { <dir>: text } }.
 */
export function pluginFindings(repo) {
  const out = [];
  const add = (file, line, rule, message) => out.push({ file, line, rule, message });
  const imports = (file) => { try { return readImports(file, repo.files[file]).imports; } catch { return []; } }; // G-FCA says it is unreadable
  const registry = (file) => new Set(repo.files[file] === undefined ? [] : imports(file).map((i) => i.spec));
  const onHub = registry(HUB_REGISTRY), onPage = registry(WEB_REGISTRY);
  const files = Object.keys(repo.files);
  const lineAt = (text, index) => text.slice(0, index).split('\n').length;
  const resolve = (from, spec) => { const t = P.normalize(P.join(P.dirname(from), spec)); return [t, `${t}.ts`, `${t}.tsx`].find((x) => repo.files[x] !== undefined) ?? t; };

  for (const file of files) {
    if (isTestFile(file)) continue;
    for (const i of imports(file)) if (i.spec === '@fleet/plugin-kit/testing') add(file, i.line, 'testing', 'source imports the kit\'s test support: only a test may');
  }
  for (const dir of Object.keys(repo.packages).filter(isPlugin)) {
    const root = `packages/${dir}`, pkg = repo.packages[dir], name = `@fleet/${dir}`;
    const keys = exportKeys(pkg);
    if (!keys.includes('./hub')) add(`${root}/package.json`, 0, 'shape', 'does not export ./hub (src/hub/index.ts), what the hub runs');
    for (const k of keys) if (!['.', './hub', './web'].includes(k)) add(`${root}/package.json`, 0, 'shape', `exports ${k}: a plugin has ., ./hub and perhaps ./web, so nothing else can come to depend on its inside`);
    for (const half of ['hub', 'web']) {
      const target = pkg?.exports?.[`./${half}`];
      if (target && target !== `./src/${half}/index.ts`) add(`${root}/package.json`, 0, 'shape', `./${half} is ${target}: it is ./src/${half}/index.ts`);
    }
    if (!onHub.has(`${name}/hub`)) add(HUB_REGISTRY, 0, 'wired', `does not import '${name}/hub': the hub never runs this plugin`);
    if (keys.includes('./web') && !onPage.has(`${name}/web`)) add(WEB_REGISTRY, 0, 'wired', `does not import '${name}/web': the page never draws this plugin's own card`);

    const mine = files.filter((f) => f.startsWith(`${root}/`) && !isTestFile(f));
    const part = (f) => /^packages\/[^/]+\/src\/(hub|web|adapter)(?:\/|$)/.exec(f)?.[1] ?? 'core';
    if (mine.some((f) => part(f) === 'adapter') && !/##\s+Ports[\s\S]*?src\/adapter\//.test(repo.readmes?.[dir] ?? '')) add(`${root}/README.md`, 0, 'isolation', 'has a src/adapter/ its README does not name under «Ports»: say what it reaches and why the context cannot');
    const onThePage = new Set(mine.filter((f) => part(f) === 'web'));
    for (const f of onThePage) for (const i of imports(f)) if (i.spec.startsWith('.') && !i.typeOnly) { const t = resolve(f, i.spec); if (repo.files[t] !== undefined) onThePage.add(t); }
    for (const [f, text] of Object.entries(repo.styles ?? {}).filter(([f]) => f.startsWith(`${root}/`))) {
      const css = text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
      for (const m of css.matchAll(STYLE_ADDRESS)) add(f, lineAt(css, m.index), 'address', 'fetches from an address: a face brings what it draws');
      const id = dir.slice('plugin-'.length);
      for (const s of selectorsOf(css)) {
        if (s.name !== undefined ? ownName(id, s.name) : ownName(id, /^\.([\w-]+)/.exec(s.selector)?.[1] ?? '')) continue;
        add(f, lineAt(css, s.at), 'style', `${s.name !== undefined ? `names «${s.name}»` : `styles «${s.selector}»`}, which the whole page has: begin it with the plugin's own ${s.name === undefined ? '.' : ''}${id.slice(0, 3)}…-`);
      }
    }

    for (const f of mine) {
      const here = part(f);
      for (const i of imports(f)) {
        const there = i.spec.startsWith('.') ? part(resolve(f, i.spec)) : null;
        if (there === 'web' && here !== 'web') add(f, i.line, 'halves', `imports the page half (${i.spec}): what both need goes in src/, beside the manifest`);
        if (there === 'hub' && here !== 'hub') add(f, i.line, 'halves', `imports the hub half (${i.spec}): what both need goes in src/, beside the manifest`);
        if (there === 'adapter' && here !== 'adapter' && !(here === 'hub' && i.kind === 'url')) add(f, i.line, 'halves', `imports ${i.spec}, which runs in a process of its own: the hub half names the file for ctx.child (new URL('${i.spec}', import.meta.url)), and what both say to each other goes in src/, beside the manifest`);
        if (i.typeOnly) continue;
        if (here === 'adapter' && (there === 'core' || /^@fleet\//.test(i.spec))) add(f, i.line, 'adapter', `loads ${i.spec} in the child process, which Node runs without the kit: take its types alone (import type)`);
        if (onThePage.has(f) && (i.spec.startsWith('node:') || /^@fleet\/plugin-kit(?!\/web$)/.test(i.spec))) add(f, i.line, 'page', `loads ${i.spec} in the browser: import only its types, or move what needs it to src/hub/`);
        if (here !== 'adapter' && !onThePage.has(f) && i.spec.startsWith('node:') && !PURE.has(i.spec)) add(f, i.line, 'isolation', `imports ${i.spec}: a plugin reaches the world through its context, or in src/adapter/`);
      }
      if (here === 'adapter') continue;
      const uses = readUses(f, repo.files[f], new Set([...WORLD.keys(), ...BROWSER.keys()]));
      for (const u of uses.names) {
        if (here !== 'web' && WORLD.has(u.name)) add(f, u.line, 'isolation', `uses ${u.name}, ${WORLD.get(u.name)}`);
        else if (onThePage.has(f) && BROWSER.has(u.name)) add(f, u.line, 'page', `uses ${u.name}, ${BROWSER.get(u.name)}`);
      }
      if (here !== 'web' && !/\.[jt]sx$/.test(f)) continue;
      for (const w of uses.writes) if ([w.name, `${w.on}.${w.name}`].some((n) => ADDRESSES.has(n.toLowerCase()))) add(f, w.line, 'address', `writes ${w.name}: ${THROUGH_ACT}`);
      for (const w of [...uses.writes, ...uses.calls]) if (MARKUP.has(w.name.toLowerCase())) add(f, w.line, 'address', `writes markup (${w.name}): what others wrote is drawn as text`);
      for (const s of uses.strings) if (ADDRESS.test(s.text)) add(f, s.line, 'address', `has an address in a string: ${THROUGH_ACT}`);
    }
  }
  return out;
}

export function pluginSelftest(t) {
  const H = '// A file.\n';
  const pkg = (web = false) => ({ name: '@fleet/plugin-xyz', exports: { '.': './src/index.ts', './hub': './src/hub/index.ts', ...(web ? { './web': './src/web/index.ts' } : {}) } });
  const repo = (files = {}, over = {}) => ({
    packages: { 'plugin-xyz': pkg(over.web), 'plugin-kit': { exports: { '.': './src/index.ts' } } },
    files: { [HUB_REGISTRY]: `${H}import x from '@fleet/plugin-xyz/hub';\n`, [WEB_REGISTRY]: H, 'packages/plugin-xyz/src/index.ts': H, 'packages/plugin-xyz/src/hub/index.ts': `${H}import { m } from '../index.ts';\n`, ...files },
    styles: over.styles, readmes: { 'plugin-xyz': over.readme ?? '' },
  });
  const rules = (r) => pluginFindings(r).map((f) => f.rule);
  PACKAGES['plugin-xyz'] = { level: 2, kind: 'plugin' };
  try { t(rules(repo({ [HUB_REGISTRY]: H })).includes('wired'), 'G-PLUGIN holds a plugin by its name, also one listed in fca-map.mjs by mistake'); } finally { delete PACKAGES['plugin-xyz']; }
  t(!isPlugin('plugin-kit') && isPlugin('plugin-xyz'), 'G-PLUGIN leaves the kit aside');
  const hub = (code) => repo({ 'packages/plugin-xyz/src/hub/a.ts': `${H}${code}\n` });
  t(pluginFindings(repo()).length === 0, 'G-PLUGIN accepts a whole plugin, and asks nothing of the kit');
  t(rules(repo({ [HUB_REGISTRY]: H })).includes('wired'), 'G-PLUGIN [wired] refuses a plugin the hub\'s registry does not name');
  t(rules(repo({}, { web: true })).includes('wired'), 'G-PLUGIN [wired] refuses a page half the page\'s registry does not name');
  t(!rules(repo({ [WEB_REGISTRY]: `${H}import { faces } from '@fleet/plugin-xyz/web';\n`, 'packages/plugin-xyz/src/web/index.ts': H }, { web: true })).length, 'G-PLUGIN accepts a wired page half');
  const extra = repo(); extra.packages['plugin-xyz'].exports['./inside'] = './src/hub/a.ts';
  t(rules(extra).includes('shape'), 'G-PLUGIN [shape] refuses a fourth door');
  t(rules(repo({ 'packages/plugin-xyz/src/hub/a.ts': `${H}import '../web/b.tsx';\n`, 'packages/plugin-xyz/src/web/b.tsx': H })).includes('halves'), 'G-PLUGIN [halves] refuses a hub half importing the page half');
  t(rules(repo({ 'packages/plugin-xyz/src/web/b.tsx': `${H}import type { A } from '../hub/index.ts';\n` })).includes('halves'), 'G-PLUGIN [halves] refuses the page half importing the hub half, types included');
  t(rules(hub('const t = process.env.TOKEN;')).includes('isolation'), 'G-PLUGIN [isolation] refuses the environment');
  t(rules(hub('const r = await fetch(url);')).includes('isolation') && rules(hub('const get = globalThis.fetch;')).includes('isolation'), 'G-PLUGIN [isolation] refuses the global fetch, called or handed on');
  t(!rules(hub('const r = await ctx.fetch(url); // fetch(x)\nconst s = "fetch(x) process.env.A";')).length, 'G-PLUGIN [isolation] accepts ctx.fetch, and words in comments and strings');
  t(rules(hub('const s = `${process.env.A}`;')).includes('isolation'), 'G-PLUGIN [isolation] reads inside a template');
  for (const n of 'process fetch XMLHttpRequest setTimeout setInterval setImmediate AbortSignal.timeout queueMicrotask MessageChannel BroadcastChannel console WebSocket EventSource Worker eval Function'.split(' ')) t(rules(hub(`global.${n}(x);`)).join() === 'isolation', `G-PLUGIN [isolation] refuses ${n}, under the runtime's other name too`);
  t(rules(hub('const g = globalThis; g.fetch(u);')).join() === 'isolation', 'G-PLUGIN [isolation] refuses the runtime handed on whole');
  t(rules(repo({ 'packages/plugin-xyz/more/a.ts': `${H}process.env.A;\n` })).join() === 'isolation', 'G-PLUGIN [isolation] holds what a plugin has outside src/ to the same');
  t(rules(hub("import fs from 'node:fs';")).includes('isolation'), 'G-PLUGIN [isolation] refuses the disk');
  t(!rules(hub("import crypto from 'node:crypto';")).length, 'G-PLUGIN [isolation] accepts a built-in that only computes');

  const named = { readme: '## Ports\nA child process (src/adapter/).\n' };
  const adapter = (code, more = {}) => repo({ 'packages/plugin-xyz/src/adapter/child.ts': `${H}${code}\n`, 'packages/plugin-xyz/src/wire.ts': H, ...more }, named);
  const fork = "import { fork } from 'node:child_process';\nimport lib from 'a-library';\nimport type { Said } from '../wire.ts';\nprocess.on('message', lib); setTimeout(lib, 1);";
  t(rules(repo({ 'packages/plugin-xyz/src/adapter/child.ts': H })).includes('isolation'), 'G-PLUGIN [isolation] refuses an adapter the README does not name');
  t(!rules(adapter(fork, { 'packages/plugin-xyz/src/hub/a.ts': `${H}ctx.child(new URL('../adapter/child.ts', import.meta.url), on);\n` })).length, 'G-PLUGIN accepts a named adapter with Node, its library and the shared types, and a hub half that names its file');
  t(["import { a } from '../adapter/child.ts';", "import type { A } from '../adapter/child.ts';", "await import('../adapter/child.ts');", "export * from '../adapter/child.ts';", "import { a } from '../adapter';"].every((c) => rules(adapter(fork, { 'packages/plugin-xyz/src/hub/a.ts': `${H}${c}\n` })).join() === 'halves'), 'G-PLUGIN [halves] refuses a hub half that imports its adapter, types included');
  t(rules(adapter(fork, { 'packages/plugin-xyz/src/wire.ts': `${H}new URL('./adapter/child.ts', import.meta.url);\n` })).join() === 'halves', 'G-PLUGIN [halves] lets the hub half alone name the adapter\'s file');
  t(rules(adapter("import type { A } from '../hub/index.ts';")).join() === 'halves', 'G-PLUGIN [halves] refuses an adapter importing the hub half');
  t(["import { z } from '@fleet/plugin-kit';", "import { Tone } from '@fleet/protocol';", "import { FromDevice } from '../wire.ts';", "import { type Said } from '../wire.ts';"].every((c) => rules(adapter(c)).join() === 'adapter'), 'G-PLUGIN [adapter] refuses an adapter that loads the kit, the contract or the shared file instead of their types');
  t(!rules(adapter("import type { z } from '@fleet/plugin-kit';")).length, 'G-PLUGIN [adapter] accepts the kit\'s types');

  const face = (code, over) => rules(repo({ 'packages/plugin-xyz/src/web/b.tsx': `${H}${code}\n` }, over)).join();
  t(rules(repo({ 'packages/plugin-xyz/src/web/b.tsx': `${H}import { z } from '../shape.ts';\n`, 'packages/plugin-xyz/src/shape.ts': `${H}import { z } from '@fleet/plugin-kit';\n` })).includes('page'), 'G-PLUGIN [page] follows what the page half loads');
  t(!rules(repo({ 'packages/plugin-xyz/src/web/b.tsx': `${H}import type { Z } from '../shape.ts';\n`, 'packages/plugin-xyz/src/shape.ts': `${H}import { z } from '@fleet/plugin-kit';\n` })).length, 'G-PLUGIN [page] accepts a face that takes only types from a file that loads the kit');
  t(face("import { tally } from '@fleet/plugin-kit/chat';") === 'page' && face("import { x } from '@fleet/plugin-kit/web';") === '', 'G-PLUGIN [page] refuses each door of the kit but its ./web');
  for (const n of ('fetch XMLHttpRequest WebSocket EventSource WebTransport RTCPeerConnection Worker SharedWorker navigator.sendBeacon navigator.serviceWorker localStorage sessionStorage indexedDB caches cookieStore '
    + 'document.cookie navigator.storage location document.location history navigation open document.write document.writeln document.body document.head document.documentElement document.querySelector document.querySelectorAll '
    + 'document.getElementById addEventListener document.addEventListener document.onkeydown setInterval console eval Function').split(' ')) t(face(`window.${n}(x);`) === 'page', `G-PLUGIN [page] refuses ${n} in a face`);
  for (const c of ['fetch(u);', 'document.cookie = v;', 'const at = location.hash;', 'top.location = u;', 'const { location } = window;', 'const w = window; w.open(u);']) t(face(c) === 'page', `G-PLUGIN [page] refuses «${c}» in a face`);
  t(rules(repo({ 'packages/plugin-xyz/src/web/b.tsx': `${H}import { day } from '../day.ts';\n`, 'packages/plugin-xyz/src/day.ts': `${H}export const day = localStorage.day;\n` })).join() === 'page', 'G-PLUGIN [page] holds what the face loads to the same');
  for (const n of 'href xlinkHref xlink:href src srcSet srcDoc formAction poster'.split(' ')) t(face(`const a = <a ${n}={u} />;`) === 'address', `G-PLUGIN [address] refuses ${n}= in a face`);
  for (const c of ['const a = <form action={u} />;', 'const a = <object data={u} />;', 'const a = <meta httpEquiv="refresh" content={u} />;', "const a = createElement('a', { href: u });", 'el.src = u;', 'el.href ??= u;', "el.setAttribute('href', u);", 'el.srcdoc = w;', "const to = 'javascript:go()';", "const a = <i style={{ background: 'url(//cdn.example/x.png)' }} />;", 'const a = <i style={{ background: `url(${i.picture})` }} />;', "const to = `https://${host}/x`;"]) t(face(c) === 'address', `G-PLUGIN [address] refuses «${c}» in a face`);
  for (const c of ['const a = <p dangerouslySetInnerHTML={{ __html: w }} />;', 'el.innerHTML += w;', 'el.outerHTML = w;', "el.insertAdjacentHTML('beforeend', w);", 'el.setHTMLUnsafe(w);', 'range.createContextualFragment(w);']) t(face(c) === 'address', `G-PLUGIN [address] refuses «${c}» in a face`);
  t(rules(repo({ 'packages/plugin-xyz/src/web/b.tsx': `${H}import { Link } from '../link.tsx';\n`, 'packages/plugin-xyz/src/link.tsx': `${H}export const Link = (p) => <a href={p.to}>x</a>;\n` })).join() === 'address', 'G-PLUGIN [address] holds what draws beside the manifest to the same');
  t(!rules(repo({ 'packages/plugin-xyz/src/index.ts': `${H}export const manifest = { link: { href: 'https://docs.example/' } };\n` })).length, 'G-PLUGIN [address] leaves the manifest its links');
  t(face('const r = useRef(null); r.current?.addEventListener("keydown", f); r.current?.querySelector("i"); setTimeout(f, 1);') === '', 'G-PLUGIN [page] accepts a face that listens on what it draws, and one short wait');
  const style = (css) => pluginFindings(repo({}, { styles: { 'packages/plugin-xyz/src/web/b.css': css } })).map((f) => `${f.rule}:${f.line}`).join();
  for (const css of ['@import "https://cdn.example/x.css";', '.xyz-i { background: url(//cdn.example/a.png) }', ".xyz-i { background: image-set('//cdn.example/a.png' 1x) }", '.xyz-i { background: url(/api/x) }']) t(style(`/* A\n face. */\n${css}\n`) === 'address:3', `G-PLUGIN [address] refuses «${css}» in a stylesheet`);
  t(style('/* https://docs.example\n url(https://x.example) */ @import "./c.css";\n.xyz-i { mask: url(#m); background: url(./a.png); cursor: url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\'/%3E") }') === '', 'G-PLUGIN [address] accepts a stylesheet\'s own files, and an address in its comments');
  for (const css of ['body { margin: 0 }', '* { color: red }', ':root { --x: 1 }', '.mc-card { display: none }', '.xyz-a, .mc-zone { color: red }', 'body:has(.xyz-a) i { color: red }', '@media (width > 1px) { .mc-card { color: red } }', '@keyframes spin { to { opacity: 0 } }', '@font-face { font-family: X }', '.xy-a { color: red }', '.other-a { color: red }']) t(style(`\n${css}`) === 'style:2', `G-PLUGIN [style] refuses «${css}»`);
  t(style('/* body {} */\n.xyz-face { --x: "}"; }\n.xyz-a:is(.b, i) > span, .xyz-c [style*="{"] { animation: xyz-in 1s; }\n@media (width > 1px) { @container (height > 1px) { .xyz-a { color: red } } }\n@keyframes xyz-in { from { opacity: 0 } 50% { opacity: 1 } }') === '', 'G-PLUGIN [style] accepts rules and an animation under the plugin\'s own prefix');
  t(face("// https://docs.example, fetch(x)\nconst [open, setOpen] = useState(false); const { location } = event;\nconst a = <button type=\"button\" title={location} style={{ fill: 'url(#g)', mask: `url(#${id})`, cursor: 'url(data:image/png;base64,AA)' }} onClick={() => { setOpen(!open); props.act('join', item); }}>{action.href ? 'Open' : 'Don\\'t fetch(x)'}</button>;\nconst s = <svg xmlns=\"http://www.w3.org/2000/svg\" />; document.title; window.innerWidth; typeof window; el.setAttribute('aria-label', t); const b = <Row action={a} data={d} />;") === '', 'G-PLUGIN accepts a face with state of its own, a meeting\'s location, a link it only reads, and act');
  t(rules(hub("import { fakeHost } from '@fleet/plugin-kit/testing';")).includes('testing'), 'G-PLUGIN [testing] refuses the test support in source');
}

/** The gate over this checkout. */
export async function gPlugin(files) {
  const { read } = await import('./checkout.mjs');
  const repo = { packages: {}, files: {}, styles: {}, readmes: {} };
  for (const rel of files) {
    const m = /^packages\/([^/]+)\/(package\.json|README\.md)$/.exec(rel);
    if (m?.[2] === 'package.json') { try { repo.packages[m[1]] = JSON.parse(read(rel)); } catch { repo.packages[m[1]] = null; } }
    if (m?.[2] === 'README.md') repo.readmes[m[1]] = read(rel);
    if (/^packages\//.test(rel) && SOURCE.test(rel) && !UNSCANNED.test(rel)) repo.files[rel] = read(rel);
    if (/^packages\/plugin-[^/]+\/.*\.css$/.test(rel)) repo.styles[rel] = read(rel);
  }
  return pluginFindings(repo).map((f) => `${f.file}${f.line ? `:${f.line}` : ''} [${f.rule}] ${f.message}`);
}

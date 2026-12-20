// A plugin's own process (ADR-017 §5), for a library that holds a socket: a file of its src/adapter/, run by this Node
// with none of the hub's environment and Node's own permission model on: it may read the code of this release and reach the
// network, and no other file, write nothing and start no process. That holds what a library does by mistake. It is no wall
// against a hostile one: it reaches whatever listens on this computer, the hub's own door included, and may signal the hub,
// so the pinned, reviewed version is the guard (ADR-017 §5). What it prints is dropped. In a test fleet it never runs: the stand-in speaks for it (FLEET_PLUGIN_UPSTREAM).
import { fork } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Child, PluginContext } from '@fleet/plugin-kit';
import { UPSTREAM_HEADER } from './reach.ts';

type On = Parameters<PluginContext['child']>[1];
/** The OS basics and a proxy's address: never a token, a key or a setting of Fleet's. */
const CHILD_ENV = /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|SYSTEMDRIVE|TEMP|TMP|TMPDIR|LANG|LC_[A-Z]+|TZ|HTTPS?_PROXY|NO_PROXY|NODE_EXTRA_CA_CERTS)$/i;
const KILL_MS = 3000;

export function bareEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([k]) => CHILD_ENV.test(k)));
}

/** The folder whose node_modules a file's packages come from: the release's, or the checkout's. */
function releaseRoot(file: string): string {
  for (let dir = path.dirname(file); path.dirname(dir) !== dir; dir = path.dirname(dir)) if (fs.existsSync(path.join(dir, 'node_modules')) && fs.existsSync(path.join(dir, 'packages'))) return fs.realpathSync(dir);
  throw new Error('a plugin outside a release');
}

/** Node's flags for it: what it may read, and the network where this Node asks for a leave to use it. */
export function childFlags(root: string, has: (flag: string) => boolean = (f) => process.allowedNodeEnvironmentFlags.has(f)): string[] {
  const read = ['packages', 'node_modules', 'package.json'].map((p) => `--allow-fs-read=${path.join(root, p)}`);
  return ['--permission', ...read, ...(has('--allow-net') ? ['--allow-net'] : []), '--disable-warning=ExperimentalWarning', '--disable-warning=SecurityWarning'];
}

/**
 * Node opens its debugger to anyone on this computer when it gets SIGUSR1, and a child under the permission model may still
 * signal: with a listener of our own it does not. (Windows has no such signal; the owner's hub runs on Linux.)
 */
let guarded = process.platform === 'win32';
function noDebugger(): void { if (!guarded) process.on('SIGUSR1', () => undefined); guarded = true; }

export function runChild(entry: URL, on: On, log: (line: string) => void): Child {
  const file = fileURLToPath(entry);
  const root = releaseRoot(file);
  let over = false;
  noDebugger();
  // Its output is ignored, never logged: a library prints what it is sent.
  const c = fork(fs.realpathSync(file), [], { execArgv: childFlags(root), env: bareEnv(process.env), stdio: ['ignore', 'ignore', 'ignore', 'ipc'], cwd: root });
  const end = (why: string) => {
    if (over) return;
    over = true;
    log(`its process ended (${why})`);
    on.exit();
  };
  // What it says is the plugin's to make sense of; what it cannot costs this process, never the hub.
  c.on('message', (m) => { if (over) return; try { on.message(m); } catch { end('what it said could not be taken'); stop(); } });
  c.on('exit', (code, signal) => end(signal ?? `exit ${code}`));
  c.on('error', () => end('it could not be used'));
  const stop = () => {
    if (c.connected) c.disconnect();
    c.kill();
    const hard = setTimeout(() => c.kill('SIGKILL'), KILL_MS);
    hard.unref();
    c.once('exit', () => clearTimeout(hard));
  };
  return {
    send: (m) => { if (!over && c.connected) c.send(m as object, () => undefined); },
    kill: () => {
      if (over) return;
      over = true; // its exit was asked for: nothing more is said of it
      stop();
    },
  };
}

/** The stand-in's child: what it says arrives as lines of JSON, what the plugin sends is posted to it. */
export function standInChild(entry: URL, on: On, upstream: string): Child {
  const gone = new AbortController();
  let over = false;
  const name = entry.pathname.split('/').slice(-4).join('/'); // plugin-x/src/adapter/file.ts
  const id = Math.random().toString(36).slice(2);
  const at = (what: string) => `${upstream.replace(/\/$/, '')}/${what}?id=${id}`;
  const headers = { [UPSTREAM_HEADER]: `child:${name}` };
  void (async () => {
    try {
      const res = await fetch(at('child'), { headers, signal: gone.signal });
      let left = '';
      for await (const part of res.body!.pipeThrough(new TextDecoderStream())) {
        const lines = (left + part).split('\n');
        left = lines.pop()!;
        for (const l of lines) if (l.trim()) on.message(JSON.parse(l));
      }
    } catch { /* it went away */ }
    // What the plugin said before that is on its way still, and arrives.
    if (!over) { over = true; on.exit(); }
  })();
  return {
    send: (m) => { if (!over) void fetch(at('child/said'), { method: 'POST', headers, body: JSON.stringify(m), signal: gone.signal }).catch(() => undefined); },
    kill: () => { over = true; gone.abort(); },
  };
}

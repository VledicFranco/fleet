// On Windows each terminal has node-pty's native part to itself for as long as its process runs (N-14). conpty.node 1.1.0 keeps all its
// terminals in one list without a lock: a thread of each takes it out when its process has ended (conpty.cc, remove_pty_baton), and a start,
// a new size and a close look it up. Two ends in one moment crashed the whole node, or one of them was never told: seen with two terminals,
// and with eight at nearly every try. A copy of the file is a library of its own to Windows, with a list of its own, in which only one thread
// ever takes something out. Left open: a new size or a close in the very moment that terminal's own process ends reads the one entry while it is
// taken out (2.9 million sizes over 880 such ends crashed nothing). node-pty has the lock from 1.2.0-beta.13 on (microsoft/node-pty#922): with a
// stable version that has it, this file can go.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

/** What node-pty's own code calls of its native part. `pty` is the number `startProcess` gave the terminal. */
export interface Native {
  startProcess(...a: unknown[]): { pty: number };
  /** Starts the process. `ended` is called once its thread has taken the terminal out of the list. */
  connect(pty: number, commandLine: string, cwd: string, env: string[], dll: boolean, ended: (code: number) => void): { pid: number };
  resize(pty: number, ...a: unknown[]): void;
  clear(pty: number, ...a: unknown[]): void;
  kill(pty: number, ...a: unknown[]): void;
}

/** A native part that gives each terminal the first of `copy(0)`, `copy(1)`, … that no running one has. The terminals get numbers of its own: each copy counts from 1. */
export function oneEach(copy: (n: number) => Native): Native {
  const running = new Map<number, { n: number; native: Native; pty: number }>();
  let last = 0;
  /** One whose process has ended is in no list any more, and its copy can be another's by now: nothing is asked of it. */
  const ask = (what: 'resize' | 'clear' | 'kill') => (id: number, ...a: unknown[]) => { const t = running.get(id); t?.native[what](t.pty, ...a); };
  return {
    startProcess(...a) {
      const taken = new Set([...running.values()].map((t) => t.n));
      let n = 0;
      while (taken.has(n)) n++;
      const native = copy(n), started = native.startProcess(...a);
      running.set(++last, { n, native, pty: started.pty });
      return { ...started, pty: last };
    },
    connect(id, commandLine, cwd, env, dll, ended) {
      const { native, pty } = running.get(id)!;
      try {
        return native.connect(pty, commandLine, cwd, env, dll, (code) => { running.delete(id); ended(code); });
      } catch (e) { running.delete(id); throw e; } // no process, so no thread either
    },
    resize: ask('resize'), clear: ask('clear'), kill: ask('kill'),
  };
}

/** The `n`th copy of `file`, made beside it where it is missing or not the same: `conpty.node`, `conpty.1.node`, … The next start finds them there. */
export function copyOf(file: string, n: number): string {
  if (n === 0) return file;
  const named = (x: string) => file.replace(/\.node$/, `.${x}.node`), copy = named(`${n}`), mine = named(`${n}-${process.pid}`);
  const same = () => { try { return fs.readFileSync(copy).equals(fs.readFileSync(file)); } catch { return false; } };
  if (same()) return copy;
  // Whole under its own name first: another node or test on this computer can be making it too.
  fs.copyFileSync(file, mine);
  try { fs.renameSync(mine, copy); } catch (e) { fs.rmSync(mine, { force: true }); if (!same()) throw e; }
  return copy;
}

/** Loads this very file: node-pty finds a copy by its name, in build/Release and build/Debug first, where another of that name was compared with nothing. */
function loaded(file: string): Native {
  const module = { exports: {} as Native };
  process.dlopen(module, path.toNamespacedPath(file));
  return module.exports;
}

/** From here on node-pty gives each terminal a copy. To be called before the first one: node-pty loads its native part once. */
export function nativeForEach(): void {
  const utils = require('node-pty/lib/utils.js') as { loadNativeModule(name: string): { dir: string; module: Native } };
  const load = utils.loadNativeModule;
  utils.loadNativeModule = (name) => {
    const found = load(name);
    if (name !== 'conpty') return found;
    const file = path.join(path.dirname(require.resolve('node-pty/lib/utils.js')), found.dir, 'conpty.node'), copies = [found.module];
    return { ...found, module: oneEach((n) => copies[n] ??= loaded(copyOf(file, n))) };
  };
}

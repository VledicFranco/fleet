// PTY port + node-pty adapter. The rest of the system depends on PtySpawner, never on node-pty.
import pty from 'node-pty';
import { processTable, terminateTree, treeOf, type ProcInfo } from './proctree.ts';
import { windowsCommandLine } from './winargs.ts';
import { stopTurn, windowsKill } from './winkill.ts';

export interface PtyOptions {
  file: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  cols: number;
  rows: number;
}

export interface PtyExit { exitCode: number; signal?: number }

export interface PtyProcess {
  readonly pid: number;
  /** Set once the process has exited. */
  readonly exit: PtyExit | null;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  /** SIGHUP asks, as a closing terminal does; SIGKILL ends it at once. Windows has no other signals (winkill.ts). */
  kill(signal?: string): void;
  onData(cb: (data: string) => void): () => void;
  onExit(cb: (e: PtyExit) => void): () => void;
}

export type PtySpawner = (opts: PtyOptions) => PtyProcess;

/**
 * What node-pty gets as args. On Windows the command line is ours (winargs.ts), never node-pty's quoting: free text
 * (a session name, a system prompt) must stay one argument; node-pty passes a string through as it is.
 */
export function ptyArgs(args: string[], platform: NodeJS.Platform = process.platform): string[] | string {
  // No arguments: the list, so node-pty quotes the program path itself (an empty string would leave a spaced path bare).
  return platform === 'win32' && args.length > 0 ? windowsCommandLine(args) : args;
}

export const nodePtySpawner: PtySpawner = (o) => {
  const p = pty.spawn(o.file, ptyArgs(o.args), { name: 'xterm-256color', cols: o.cols, rows: o.rows, cwd: o.cwd, env: o.env });
  let exit: PtyExit | null = null;
  p.onExit((e) => { exit = { exitCode: e.exitCode, signal: e.signal }; });
  let closing = false; // Windows only: the console is closed, the process may still be exiting
  const alive = () => exit === null;
  const kill = process.platform === 'win32' ? windowsKill(p, () => { closing = true; }) : (s?: string) => p.kill(s);
  return {
    pid: p.pid,
    get exit() { return exit; },
    write: (d) => { if (alive() && !closing) { try { p.write(d); } catch { /* closing */ } } },
    resize: (c, r) => { if (alive() && !closing) { try { p.resize(c, r); } catch { /* closing */ } } },
    kill: (s) => { if (alive()) { try { kill(s); } catch { /* already gone */ } } },
    onData: (cb) => { const d = p.onData(cb); return () => d.dispose(); },
    onExit: (cb) => { const d = p.onExit(cb); return () => d.dispose(); },
  };
};

/** Resolves with the exit, or null if the process has not exited within ms. */
function waitExit(p: PtyProcess, ms: number): Promise<PtyExit | null> {
  if (p.exit) return Promise.resolve(p.exit);
  return new Promise((resolve) => {
    const off = p.onExit((e) => { clearTimeout(t); off(); resolve(e); });
    const t = setTimeout(() => { off(); resolve(p.exit); }, ms);
  });
}

/**
 * Graceful stop: SIGHUP (what a closing terminal sends), wait, then SIGKILL. Claude Code takes ~2s to exit
 * after SIGHUP because it runs SessionEnd hooks (spike finding). Then everything the process started is
 * ended too: its process group and every descendant seen before the stop (MCP servers, tool shells and
 * background jobs, including ones that moved to their own process group), SIGTERM then SIGKILL.
 * On Windows the SIGHUP closes the console, stops take turns (winkill.ts), and a process outside the console is not
 * ended (proctree.ts).
 */
export async function stopPty(p: PtyProcess, graceMs = 4000): Promise<PtyExit> {
  if (process.platform === 'win32' && !p.exit) await stopTurn();
  const known = new Map<number, ProcInfo>();
  const remember = async () => { if (!p.exit) for (const x of treeOf(await processTable(), p.pid)) known.set(x.pid, x); };
  await remember();
  p.kill('SIGHUP');
  let exit = await waitExit(p, graceMs);
  if (!exit) {
    // Look again while the tree is still attached: a stop right after a start can beat the children it spawns,
    // and once the leader is gone a detached child is neither its descendant nor in its group.
    await remember();
    p.kill('SIGKILL');
    exit = await waitExit(p, 1000);
  }
  await terminateTree(p.pid, { known: [...known.values()], includeRoot: !exit, rootExited: !!exit });
  return exit ?? (await waitExit(p, 500)) ?? { exitCode: -1, signal: 9 };
}

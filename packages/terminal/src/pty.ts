// PTY port + node-pty adapter. The rest of the system depends on PtySpawner, never on node-pty.
import pty, { type IPty } from 'node-pty';
import { processTable, terminateTree, treeOf, type ProcInfo } from './proctree.ts';
import { windowsCommandLine } from './winargs.ts';
import { nativeForEach } from './winnative.ts';
import { windowsEnd, type WindowsPty } from './winstop.ts';

if (process.platform === 'win32') nativeForEach();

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
  /** On Windows SIGHUP closes its console, which asks the same of it, and any other signal ends it (winstop.ts). */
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
  const end = process.platform === 'win32' ? windowsEnd(p as unknown as WindowsPty) : signalled(p);
  const open = () => end.exit === null && !end.ending;
  return {
    pid: p.pid,
    get exit() { return end.exit; },
    write: (d) => { if (open()) { try { p.write(d); } catch { /* closing */ } } },
    resize: (c, r) => { if (open()) { try { p.resize(c, r); } catch { /* closing */ } } },
    kill: (s) => { if (end.exit === null) { try { end.kill(s); } catch { /* already gone */ } } },
    onData: (cb) => { const d = p.onData(cb); return () => d.dispose(); },
    onExit: (cb) => end.onExit(cb),
  };
};

/** Where there are signals: the process gets the one it is sent, and node-pty says when it has ended. */
function signalled(p: IPty) {
  let exit: PtyExit | null = null;
  p.onExit((e) => { exit = { exitCode: e.exitCode, signal: e.signal }; });
  return {
    get exit() { return exit; },
    ending: false,
    kill: (s?: string) => { p.kill(s); },
    onExit: (cb: (e: PtyExit) => void) => { const d = p.onExit(cb); return () => { d.dispose(); }; },
  };
}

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
 * On Windows its console is closed for the SIGHUP, which reaches what shares that console too; what left it is not
 * ended (winstop.ts, proctree.ts). Answers with the exit, or null: the process still runs.
 */
export async function stopPty(p: PtyProcess, graceMs = 4000): Promise<PtyExit | null> {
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
  return exit ?? waitExit(p, 500);
}

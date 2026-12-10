// PTY port + node-pty adapter. The rest of the system depends on PtySpawner, never on node-pty.
import pty from 'node-pty';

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
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
  onData(cb: (data: string) => void): () => void;
  onExit(cb: (e: PtyExit) => void): () => void;
}

export type PtySpawner = (opts: PtyOptions) => PtyProcess;

export const nodePtySpawner: PtySpawner = (o) => {
  const p = pty.spawn(o.file, o.args, { name: 'xterm-256color', cols: o.cols, rows: o.rows, cwd: o.cwd, env: o.env });
  let exited = false;
  p.onExit(() => { exited = true; });
  return {
    pid: p.pid,
    write: (d) => { if (!exited) p.write(d); },
    resize: (c, r) => { if (!exited) p.resize(c, r); },
    kill: (s) => { if (!exited) { try { p.kill(s); } catch { /* already gone */ } } },
    onData: (cb) => { const d = p.onData(cb); return () => d.dispose(); },
    onExit: (cb) => { const d = p.onExit(cb); return () => d.dispose(); },
  };
};

/**
 * Graceful stop: SIGHUP (what a closing terminal sends), wait, then SIGKILL.
 * Claude Code takes ~2s to exit after SIGHUP because it runs SessionEnd hooks (spike finding).
 */
export function stopPty(p: PtyProcess, graceMs = 4000): Promise<PtyExit> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (e: PtyExit) => { if (!done) { done = true; clearTimeout(t); resolve(e); } };
    p.onExit(finish);
    p.kill('SIGHUP');
    const t = setTimeout(() => { p.kill('SIGKILL'); setTimeout(() => finish({ exitCode: -1, signal: 9 }), 500); }, graceMs);
  });
}

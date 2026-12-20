// Ending a PTY's process on Windows, where node-pty's kill() throws when given a signal and, without one, ends the
// process within milliseconds (no time for Claude Code's SessionEnd hooks).
import type { IPty } from 'node-pty';

/** The part of node-pty's Windows internals used here; node-pty is pinned, and winkill.test.ts fails if it changes. */
interface WindowsPty {
  /** Runs fn now, or once the terminal is ready, after the resizes and writes queued before it. */
  _deferNoArgs(fn: () => void): void;
  _agent: {
    _useConpty: boolean;
    _useConptyDll: boolean;
    _pty: number;
    /** Set as soon as the process is dead, up to a second before node-pty reports the exit. */
    exitCode: number | undefined;
    /** ClosePseudoConsole. A second call, or a resize, on a closed console is a use after free. */
    _ptyNative: { kill(pty: number, useConptyDll: boolean): void };
    /** The thread that reads the output: only node-pty's own kill() ends it. */
    _conoutSocketWorker: { dispose(): void };
  };
}

/**
 * The `kill` of a Windows PTY. SIGHUP (the default) closes its console, which is what a closing terminal does there:
 * every process in the console gets a close event (SIGHUP in Node) and Windows ends it 5 s later if it is still
 * running. Any other signal ends the PTY's process at once and closes the console too. `onClose` runs first: after it
 * the caller must not write to or resize the terminal.
 */
export function windowsKill(p: IPty, onClose: () => void): (signal?: string) => void {
  const { _agent: agent } = p as unknown as WindowsPty;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    onClose();
    // The old winpty backend (Windows before 1903) has no console to close: node-pty's own kill, at once.
    if (!agent._useConpty) { p.kill(); return; }
    p.onExit(() => agent._conoutSocketWorker.dispose());
    (p as unknown as WindowsPty)._deferNoArgs(() => agent._ptyNative.kill(agent._pty, agent._useConptyDll));
  };
  return (signal = 'SIGHUP') => {
    // Dead, its exit not reported yet: its pid may already be someone else's.
    if (agent.exitCode !== undefined) return;
    if (signal !== 'SIGHUP') { try { process.kill(p.pid, 'SIGKILL'); } catch { /* already gone */ } }
    close();
  };
}

// Process-tree cleanup. What a session's `claude` started (MCP servers, tool shells, hook relays,
// background jobs) must not outlive it. Uses `ps` (macOS, Linux); on Windows these helpers do nothing.
import { execFile } from 'node:child_process';

/** Where a process stands: itself, its parent and its process group. */
export interface ProcPlace { pid: number; ppid: number; pgid: number }
export interface ProcInfo extends ProcPlace { command: string }

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Every process on the machine (pid, parent, process group, full command line). Empty if `ps` fails. */
export function processTable(): Promise<Map<number, ProcInfo>> {
  if (process.platform === 'win32') return Promise.resolve(new Map());
  return new Promise((resolve) => {
    execFile('ps', ['-A', '-ww', '-o', 'pid=,ppid=,pgid=,command='], { maxBuffer: 32 << 20, timeout: 5000 }, (err, stdout) => {
      const table = new Map<number, ProcInfo>();
      if (!err) {
        for (const line of String(stdout).split('\n')) {
          const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line);
          if (m) table.set(Number(m[1]), { pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), command: m[4] });
        }
      }
      resolve(table);
    });
  });
}

/** All descendants of `root` (children, grandchildren, ...), whatever process group they moved to. */
export function descendantsOf(table: Map<number, ProcInfo>, root: number): ProcInfo[] {
  const children = new Map<number, ProcInfo[]>();
  for (const p of table.values()) {
    const list = children.get(p.ppid);
    if (list) list.push(p); else children.set(p.ppid, [p]);
  }
  const out: ProcInfo[] = [];
  const seen = new Set([root]);
  const stack = [root];
  while (stack.length) {
    for (const c of children.get(stack.pop()!) ?? []) {
      if (seen.has(c.pid)) continue;
      seen.add(c.pid);
      out.push(c);
      stack.push(c.pid);
    }
  }
  return out;
}

export function isAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** Full command line of a live process, or null. */
export async function commandOf(pid: number): Promise<string | null> {
  return (await processTable()).get(pid)?.command ?? null;
}

const signal = (pid: number, sig: NodeJS.Signals) => { try { process.kill(pid, sig); } catch { /* gone */ } };

export interface TerminateOptions {
  /** Also signal the root itself (it is a process we did not spawn, or it ignored the PTY's SIGHUP). */
  includeRoot?: boolean;
  /** First signal (default SIGTERM); survivors get SIGKILL after graceMs. */
  firstSignal?: NodeJS.Signals;
  graceMs?: number;
  /** Descendants seen earlier (before the root exited and they were re-parented away from it). */
  known?: ProcInfo[];
  /**
   * The root is known to have exited (and been reaped): its pid may already belong to someone else, so only its
   * process group (a pgid is not reused while the group has members) and `known` are targeted, never "children
   * of rootPid" (a real orphan is re-parented, so anything still listed under that pid is a stranger's).
   */
  rootExited?: boolean;
}

/** Pids that must never be signalled: this process, its ancestors and anything in its process group. */
function guardOf(table: Map<number, ProcInfo>): (p: ProcInfo | undefined) => p is ProcInfo {
  const protectedPids = new Set<number>();
  for (let p: ProcInfo | undefined = table.get(process.pid); p && !protectedPids.has(p.pid); p = table.get(p.ppid)) protectedPids.add(p.pid);
  const ownGroup = table.get(process.pid)?.pgid ?? -1;
  return (p): p is ProcInfo => !!p && p.pid > 1 && !protectedPids.has(p.pid) && p.pgid !== ownGroup;
}

/** Remembered processes that still run: same pid AND same command line (a recycled pid is never hit). */
function stillRunning(table: Map<number, ProcInfo>, known: ProcInfo[]): ProcInfo[] {
  return known.map((k) => table.get(k.pid)).filter((cur, i): cur is ProcInfo => !!cur && cur.command === known[i].command);
}

async function signalAndWait(targets: Set<number>, group: number | null, first: NodeJS.Signals, graceMs: number): Promise<number[]> {
  if (!targets.size) return [];
  if (group) signal(-group, first);
  for (const pid of targets) signal(pid, first);
  const deadline = Date.now() + graceMs;
  while (Date.now() < deadline && [...targets].some(isAlive)) await sleep(50);
  const survivors = [...targets].filter(isAlive);
  if (survivors.length) {
    if (group) signal(-group, 'SIGKILL');
    for (const pid of survivors) signal(pid, 'SIGKILL');
    const killDeadline = Date.now() + 1000;
    while (Date.now() < killDeadline && survivors.some(isAlive)) await sleep(25);
  }
  return [...targets];
}

/**
 * Ends what is left of the process tree rooted at `rootPid`: the root's process group (a PTY child leads its
 * own), its current descendants, and `known` descendants seen earlier. Never touches this process, its
 * ancestors or its process group. Resolves with the pids it signalled once they are gone (or SIGKILLed).
 * Only call it for a root whose identity is certain (our own child, or a pid whose command was checked).
 */
export async function terminateTree(rootPid: number, opts: TerminateOptions = {}): Promise<number[]> {
  if (process.platform === 'win32' || rootPid <= 1) return [];
  const table = await processTable();
  const ok = guardOf(table);
  const targets = new Set<number>();
  const add = (p: ProcInfo | undefined) => { if (ok(p)) targets.add(p.pid); };
  if (opts.includeRoot && !opts.rootExited) add(table.get(rootPid));
  if (!opts.rootExited) for (const p of descendantsOf(table, rootPid)) add(p);
  for (const p of table.values()) if (p.pgid === rootPid && p.pid !== rootPid) add(p);
  for (const p of stillRunning(table, opts.known ?? [])) add(p);
  const ownGroup = table.get(process.pid)?.pgid ?? -1;
  const group = rootPid !== ownGroup && [...table.values()].some((p) => p.pgid === rootPid) ? rootPid : null;
  return signalAndWait(targets, group, opts.firstSignal ?? 'SIGTERM', opts.graceMs ?? 1000);
}

/**
 * Ends remembered processes whose parent is gone (a crash stranded them): only those whose pid still runs
 * the exact command line that was recorded. SIGTERM, then SIGKILL after graceMs.
 */
export async function terminateKnown(known: ProcInfo[], opts: { graceMs?: number } = {}): Promise<number[]> {
  if (process.platform === 'win32' || !known.length) return [];
  const table = await processTable();
  const ok = guardOf(table);
  return signalAndWait(new Set(stillRunning(table, known).filter(ok).map((p) => p.pid)), null, 'SIGTERM', opts.graceMs ?? 1000);
}

/** What a running process has started so far: its descendants plus the other members of its process group. */
export function treeOf(table: Map<number, ProcInfo>, rootPid: number): ProcInfo[] {
  const out = new Map(descendantsOf(table, rootPid).map((p) => [p.pid, p]));
  for (const p of table.values()) if (p.pgid === rootPid && p.pid !== rootPid) out.set(p.pid, p);
  return [...out.values()];
}

/**
 * The processes of several owners at once, each from its roots: those, all they started, and the rest of any process
 * group one of these leads. The table is gone through once, however many owners and roots there are; a process goes to
 * the first owner that reaches it.
 */
export function treesOf<P extends ProcPlace>(table: Map<number, P>, owners: Iterable<{ id: string; roots: Iterable<number> }>): Map<string, P[]> {
  const under = new Map<number, P[]>();
  const put = (pid: number, p: P) => { const list = under.get(pid); if (list) list.push(p); else under.set(pid, [p]); };
  for (const p of table.values()) {
    put(p.ppid, p);
    if (p.pgid && p.pgid !== p.pid) put(p.pgid, p); // 0: Windows, which has no groups
  }
  const out = new Map<string, P[]>();
  const taken = new Set<number>();
  for (const { id, roots } of owners) {
    const own: P[] = [];
    const take = (p: P | undefined) => { if (p && !taken.has(p.pid)) { taken.add(p.pid); own.push(p); } };
    for (const pid of roots) take(table.get(pid));
    for (const p of own) for (const next of under.get(p.pid) ?? []) take(next); // `own` grows as it is walked
    out.set(id, own);
  }
  return out;
}

// Leftover processes (RFC O-7). After a crash or SIGKILL of the previous daemon, before anything resumes: a claude
// still running from the last run (it ignored the hangup, or is still shutting down) is ended with its tree if its
// command line still names its session id (pids get reused); what procs.json remembers is ended only where the same
// pid still runs the same command line. While the node runs, what each claude started is re-recorded soon after a
// state change and every 30 s, so the next start can do this.
import type { SessionInfo } from '@fleet/protocol';
import { processTable, terminateKnown, terminateTree, treeOf, isAlive, type ProcInfo } from '@fleet/terminal';
import type { ManagedSession } from '../session/index.ts';
import { readProcs, writeProcs, type PersistedSession, type ProcRegistry } from '../store/index.ts';

export interface ProcWatchHost {
  running(): ManagedSession[];
  shuttingDown(): boolean;
  /** Only the daemon holding the data dir's lock writes procs.json. */
  mayWrite(): boolean;
  reaped(sessionId: string, info: SessionInfo | undefined, pids: number[]): void;
}

export class ProcWatch {
  private timer: NodeJS.Timeout | null = null;
  private interval: NodeJS.Timeout | null = null;
  private last = '{}';

  constructor(private readonly file: string, private readonly host: ProcWatchHost) {}

  async reapStranded(persisted: PersistedSession[]): Promise<void> {
    const registry = readProcs(this.file);
    const infos = new Map(persisted.map((ps) => [ps.info.id, ps.info]));
    for (const id of new Set([...infos.keys(), ...Object.keys(registry)])) {
      const info = infos.get(id);
      const known = Array.isArray(registry[id]) ? registry[id] : [];
      let pids: number[] = [];
      try {
        const leader = info?.pid && info.state !== 'exited' && isAlive(info.pid) ? info.pid : null;
        if (leader && ((await processTable()).get(leader)?.command ?? '').includes(id)) {
          pids = await terminateTree(leader, { includeRoot: true, firstSignal: 'SIGHUP', graceMs: 3000, known });
        } else if (known.length) {
          pids = await terminateKnown(known);
        }
      } catch (e) {
        console.error(`[fleet-node] could not clean up after session ${id}:`, e);
      }
      if (!pids.length) continue;
      console.error(`[fleet-node] ended ${pids.length} process(es) left over from session ${info?.name ?? id} (pids ${pids.join(', ')})`);
      this.host.reaped(id, info, pids);
    }
    this.last = '{}';
    try { writeProcs(this.file, {}); } catch (e) { console.error('[fleet-node] write procs.json failed:', e); }
  }

  start(): void {
    this.interval = setInterval(() => this.schedule(0), 30_000);
  }

  /** Re-records what the running claudes have started, soon (debounced) after a session changed state. */
  schedule(delayMs = 1500): void {
    if (this.timer || this.host.shuttingDown()) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.scan().catch((e) => console.error('[fleet-node] process scan failed:', e));
    }, delayMs);
  }

  stop(): void {
    if (this.interval) clearInterval(this.interval);
    if (this.timer) clearTimeout(this.timer);
  }

  /** Graceful shutdown: every tree was ended by its stop; a session that would not stop stays listed for the next start. */
  keepOnly(sessionIds: string[]): void {
    const prev = readProcs(this.file);
    const left: ProcRegistry = {};
    for (const id of sessionIds) if (prev[id]) left[id] = prev[id];
    if (this.host.mayWrite()) writeProcs(this.file, left);
  }

  private async scan(): Promise<void> {
    const running = this.host.running();
    const table = running.length ? await processTable() : new Map<number, ProcInfo>();
    // A graceful shutdown ends every tree and clears the registry itself.
    if (this.host.shuttingDown()) return;
    const registry: ProcRegistry = {};
    for (const s of running) {
      if (!s.pty) continue;
      const tree = treeOf(table, s.pty.pid);
      s.knownTree = tree;
      if (tree.length) registry[s.id] = tree;
    }
    const json = JSON.stringify(registry);
    if (json === this.last || !this.host.mayWrite()) return;
    this.last = json;
    writeProcs(this.file, registry);
  }
}

// One daemon per data dir (<data>/node.lock). Two would both resume the same sessions (two claudes on one transcript)
// and fight over state.json and the hub link. The lock holds our pid, our command line as `ps` shows it and, run by a
// keeper, the keeper's pid; a lock whose pid is dead or runs another command (the pid was reused) is stale and taken
// over.
import fs from 'node:fs';
import path from 'node:path';
import { isAlive, processTable, type ProcInfo } from '@fleet/terminal';

/**
 * Another live daemon holds the data dir. `orphaned`: the keeper that ran it is gone (killed hard), so it is stopping
 * on its own (the node exits NODE_EXIT_HELD, which its keeper tries again); otherwise starting again cannot help
 * (NODE_EXIT_REFUSED, its keeper stops: two keepers for one node).
 */
export class DataDirInUse extends Error {
  constructor(message: string, readonly orphaned = false) { super(message); }
}

/** What the lock file says. */
export interface LockRecord { pid?: number; command?: string; keeper?: number }

/**
 * Who holds a lock, from the record, which pids are alive and what `ps` shows of its pid (`proc`; undefined without
 * ps): `stale` (dead, or its pid runs another command now), `live`, or `orphaned` (live, but the keeper that ran it is
 * gone: no longer its parent, or without ps, dead).
 */
export function lockHolder(held: LockRecord, self: number, alive: (pid: number) => boolean, proc: ProcInfo | undefined): 'stale' | 'live' | 'orphaned' {
  if (typeof held.pid !== 'number' || held.pid === self || !alive(held.pid)) return 'stale';
  // Without ps (Windows, or ps failed) a live pid is taken at its word; a recycled pid runs something else.
  if (proc && held.command && proc.command !== held.command) return 'stale';
  if (typeof held.keeper === 'number' && (proc ? proc.ppid !== held.keeper : !alive(held.keeper))) return 'orphaned';
  return 'live';
}

export class DataDirLock {
  private file: string | null = null;

  /** `keeper`: the pid of the keeper running this daemon, if one does. */
  constructor(private readonly dataDir: string, private readonly keeper?: number) {}

  /** Only the daemon holding the lock may write the data dir. */
  get held(): boolean { return this.file !== null; }

  async acquire(): Promise<void> {
    const file = path.join(this.dataDir, 'node.lock');
    // Our own command line as `ps` shows it: a live pid that runs exactly this is the daemon that wrote the lock.
    const mine: LockRecord = { pid: process.pid, command: (await processTable()).get(process.pid)?.command ?? '', ...(this.keeper ? { keeper: this.keeper } : {}) };
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        fs.writeFileSync(file, JSON.stringify(mine), { flag: 'wx' });
        this.file = file;
        return;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      }
      let held: LockRecord = {};
      try { held = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* half-written or garbage: stale */ }
      const live = typeof held.pid === 'number' && isAlive(held.pid);
      const who = lockHolder(held, process.pid, isAlive, live ? (await processTable()).get(held.pid!) : undefined);
      if (who === 'orphaned') throw new DataDirInUse(`the fleet-node (pid ${held.pid}) a stopped keeper left on data dir ${this.dataDir} is still stopping`, true);
      if (who === 'live') throw new DataDirInUse(`another fleet-node (pid ${held.pid}) is already running with data dir ${this.dataDir}`);
      fs.rmSync(file, { force: true });
    }
    throw new Error(`could not take the lock ${file}`);
  }

  release(): void {
    if (!this.file) return;
    try {
      const held = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (held.pid === process.pid) fs.rmSync(this.file, { force: true });
    } catch { /* already gone */ }
    this.file = null;
  }
}

// One daemon per data dir (<data>/node.lock). Two would both resume the same sessions (two claudes on one transcript)
// and fight over state.json and the hub link. The lock holds our pid and our command line as `ps` shows it; a lock
// whose pid is dead or runs another command (the pid was reused) is stale and taken over.
import fs from 'node:fs';
import path from 'node:path';
import { isAlive, processTable } from '@fleet/terminal';

/** Another live daemon holds the data dir: starting again cannot help (the node exits 2, its keeper stops). */
export class DataDirInUse extends Error {}

export class DataDirLock {
  private file: string | null = null;

  constructor(private readonly dataDir: string) {}

  /** Only the daemon holding the lock may write the data dir. */
  get held(): boolean { return this.file !== null; }

  async acquire(): Promise<void> {
    const file = path.join(this.dataDir, 'node.lock');
    // Our own command line as `ps` shows it: a live pid that runs exactly this is the daemon that wrote the lock.
    const mine = { pid: process.pid, command: (await processTable()).get(process.pid)?.command ?? '' };
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        fs.writeFileSync(file, JSON.stringify(mine), { flag: 'wx' });
        this.file = file;
        return;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      }
      let held: { pid?: number; command?: string } = {};
      try { held = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* half-written or garbage: stale */ }
      if (typeof held.pid === 'number' && held.pid !== process.pid && isAlive(held.pid)) {
        const cmd = (await processTable()).get(held.pid)?.command;
        // Without ps (Windows, or ps failed) a live pid is taken at its word; a recycled pid runs something else.
        if (cmd === undefined || !held.command || cmd === held.command) {
          throw new DataDirInUse(`another fleet-node (pid ${held.pid}) is already running with data dir ${this.dataDir}`);
        }
      }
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

// What each keeper runs (ADR-006): <data>/<role>.json holds the committed release and the one before it (null: the
// source checkout), written atomically. Every keeper on this computer shares the releases directory, so the releases
// any of them uses are kept (inUse).
import fs from 'node:fs';
import path from 'node:path';

export interface KeeperState { current: string | null; previous: string | null }

export class StateFile {
  readonly file: string;

  /** `role` is `hub` or `node-<name>`: one file per process a keeper runs on this computer. */
  constructor(private readonly dir: string, role: string) {
    this.file = path.join(dir, `${role.replace(/[^A-Za-z0-9._-]/g, '_')}.json`);
  }

  load(): KeeperState {
    try {
      const s = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<KeeperState>;
      return { current: typeof s.current === 'string' ? s.current : null, previous: typeof s.previous === 'string' ? s.previous : null };
    } catch {
      return { current: null, previous: null };
    }
  }

  save(s: KeeperState): void {
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(s, null, 1));
    fs.renameSync(tmp, this.file);
  }

  /** Every release some keeper on this computer runs or would go back to. */
  inUse(): Set<string> {
    const out = new Set<string>();
    for (const name of fs.readdirSync(this.dir)) {
      if (!name.endsWith('.json')) continue;
      try {
        const s = JSON.parse(fs.readFileSync(path.join(this.dir, name), 'utf8')) as Partial<KeeperState>;
        for (const r of [s.current, s.previous]) if (typeof r === 'string') out.add(r);
      } catch { /* not a state file */ }
    }
    return out;
  }
}

// Which connections take the hub down while they start: a start is on record from before it begins until it has lived half a
// minute, for each release. One with two on record is left alone, so the hub stays up, until the owner tries it.
import { z } from '@fleet/plugin-kit';
import type { FeatureState } from '../store/index.ts';
import { errorName } from './rules.ts';
import type { StateOf } from './store.ts';

const SETTLED_MS = 30_000;

export class Starts {
  private readonly rows: FeatureState<number>;
  /** Those whose start by this hub is on record: one begun again after the lease was lost is not another, the hub never went down. */
  private readonly mine = new Set<string>();
  private readonly alone = new Set<string>();

  constructor(db: StateOf, private readonly o: { release: string; runs: () => boolean; log: (line: string) => void }) { this.rows = db.state('plugins.starts', (v) => z.number().parse(v)); }

  /** It is about to start. False: it is to be left alone. */
  begin(id: string): boolean {
    if (!this.mine.has(id)) {
      const before = this.rows.get(this.key(id)) ?? 0;
      if (before >= 2) { this.alone.add(id); return false; }
      this.noted(() => { this.rows.set(this.key(id), before + 1); this.mine.add(id); });
    }
    setTimeout(() => { if (this.o.runs()) this.settled(id); }, SETTLED_MS).unref?.();
    return true;
  }

  /** At the owner's word: what it did in earlier starts no longer counts against it. */
  forgive(id: string): void { this.alone.delete(id); this.settled(id); }

  /** The hub closes them because it was asked to, not because of one of them. What was left alone stays so. */
  closed(ids: Iterable<string>): void { for (const id of ids) if (!this.alone.has(id)) this.settled(id); }

  private settled(id: string): void { this.noted(() => { this.rows.delete(this.key(id)); this.mine.delete(id); }); }

  private key(id: string): string { return `${this.o.release} ${id}`; }

  /** A count that could not be written (a full disk) stops nothing. */
  private noted(write: () => void): void { try { write(); } catch (e) { this.o.log(`its starts: ${errorName(e)}`); } }
}

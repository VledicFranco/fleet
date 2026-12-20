// Who reads for a plugin (ADR-017 §10): picks a computer and an account that can, sends the notes to a hidden session with
// no tools there (the RPC account.read), one at a time, and believes only an answer that fits. Lysica's readings are
// counted: they spend the owner's usage without the owner there.
import { NeedsSetup, z, type Reading, type ReadRequest } from '@fleet/plugin-kit';
import { HttpError } from '../errors.ts';
import type { FeatureState } from '../store/index.ts';
import { readerPrompt, readingOf } from './reader.ts';
import type { Reader } from './connection.ts';
import { errorName } from './rules.ts';
import type { StateOf } from './store.ts';

const DAY_MS = 86_400_000;
const A_DAY = 60;
/** The node waits 45 s for the session and 150 s for its answer. With less than half a minute left, no reading is worth beginning. */
const CALL_MS = 205_000, LEAST_MS = 30_000;

export interface Readers {
  /**
   * Every computer that is here now, with the account a reader would use there (null: none can). `windows`: a node there refuses to
   * read, since it cannot end the session yet (pull request #248), so it is not asked.
   */
  candidates(): Array<{ nodeId: string; accountId: string | null; windows?: boolean }>;
  ask(nodeId: string, q: { accountId: string; text: string; model: string }, timeoutMs: number): Promise<{ answer: string }>;
  audit(actor: 'human' | 'supervisor', data: Record<string, unknown>): void;
}

export class ReaderDesk {
  private readonly spent: FeatureState<string[]>;
  private last: Promise<unknown> = Promise.resolve();

  constructor(private readonly hub: Readers, db: StateOf, private readonly o: { model: string; now?: () => Date; log?: (line: string) => void }) { this.spent = db.state('plugins.reads', (v) => z.array(z.string()).parse(v)); }

  read(request: ReadRequest, who: Reader): Promise<Reading> {
    const mine = this.last.then(() => this.one(request, who));
    this.last = mine.catch(() => undefined);
    return mine;
  }

  /** One of hers is counted as it begins: what never ran spent nothing. Past the last, she is told whose limit it is: a RetryAfter would read as the provider's. */
  private count(): void {
    const now = this.o.now?.() ?? new Date();
    const day = (this.spent.get('supervisor') ?? []).filter((at) => Date.parse(at) > now.getTime() - DAY_MS);
    if (day.length >= A_DAY) throw new HttpError(429, `Fleet allows the supervisor ${A_DAY} summaries in any 24 hours, and they are used up (the next one frees at ${new Date(Date.parse(day[0]) + DAY_MS).toISOString()})`);
    this.spent.set('supervisor', [...day, now.toISOString()]);
  }

  /** Takes the last count back: no computer began it. Read again, as another hub may have counted meanwhile (a release). */
  private uncount(): void { this.spent.set('supervisor', (this.spent.get('supervisor') ?? []).slice(0, -1)); }

  private async one(request: ReadRequest, who: Reader): Promise<Reading> {
    const { text, refs } = readerPrompt(request);
    const free = this.hub.candidates().filter((c): c is { nodeId: string; accountId: string; windows?: boolean } => c.accountId !== null);
    const usable = free.filter((c) => !c.windows);
    let why = free.length && !usable.length ? 'the only computer with a free account runs Windows, where Fleet cannot summarise yet' : 'no Claude account is free to read it now';
    let unused = false; // hers is counted, and no computer has begun it
    for (const [i, c] of usable.entries()) {
      // It spends the owner's usage: not for somebody who is gone, or will be before it can answer.
      const left = who.until - Date.now();
      if (who.signal.aborted || left < LEAST_MS) { why = 'other readings took all the time there was'; break; }
      if (who.actor === 'supervisor' && i === 0) { this.count(); unused = true; }
      let answer: string | null = null;
      // A computer with a release from before readers, or one whose account ran out meanwhile: the next may do.
      try { ({ answer } = await this.hub.ask(c.nodeId, { accountId: c.accountId, text, model: this.o.model }, Math.min(CALL_MS, left))); } catch (e) {
        this.o.log?.(`a reader failed: ${errorName(e)}`);
        // A 409: its node still runs the reader of a caller that stopped waiting, and refused this one before it began.
        if (e instanceof HttpError && e.status === 409) { why = 'the computer that reads is still at an earlier summary. Ask again in a few minutes'; continue; }
        why = 'the reader did not answer';
      }
      unused = false;
      this.hub.audit(who.actor, { plugin: who.plugin, connection: who.instance, notes: refs.size, accountId: c.accountId, nodeId: c.nodeId });
      if (answer !== null) return readingOf(answer, refs);
    }
    if (unused) this.uncount();
    throw new NeedsSetup(`It could not be summarised: ${why}`);
  }
}

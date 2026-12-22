// What became of Fleet's releases, kept for Lysica (ADR-006, ADR-016): the release that is live with what it changed, and
// the notes she has not been told yet. The release desk (releases.ts) writes a note when a release goes live, fails, is
// taken back or leaves a computer behind; teller.ts takes them once she can hear them. Both survive a restart,
// so a note is told once whichever hub has the port then, also when she was asleep or her computer away.
import { ReleaseChanges } from '@fleet/protocol';
import { tidyChanges, type ReleaseNote } from '../lysica/index.ts';
import type { FeatureState } from '../store/index.ts';

/** A release and what it changed. */
interface Live { release: string | null; changes: ReleaseChanges | null }
/** The collection's one shape: `live` (and `gone`, the release last taken back for it) is under the key 'live', `untold` under 'untold'. */
export interface NewsState { live?: Live; gone?: Live; untold?: ReleaseNote[] }

const str = (v: unknown): string => { if (typeof v !== 'string') throw new Error('not a string'); return v; };
const strOrNull = (v: unknown): string | null => (v === null ? null : str(v));
const changesOrNull = (v: unknown): ReleaseChanges | null => (v === null ? null : ReleaseChanges.parse(v));

function readNote(v: unknown): ReleaseNote {
  const n = v as Record<string, unknown>;
  switch (n.kind) {
    case 'live': return { kind: 'live', release: str(n.release), previous: strOrNull(n.previous), changes: changesOrNull(n.changes) };
    case 'back': return { kind: 'back', release: strOrNull(n.release), to: strOrNull(n.to), reason: str(n.reason), ...(n.failed === true ? { failed: true as const } : {}) };
    case 'behind': return { kind: 'behind', release: str(n.release), node: str(n.node), reason: str(n.reason) };
    default: throw new Error('not a note');
  }
}

/** Reads what `db.state` holds; throws on anything else, and the collection then counts as empty (ADR-016). */
export function readNews(v: unknown): NewsState {
  const s = v as { live?: Record<string, unknown>; gone?: Record<string, unknown>; untold?: unknown[] };
  const live = (x: Record<string, unknown>): Live => ({ release: strOrNull(x.release), changes: changesOrNull(x.changes) });
  return {
    ...(s.live ? { live: live(s.live) } : {}),
    ...(s.gone ? { gone: live(s.gone) } : {}),
    ...(s.untold ? { untold: s.untold.map(readNote) } : {}),
  };
}
export const NEWS = 'release.news';

/** She is told at most this many releases at once, the newest: more pile up only while she sleeps for long. */
const MAX_UNTOLD = 8;

export class ReleaseNews {
  constructor(private readonly state: Pick<FeatureState<NewsState>, 'get' | 'set'>) {}

  /** What `release` brought when it went live here, or null when it is not known. */
  changesOf(release: string | null): ReleaseChanges | null {
    const live = this.state.get('live')?.live;
    return release && live?.release === release ? live.changes : null;
  }

  /** `release` is live. Said again of the one already live (the owner released it once more), it is no news. */
  live(release: string, previous: string | null, changes: ReleaseChanges | undefined): void {
    if (this.state.get('live')?.live?.release === release) return;
    const tidy = changes ? tidyChanges(changes) : null;
    this.state.set('live', { live: { release, changes: tidy } });
    this.add({ kind: 'live', release, previous, changes: tidy });
  }

  /**
   * `release` was taken back and `to` runs: live again, it is news again. What it changed is kept for then. `atStart`:
   * fleet-keeper could not start it as it started itself, which it tries every time: that is told once.
   */
  back(release: string | null, to: string | null, reason: string, atStart = false): void {
    const { live, gone } = this.state.get('live') ?? {};
    if (atStart && gone && live?.release === to && gone.release === release) return;
    const changes = (r: string | null): ReleaseChanges | null => [live, gone].find((x) => x?.release === r)?.changes ?? null;
    this.state.set('live', { live: { release: to, changes: changes(to) }, gone: { release, changes: changes(release) } });
    this.add({ kind: 'back', release, to, reason });
  }

  /**
   * The hub serves `release`, which is final. Not the one last known to be live: fleet-keeper started it without a
   * canary (a release it could not start before starts now), and nobody else says so.
   */
  runs(release: string | null): void {
    const { live, gone } = this.state.get('live') ?? {};
    if (live?.release === release) return;
    const changes = gone?.release === release ? gone.changes : null;
    this.state.set('live', { live: { release, changes } });
    if (live && release) this.add({ kind: 'live', release, previous: live.release, changes });
  }

  /** `release` was asked for and never went live: `to` still runs. */
  failed(release: string | null, to: string | null, reason: string): void { this.add({ kind: 'back', release, to, reason, failed: true }); }

  behind(release: string, node: string, reason: string): void { this.add({ kind: 'behind', release, node, reason }); }

  /** The notes she has not been told, oldest first. */
  untold(): ReleaseNote[] { return this.state.get('untold')?.untold ?? []; }

  /** Takes them to tell her: they are hers from here on, so a crash while she is told never tells her twice. */
  take(): ReleaseNote[] {
    const notes = this.untold();
    if (notes.length) this.keep([]);
    return notes;
  }

  /** She could not be told after all (nothing was typed): they come before whatever arrived meanwhile. */
  putBack(notes: readonly ReleaseNote[]): void { this.keep([...notes, ...this.untold()]); }

  private add(n: ReleaseNote): void { this.keep([...this.untold(), n]); }
  private keep(notes: ReleaseNote[]): void { this.state.set('untold', { untold: notes.slice(-MAX_UNTOLD) }); }
}

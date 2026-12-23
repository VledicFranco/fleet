// Whether a session waits at a question that no hook tells of and no other rule names (docs/spec.md «State transitions», F13): whether to trust another folder, as `/cd` and
// `/add-dir` ask, or any other menu. The node sees it on the screen alone, and tells it once it has stood there a few seconds with nobody typing: what whoever opened it answers at
// once is told to nobody. Pure: the screen, when a key was last typed there and the time are passed in.
import type { SessionInfo } from '@fleet/protocol';
import type { ScreenClass } from '@fleet/claude';

/** How long it stands there, and no key was typed, before it is told. */
export const STANDS_MS = 5000;
/** One that is told is over after this long without it, where no prompt box is drawn either: longer than it takes to draw the screen anew. */
const GONE_MS = 700;

/** How it is told: the state `gate`, with these. */
export type Standing = Pick<SessionInfo, 'gate' | 'otherFolder'>;

/**
 * The question that stands there, or null: none, one that another rule tells (a start's own, a permission's, a limit's), or one that the conversation can have written (`quoted`).
 * Beside a spinner the session works on, and waits for nobody.
 */
function question(c: ScreenClass): Standing | null {
  if (c.gate || c.box || c.busy || c.quoted || c.permission || c.usagePanel) return null;
  return c.trusts ? { gate: 'trust', otherFolder: true } : c.menu || c.offer ? { gate: 'other', otherFolder: undefined } : null;
}

export class Stands {
  /** What is told of it now; null: nothing. */
  asks: Standing | null = null;
  /** Since when a question stands there, and when one was last seen. */
  private since: number | null = null;
  private seenAt = 0;

  /** The screen as read, `typedAt` when a key was last typed there: brings `asks` up to date. Gives in how many ms to look again, as time alone can change it; null: not at all. */
  see(c: ScreenClass, typedAt: number, now: number): number | null {
    const q = question(c);
    if (!q) {
      const left = this.seenAt + GONE_MS - now;
      if (this.asks && !c.box && left > 0) return left;
      this.asks = this.since = null;
      return null;
    }
    this.seenAt = now;
    this.since ??= now;
    // (One that is told stays told while keys move its mark: only its end says that it was answered.)
    const left = this.asks ? 0 : Math.max(this.since, typedAt) + STANDS_MS - now;
    if (left > 0) return left;
    this.asks = q;
    return null;
  }
}

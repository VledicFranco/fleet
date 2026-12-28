// Claude's words while its turn runs (ADR-043): how a computer tells the hub of them, and the hub the pages. Each message says from which
// character on it goes on, so that what comes twice stands once and what has a hole before it is not taken for the whole. Zod-free: the page uses it too.

/** Of one message while Claude writes it. The answer is whole once its turn has ended (`SessionInfo.lastMessage`). */
export const WORDS_LIVE = 16_000;
/** How many messages of one session stand here at once. A computer has one that it has not filed yet. */
export const WORDS_AT_ONCE = 8;
/** The event a message between two steps is kept as: `{id, at, text, cut?, lost?, stopped?, last?}` (docs/spec.md, «Claude's words»). */
export const WORDS_KEPT = 'hook.MessageDisplay';

const ENDS: ReadonlySet<string> = new Set(['hook.Stop', 'hook.StopFailure', 'hook.UserPromptSubmit', 'session.started', 'session.exited', 'session.start.failed']);
/**
 * Whether an event ends the turn that a session's words belong to: they are its answer then, or filed, or gone with their claude (one that was killed with its computer's Fleet, and
 * whose session cannot start again, tells no other end than that). Not one of another conversation of the same claude (`aside`).
 */
export const endsWords = (e: { kind: string; data?: Record<string, unknown> }): boolean => ENDS.has(e.kind) && e.data?.aside !== true;

/** What is known of a message beside its words. */
export interface WordsMarks {
  /** Longer than Fleet takes: its beginning. */
  cut?: boolean;
  /** Some of its words never came: `…` stands where. */
  lost?: boolean;
  /** Its turn was stopped while it was written, or nothing says that it ended there. */
  stopped?: boolean;
}
/** One message of Claude's, as far as it is written. `at`: its place among the hooks of its session, on its computer's clock: before the first that is no earlier. */
export interface Words extends WordsMarks { id: string; at: string; text: string }
/** What came of one: `text` goes on from character `from` (0: this is all there is of it until now; and no text then: it is gone, and nobody keeps it). */
export interface MoreWords extends Words { from: number }

/** `had` with what came, `atOnce` messages at most. The same list where nothing did. What does not join on to what is there waits for the next that begins at 0. */
export function withMore(had: readonly Words[], came: readonly MoreWords[], atOnce = WORDS_AT_ONCE): readonly Words[] {
  let now = had;
  for (const { from, ...m } of came) {
    const i = now.findIndex((w) => w.id === m.id), was = i < 0 ? '' : now[i].text;
    if (from !== 0 && (i < 0 || from !== was.length)) continue;
    if (from === 0 && !m.text) { if (i >= 0) now = now.filter((w) => w.id !== m.id); continue; }
    const next: Words = { ...m, text: ((from === 0 ? '' : was) + m.text).slice(0, WORDS_LIVE) };
    now = i < 0 ? [...now, next].slice(-atOnce) : now.with(i, next);
  }
  return now;
}

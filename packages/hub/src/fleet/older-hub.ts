// What the hub of the release before this one reads, while a rollback can still bring it back (ADR-006: it then runs on this hub's
// file). It held Fleet's notes back while `terminal.drafts` said the owner may have left words in a session's prompt box, a guess it
// made from the owner's keys, and typed them with session.submit, which reads no box. This hub guesses nothing (its node reads the box:
// note.ts), so it writes that collection the safe way: any key of the owner's into a session counts as words left there (what xterm
// sends by itself, as focus comes and goes, is no key, as that hub read it too). That hub then
// holds its notes back until Claude Code starts anew there, a prompt goes in that it typed, or a day has passed: late, never glued to
// the owner's words. Removed by the release after the next one, which no rollback can take back to a hub that reads it.
import type { FeatureState } from '../store/index.ts';

export const DRAFTS = 'terminal.drafts';
/** Its shape. `sends` 0: no prompt that goes in later is taken to have sent the owner's words. */
export interface Draft { at: number; sends: number }
export const readDraft = (v: unknown): Draft => {
  const { at, sends } = v as Draft;
  if (typeof at !== 'number' || typeof sends !== 'number') throw new Error('not a draft');
  return { at, sends };
};
/** Written at most this often for a session: a key costs no write, and that hub forgets a draft only after a day. */
const AGAIN_MS = 60_000;
/** What xterm sends by itself: focus, the mouse, and its answers to the program's questions (position, size, modes, colours). No key. */
const REPORTS = /\u001b\[(?:[IO]|<[\d;]+[Mm]|[?>]?[\d;]*(?:[cnRt]|\$y))|\u001b[\]P][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;

export class OlderHubDrafts {
  private readonly written = new Map<string, number>();

  constructor(private readonly state: Pick<FeatureState<Draft>, 'set'>) {}

  /** What the owner's terminal sent this session's, keys or what xterm reports by itself. Never throws: a key is not lost for it. */
  typed(sessionId: string, data: string): void {
    const now = Date.now();
    if (!data.replace(REPORTS, '') || now - (this.written.get(sessionId) ?? 0) < AGAIN_MS) return;
    try {
      this.state.set(sessionId, { at: now, sends: 0 });
      this.written.set(sessionId, now);
    } catch (e) { console.error('[fleet-hub] could not keep, for the release before, that words may stand in a prompt box:', e instanceof Error ? e.message : e); }
  }
}

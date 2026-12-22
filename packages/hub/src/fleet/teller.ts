// Tells Lysica what became of Fleet's releases (news.ts) once she can hear it: a note of Fleet's own (note.ts), each once.
// Her keeper (keeper.ts) asks at every step she is awake.
import type { SessionInfo } from '@fleet/protocol';
import { releaseNews } from '../lysica/index.ts';
import type { Hub } from './hub.ts';
import { noteRefusal, typeNote } from './note.ts';

/** How long a note that could not be typed to her waits before it is tried again. */
const RETRY_MS = 60_000;

export class NewsTeller {
  private notBefore = 0;
  /** What the last try failed with, said once and not at every minute. */
  private error: string | null = null;

  constructor(private readonly hub: Hub) {}

  /**
   * Nothing may be in its way (noteRefusal), and her prompt box must be empty, which her node reads off her screen as it types: words
   * nobody sent would go in with the note, in the owner's name. Her computer has not the release still to take: her tools are the new
   * ones only after it. The keeper has seen that she runs with her current charter.
   */
  async tell(id: string): Promise<void> {
    const hub = this.hub;
    // A hub in its canary may be gone in a moment: nothing is told of the release before it is final or taken back.
    if (hub.handingOver || hub.releases.info().releasing) return;
    hub.news.runs(hub.releases.info().release);
    const s = hub.sessions.get(id);
    if (!s || Date.now() < this.notBefore || !hub.news.untold().length || noteRefusal(hub, s)) return;
    const notes = hub.news.take();
    const typed = await typeNote(hub, s, releaseNews(notes), 'release news');
    // Typed while a question opened: its Enter is pressed once that is answered.
    if (typed.how === 'taken' || typed.queued) { this.error = null; return; }
    // Never typed: told later. Otherwise it may stand in her conversation already, and telling her twice is worse than
    // not at all. fleet_status counts what the live release changed, never its commit lines (A-3): a note she took is in
    // her memory (memory_search); of one whose answer was lost, only a worker's `git log` says what changed.
    const again = typed.how === 'no';
    if (again) hub.news.putBack(notes);
    this.failed(s, typed.error ?? '', again);
  }

  /** Said once for as long as it fails the same way: words in her box hold the note back until they are sent or cleared. */
  private failed(s: SessionInfo, error: string, again: boolean): void {
    this.notBefore = Date.now() + RETRY_MS;
    if (again && error === this.error) return;
    this.error = error;
    this.hub.event({ kind: 'lysica.news.failed', actor: 'system', sessionId: s.id, nodeId: s.nodeId, data: { error, again } });
  }
}

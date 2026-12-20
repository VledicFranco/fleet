// Tells Lysica what became of Fleet's releases (news.ts) once she can hear it: a prompt of Fleet's own, each note once.
// Her keeper (keeper.ts) asks at every step she is awake.
import type { SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { releaseNews } from '../lysica/index.ts';
import type { Hub } from './hub.ts';

/** How long a note that could not be typed to her waits before it is tried again. */
const RETRY_MS = 60_000;

export class NewsTeller {
  private notBefore = 0;
  /** What the last try failed with, said once and not at every minute. */
  private error: string | null = null;

  constructor(private readonly hub: Hub) {}

  /**
   * Nothing may be in its way: she is idle, no rotation's resume prompt waits for her, her terminal holds no half-written
   * message of the owner's (both would go in as one, in the owner's name), and her computer has not the release still to
   * take (her turn would hold it up, and her tools are the new ones only after it). The keeper has seen that she runs
   * with her current charter and that nobody is typing into her.
   */
  async tell(id: string): Promise<void> {
    const hub = this.hub;
    // A hub in its canary may be gone in a moment: nothing is told of the release before it is final or taken back.
    if (hub.handingOver || hub.releases.info().releasing) return;
    hub.news.runs(hub.releases.info().release);
    const s = hub.sessions.get(id);
    if (!s || s.state !== 'idle' || Date.now() < this.notBefore || !hub.news.untold().length) return;
    if (hub.submitRefusal(s) || hub.hasPendingResume(id) || hub.drafts.has(id) || hub.releases.awaitsUpdate(s.nodeId) || hub.releases.restarting().includes(s.nodeId)) return;
    const notes = hub.news.take();
    const text = releaseNews(notes);
    try {
      const typed = hub.rpc(s.nodeId, 'session.submit', { sessionId: id, text });
      hub.telling.set(id, typed.catch(() => undefined));
      const r = await typed.finally(() => hub.telling.delete(id));
      hub.audit('system', 'prompt', refs(s), { text: text.slice(0, 2000), reason: 'release news', ...r });
      this.error = null;
      if (!r.accepted && !r.queued) this.failed(s, 'typed, but she did not take it', false);
    } catch (e) {
      // Never typed: told later. Otherwise it may stand in her conversation already, and telling her twice is worse than
      // not at all: fleet_status keeps what the live release changed.
      const again = e instanceof HttpError && e.unsent;
      if (again) hub.news.putBack(notes);
      this.failed(s, e instanceof Error ? e.message : String(e), again);
    }
  }

  private failed(s: SessionInfo, error: string, again: boolean): void {
    this.notBefore = Date.now() + RETRY_MS;
    if (again && error === this.error) return;
    this.error = error;
    this.hub.event({ kind: 'lysica.news.failed', actor: 'system', sessionId: s.id, nodeId: s.nodeId, data: { error, again } });
  }
}

const refs = (s: SessionInfo) => ({ sessionId: s.id, nodeId: s.nodeId, accountId: s.accountId });

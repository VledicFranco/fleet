// The long polls on a session (GET /api/sessions/:id/wait): each ends when its condition holds, its time is up, the session
// is removed, its caller goes away, or this hub stops or stands by, so that none holds a stop or a release up.
import type { EventEmitter } from 'node:events';
import type { SessionInfo } from '@fleet/protocol';

export class SessionWaits {
  /** The hub is stopping: a wait asked now is answered at once (as it is if its condition holds, timedOut if not). */
  private stopping = false;

  /** `bus` says `session:<id>` when that session changed or went. */
  constructor(private readonly bus: EventEmitter, private readonly sessions: ReadonlyMap<string, SessionInfo>) {}

  /** Standby: the waits open now end with false, and their callers ask again, of the hub that has the port then. */
  end(): void { this.bus.emit('waits.end'); }

  stop(): void { this.stopping = true; this.end(); }

  /**
   * Resolves true when pred holds; false on timeout, removal or abort (the caller went away). A standby or a stop
   * ends the waits already open with false. A wait asked while the hub stops gets false at once unless its condition
   * holds; one asked on standby waits as usual (a rollback may make this hub the active one again).
   */
  wait(sessionId: string, pred: (s: SessionInfo) => boolean, timeoutMs: number, signal?: AbortSignal): Promise<boolean> {
    const cur = this.sessions.get(sessionId);
    if (!cur || signal?.aborted) return Promise.resolve(false);
    if (pred(cur)) return Promise.resolve(true);
    if (this.stopping) return Promise.resolve(false);
    return new Promise((resolve) => {
      const key = `session:${sessionId}`;
      const on = () => {
        const s = this.sessions.get(sessionId);
        if (!s) { done(false); return; }
        if (pred(s)) done(true);
      };
      const abort = () => done(false);
      const done = (v: boolean) => { clearTimeout(t); this.bus.off(key, on); this.bus.off('waits.end', abort); signal?.removeEventListener('abort', abort); resolve(v); };
      const t = setTimeout(() => done(false), timeoutMs);
      this.bus.on(key, on);
      this.bus.on('waits.end', abort);
      signal?.addEventListener('abort', abort, { once: true });
    });
  }
}

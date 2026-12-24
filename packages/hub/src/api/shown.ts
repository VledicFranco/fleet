// The question of each session that a read that counts last served the supervisor (A-3, ADR-024 decision 7): the one a yes of
// hers, by an answer or by keys, may answer (rules/asked.ts). Two reads serve it: `GET /api/sessions/:id/asks`, which A-3's
// `fleet_last_message` alone calls and fences; and the fleet's state (`GET /api/fleet`, `POST /api/sessions/:id/wait`) served
// to an MCP of hers from before A-3 (no `x-fleet-mcp: states-only`), which the hub counts as outside text (common.ts,
// countUnfilteredRead). Its status showed the question whole, but each of its tools that names a session fetches that state to
// find it, the answer and the keys included, which tell her no question: with such an MCP no yes to a question the hub was told
// of is refused as unread, as before A-3, until her computer updates (ADR-007, «A yes without reading the question»).
// Kept for her current conversation only: emptied whenever a
// supervisor session starts fresh (a startup or a /clear; the hub cannot tell which session of hers asked), or resumes after a /clear
// (that may bring back the conversation from before it, which never held what was read since: started, below), and whenever this
// hub takes the port (`clear`: one that stood by heard none of that meanwhile, and a rollback serves again with what it held
// before the hand-over); an entry dropped once her answer, or keys of hers that can be one, were typed, once its session no longer asks that question (answered
// by keys, hers or the owner's, or in its terminal: the same words asked again by a node of an older release, which says no
// `at`, are another question) and when its session is removed. In memory: after a restart of the hub she reads it again.
import type { EventEmitter } from 'node:events';
import { sameQuestion, type Asked, type FleetEvent, type SessionInfo } from '@fleet/protocol';

/** How Claude Code (re)started a conversation (`startup`, `clear`, `resume`, `compact`), or null for any other event. */
const startOf = (e: FleetEvent): unknown => (e.kind === 'hook.SessionStart' ? (e.data as { source?: unknown } | undefined)?.source : null);

export class ShownQuestions {
  private readonly bySession = new Map<string, Asked>();
  /** Her sessions this hub heard start, and whether a /clear came since the last resume: a resume of one with none brings back all it had read. */
  private readonly cleared = new Map<string, boolean>();

  /** What `s` asks now, served to her by a read that counts. */
  served(s: Pick<SessionInfo, 'id' | 'pendingPermission'>): void {
    if (s.pendingPermission) this.bySession.set(s.id, s.pendingPermission);
  }

  /** The question a yes of hers to `sessionId` may answer, if a read served her one. */
  get(sessionId: string): Asked | undefined { return this.bySession.get(sessionId); }

  /** Her answer, or keys of hers that can be one, were typed, or the session is gone: another yes needs another read. */
  forget(sessionId: string): void { this.bySession.delete(sessionId); }

  /** This hub takes the port (the sessions feature's `serve`): whatever it held may have been read in another conversation. */
  clear(): void { this.bySession.clear(); this.cleared.clear(); }

  /**
   * A supervisor session's conversation started: with an empty context (a startup, a /clear) what was read is gone from it; so it is with a
   * resume after a /clear, which may bring back the conversation from before that (a /resume typed in her terminal, a node of an older
   * release; a restart goes on in the one she was in: the hub cannot tell which), and one this hub heard no start of. A startup after a /clear is a
   * restart with nothing said since: the one before that is still there to come back.
   */
  private started(source: unknown, sessionId: string): void {
    if (source !== 'startup' && source !== 'clear' && source !== 'resume') return;
    const cleared = this.cleared.get(sessionId);
    if (source !== 'resume' || cleared !== false) this.bySession.clear();
    this.cleared.set(sessionId, source === 'clear' || (source === 'startup' && cleared === true));
  }

  /**
   * Follows the hub's bus (fleet/hub.ts: its events, a change, a session removed) until the returned function is called: a
   * fresh start of a supervisor session (`session(id)?.role`; one the hub does not know counts as hers), or its resume after a /clear, forgets every question,
   * a change forgets each one its session no longer asks (`session(id)` as the hub knows it now), and a removed session its own.
   */
  follow(bus: Pick<EventEmitter, 'on' | 'off'>, session: (sessionId: string) => Pick<SessionInfo, 'role' | 'pendingPermission'> | undefined): () => void {
    const heard = (e: FleetEvent): void => {
      if (!e.sessionId || (session(e.sessionId)?.role ?? 'supervisor') === 'supervisor') this.started(startOf(e), e.sessionId ?? '');
    };
    const changed = (): void => {
      for (const [id, asked] of this.bySession) if (!sameQuestion(asked, session(id)?.pendingPermission)) this.bySession.delete(id);
    };
    const removed = (sessionId: string): void => this.forget(sessionId);
    bus.on('event', heard);
    bus.on('changed', changed);
    bus.on('session.removed', removed);
    return () => { bus.off('event', heard); bus.off('changed', changed); bus.off('session.removed', removed); };
  }
}

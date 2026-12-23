// Starts whose sender gave them an id (POST /api/sessions, `spawnId`): sent again they are not done again. A browser sends a
// request once more by itself when its line is cut before any answer, and a page that got none cannot tell whether its session
// runs. So at most one session starts for an id, and its computer keeps the id with it (SessionInfo.spawnId): the page knows its
// session by that alone. The id is written down before anything is started, in the file two hubs of a release share (ADR-006,
// ADR-016): the hub that takes over does not start again what the one before it was asked for.
import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from '@fleet/plugin-kit';
import { SpawnId, type SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import type { FeatureState } from '../store/index.ts';

/** How long an id is remembered: longer than a computer sleeps with a request on its way. */
export const START_KEPT_MS = 30 * 86_400_000;
/** How long one sent again waits for what the hub before this one makes of it, which has 5 s to end (Hub.standby). */
const ELSEWHERE_MS = 10_000;

/** `asked`: a hash of what was sent with the id, never its words. `failed`: how the start ended if not with a session, in the words its sender got. */
const Start = z.object({ asked: z.string(), at: z.number(), failed: z.object({ status: z.number(), message: z.string() }).optional() });
type Start = z.infer<typeof Start>;
const said = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class Starts {
  /** Those this hub is about. */
  private readonly flying = new Map<string, Promise<SessionInfo>>();

  constructor(private readonly hub: Pick<Hub, 'db' | 'sessions'>, private readonly elsewhereMs = ELSEWHERE_MS) {}

  private get kept(): FeatureState<Start> { return this.hub.db.state('sessions.starts', (v) => Start.parse(v)); }
  private session(id: string): SessionInfo | undefined { return [...this.hub.sessions.values()].find((s) => s.spawnId === id); }

  /**
   * Starts what `body` asks for with `start`, the first time the id `given` comes. Sent again it gets what became of that: the same answer
   * while it is on its way, then the session as it is by now, or the refusal in the same words. An id that came with another body is refused,
   * and so is one that a session has though no start is remembered by it: whose that session is cannot be told.
   */
  async once(given: unknown, body: unknown, start: (id: string) => Promise<SessionInfo>): Promise<SessionInfo> {
    const { data: id } = SpawnId.safeParse(given);
    if (id === undefined) throw new HttpError(400, 'spawnId is a text of 1 to 64 characters');
    if (!this.kept.get(id) && this.session(id)) throw new HttpError(409, 'a session has this spawnId already: give each start its own');
    const mine: Start = { asked: crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex'), at: Date.now() };
    const first = this.kept.update(id, (was) => was ?? mine)!;
    if (first.asked !== mine.asked) throw new HttpError(409, 'this spawnId came with another start: give each its own');
    if (first !== mine) return this.flying.get(id) ?? this.became(id);
    for (const [old, s] of this.kept.all()) if (s.at < mine.at - START_KEPT_MS) this.kept.delete(old);
    const started = start(id);
    this.flying.set(id, started);
    try {
      return await started;
    } catch (e) {
      const failed = e instanceof HttpError ? { status: e.status, message: e.forOwner ?? e.message } : { status: 500, message: said(e) };
      // A disk that is full by now takes nothing from the answer: sent again, nobody knows then how it ended.
      try { this.kept.set(id, { ...mine, failed }); } catch (w) { console.error(`[fleet-hub] how a start ended could not be written down: ${said(w)}`); }
      throw e;
    } finally { this.flying.delete(id); }
  }

  /** A start whose computer did not answer may still have its session: that comes before how it failed. */
  private async became(id: string): Promise<SessionInfo> {
    for (const end = Date.now() + this.elsewhereMs; ; await sleep(100)) {
      const there = this.session(id);
      if (there) return there;
      const failed = this.kept.get(id)?.failed;
      if (failed) throw new HttpError(failed.status, failed.message);
      if (Date.now() >= end) throw new HttpError(504, 'no session of this start is known: a hub before this one never heard how it ended, or it was removed since');
    }
  }
}

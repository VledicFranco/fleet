// A spawn's first prompt (SpawnParams.prompt), typed once its session is idle. The time its session stands at a question, which waits for the owner, does not
// count against it. A handoff that takes that claude away takes with it what was typed there, and
// nobody else sends this one again: so it is typed again, once the session is idle on the new account. A stop for good, or an end of its claude that no other
// takes the place of, gives it up: what is started there later is typed nothing of it (its task may be canceled). So does its time once it is over, or a key somebody typed behind it. Why it was
// given up stands in the session itself (`SessionInfo.firstPrompt`, managed-session.ts). Told by what it needs of the session (typing.ts).
import { sleep } from '../util.ts';

/** How long it waits for its session to be idle, and once that was idle for its prompt box to take it: the time at a question not counted. */
const LIMIT_MS = 5 * 60_000;
/** Between idle and the paste. */
const PAUSE_MS = 300;
/** Why it is given up: it was not typed, or it was and may have gone with that claude. */
const GIVEN_UP = 'its session was stopped, or ended, before it went in', NOT_TAKEN = 'its session was stopped, or ended, before anything said that it was taken';
const NEVER_IDLE = 'it did not come to its prompt in time', NEVER_IN = 'it was idle, and its prompt box did not take it';
/** It was still on its way as its node ended. */
export const RESTARTED = 'Fleet on its computer was started again before anything said that it was taken';

/** What it needs of its session, whose claude is a `P`. */
export interface FirstPrompt<P> {
  /** Whether the session can take it now; `again`: it was refused before, so whosever it is it waits for a prompt box with no words in it. */
  ready(again: boolean): boolean;
  /** Whether something stands there that somebody has to answer first. */
  asks(): boolean;
  idle(): boolean;
  /** Why it does not go in now, or null: nothing that shows. */
  keptOut(): string | null;
  /** Waits until `until` holds, as far as `ms`. */
  wait(until: () => boolean, ms: number): Promise<boolean>;
  /** Whether the session was stopped for good since the spawn, or its claude ended and no other took its place: also where one runs there again. */
  over(): boolean;
  claude(): P;
  /** Whether a handoff takes this claude away, or another runs in its place. */
  moved(from: P): boolean;
  /** Throws where nothing was typed. `reason`: somebody typed behind it, and nothing says that Claude has it (F12). */
  type(): Promise<{ accepted: boolean; reason?: string }>;
  event(kind: string, data: Record<string, unknown>): void;
}

/** Gives why it did not go in, or null: it did, or it waits there. */
export async function typeFirst<P>(s: FirstPrompt<P>, limitMs = LIMIT_MS): Promise<string | null> {
  const skipped = (reason: string) => { s.event('session.initial-prompt.skipped', { reason }); return reason; };
  /** What is left of its time; whether the session was idle by then; why it was refused last, with nothing typed. */
  let left = limitMs, wasIdle = false, refused: string | null = null;
  const counted = async <T>(f: () => Promise<T>): Promise<T> => {
    const from = performance.now();
    try { return await f(); } finally { if (!s.asks()) left -= performance.now() - from; }
  };
  for (;;) {
    while (!s.over() && (left <= 0 || !s.ready(refused !== null))) {
      if (s.asks()) { await s.wait(() => s.over() || !s.asks(), limitMs); continue; }
      if (!wasIdle && s.idle()) { wasIdle = true; left = limitMs; }
      if (left <= 0) return skipped(wasIdle ? s.keptOut() ?? refused ?? NEVER_IN : NEVER_IDLE);
      const was = wasIdle, from = performance.now();
      await s.wait(() => s.over() || s.ready(refused !== null) || s.asks() || (!was && s.idle()), left);
      left -= performance.now() - from;
    }
    if (s.over()) return skipped(GIVEN_UP);
    const from = s.claude();
    const r = await counted(async (): Promise<{ accepted: boolean; reason?: string; untyped?: true } | null> => {
      await sleep(PAUSE_MS);
      // Never into a claude started in that pause: it still starts, and the Enter could answer what it asks as it does.
      return s.moved(from) ? null : s.type().catch((e: Error) => ({ accepted: false, reason: e.message, untyped: true as const }));
    });
    if (r?.untyped && s.over()) continue;
    if (r && !r.accepted && s.over()) return skipped(NOT_TAKEN);
    if (!r || (!r.accepted && s.moved(from))) { left = limitMs; wasIdle = false; continue; } // the claude that takes its place has a time of its own
    // Something came in between: a question that opened, or keys of the owner's that answered one. It waits on, for a box with no words in it.
    if (r.untyped) { wasIdle = true; refused = r.reason ?? null; continue; }
    // With a reason it is not in: the hub tells a task's worker again, as one that was never told (docs/spec.md «Tasks»).
    if (r.reason) return skipped(r.reason);
    s.event('session.initial-prompt', { accepted: r.accepted });
    return null;
  }
}

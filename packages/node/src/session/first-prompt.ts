// A spawn's first prompt (SpawnParams.prompt), typed once its session is idle. A handoff that takes that claude away takes with it what was typed there, and
// nobody else sends this one again: so it is typed again, once the session is idle on the new account. Told by what it needs of the session (managed-session.ts).
import { sleep } from '../util.ts';

/** How long it waits for its session to be idle. */
const IDLE_MS = 5 * 60_000;
/** Between idle and the paste. */
const PAUSE_MS = 300;

/** What it needs of its session, whose claude is a `P`. */
export interface FirstPrompt<P> {
  /** Waits until the session can take it, as far as `ms`; false: it could not. */
  idle(ms: number): Promise<boolean>;
  claude(): P;
  /** Whether a handoff takes this claude away, or another runs in its place. */
  moved(from: P): boolean;
  type(): Promise<{ accepted: boolean }>;
  event(kind: string, data: Record<string, unknown>): void;
}

export async function typeFirst<P>(s: FirstPrompt<P>): Promise<void> {
  for (;;) {
    if (!await s.idle(IDLE_MS)) { s.event('session.initial-prompt.skipped', { reason: 'session never became idle' }); return; }
    const from = s.claude();
    await sleep(PAUSE_MS);
    // Never into a claude started in that pause: it still starts, and the Enter could answer what it asks as it does.
    const r = s.moved(from) ? { accepted: false } : await s.type().catch(() => ({ accepted: false }));
    if (r.accepted || !s.moved(from)) { s.event('session.initial-prompt', { accepted: r.accepted }); return; }
  }
}

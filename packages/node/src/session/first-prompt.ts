// A spawn's first prompt (SpawnParams.prompt), typed once its session is idle. A handoff that takes that claude away takes with it what was typed there, and
// nobody else sends this one again: so it is typed again, once the session is idle on the new account. A stop for good, or an end of its claude that no other
// takes the place of, gives it up: what is started there later is typed nothing of it (its task may be canceled). Told by what it needs of the session (typing.ts).
import { sleep } from '../util.ts';

/** How long it waits for its session to be idle. */
const IDLE_MS = 5 * 60_000;
/** Between idle and the paste. */
const PAUSE_MS = 300;
/** Why it is given up: it was not typed, or it was and may have gone with that claude. */
const GIVEN_UP = 'its session was stopped, or ended, before it went in', NOT_TAKEN = 'its session was stopped, or ended, before anything said that it was taken';

/** What it needs of its session, whose claude is a `P`. */
export interface FirstPrompt<P> {
  /** Waits until the session can take it, or it is given up (`over`), as far as `ms`; false: neither. */
  idle(ms: number): Promise<boolean>;
  /** Whether the session was stopped for good since the spawn, or its claude ended and no other took its place: also where one runs there again. */
  over(): boolean;
  claude(): P;
  /** Whether a handoff takes this claude away, or another runs in its place. */
  moved(from: P): boolean;
  /** Throws where nothing was typed. */
  type(): Promise<{ accepted: boolean }>;
  event(kind: string, data: Record<string, unknown>): void;
}

export async function typeFirst<P>(s: FirstPrompt<P>): Promise<void> {
  for (;;) {
    const idle = await s.idle(IDLE_MS);
    if (!idle || s.over()) { s.event('session.initial-prompt.skipped', { reason: s.over() ? GIVEN_UP : 'session never became idle' }); return; }
    const from = s.claude();
    await sleep(PAUSE_MS);
    // Never into a claude started in that pause: it still starts, and the Enter could answer what it asks as it does.
    if (s.moved(from)) continue;
    const r = await s.type().catch(() => null);
    if (r === null && s.over()) continue;
    if (!r?.accepted && s.over()) { s.event('session.initial-prompt.skipped', { reason: NOT_TAKEN }); return; }
    if (r?.accepted || !s.moved(from)) { s.event('session.initial-prompt', { accepted: r?.accepted ?? false }); return; }
  }
}

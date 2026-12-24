// A spawn's first prompt (SpawnParams.prompt), typed once its session is idle, and followed until that has it or it is known to be lost. The time its session stands at a
// question, which waits for the owner, does not count against it. A handoff that takes that claude away takes with it what was typed there, and nobody else sends this one
// again: so it is typed again, once the session is idle on the new account. A stop for good, or an end of its claude that no other takes the place of, gives it up: what is
// started there later is typed nothing of it (its task may be canceled). So does its time once it is over, or a key somebody typed behind it. Why it was given up stands in
// the session itself (`SessionInfo.firstPrompt`, managed-session.ts). Told by what it needs of the session (typing.ts).
import { sleep } from '../util.ts';

/** How long it waits for its session to be idle, and once that was idle for its prompt box to take it: the time at a question not counted. */
const LIMIT_MS = 5 * 60_000;
/** Between idle and the paste. */
const PAUSE_MS = 300;
/** How long the session does nothing, with its Enter pressed, before nothing more is expected to say that it was taken. */
const UNHEARD_MS = 10_000;
/** Why it is given up: it was not typed, or it was and may have gone with that claude. */
const GIVEN_UP = 'its session was stopped, or ended, before it went in', NOT_TAKEN = 'its session was stopped, or ended, before anything said that it was taken';
const NEVER_IDLE = 'it did not come to its prompt in time', NEVER_IN = 'it was idle, and its prompt box did not take it';
const UNHEARD = 'it was typed there, and nothing said that it was taken: its terminal shows whether it was';
/** It was still on its way as its node ended. */
export const RESTARTED = 'Fleet on its computer was started again before anything said that it was taken';

/** Why it did not go in; `unsure`: it may be in, so nobody is told to send it again. */
export interface Unsent { why: string; unsure?: true }

/** What becomes of a prompt that was typed, after `submit` answered: whether it was taken since, and why its Enter was never pressed, once that is so. */
export interface Typed { taken(): boolean; lost(): string | null }

/** What it needs of its session, whose claude is a `P`. */
export interface FirstPrompt<P> extends Typed {
  /** Whether the session can take it now; `again`: it was refused before, so whosever it is it waits for a prompt box with no words in it. */
  ready(again: boolean): boolean;
  /** Whether something stands there that somebody has to answer first. */
  asks(): boolean;
  idle(): boolean;
  /** Whether nothing is under way there that can still take it: no turn, no question, no Enter of Fleet's that waits. */
  rests(): boolean;
  /** Why it does not go in now, or null: nothing that shows. */
  keptOut(): string | null;
  /** Waits until `until` holds, as far as `ms`. */
  wait(until: () => boolean, ms: number): Promise<boolean>;
  /** Whether the session was stopped for good since the spawn, or its claude ended and no other took its place: also where one runs there again. */
  over(): boolean;
  claude(): P;
  /** Whether a handoff takes this claude away, or another runs in its place. */
  moved(from: P): boolean;
  /** Another claude took the place of the one it was typed into, or that took it: it is to go in again. */
  again(): void;
  /** Throws where nothing was typed. `reason`: somebody typed behind it, and nothing says that Claude has it (F12); `cut`: a handoff took that claude. */
  type(): Promise<{ accepted: boolean; reason?: string; cut?: true }>;
  event(kind: string, data: Record<string, unknown>): void;
}

/** Ends once its session has it (null), whoever sent those words, or it is given up. */
export async function typeFirst<P>(s: FirstPrompt<P>, limitMs = LIMIT_MS): Promise<Unsent | null> {
  const skipped = (why: string): Unsent => { s.event('session.initial-prompt.skipped', { reason: why }); return { why }; };
  /** The claude its time is counted for, what is left of that, and whether the session was idle by then; why it was refused last, with nothing typed; whether that claude was typed it. */
  let on = s.claude(), left = limitMs, wasIdle = false, refused: string | null = null, typed = false;
  /** Its session has it: what a claude took that a handoff takes away goes on nowhere. */
  const has = () => !s.moved(on) && s.taken(), ends = () => s.over() || has();
  const isIn = () => { s.event('session.initial-prompt', { accepted: true }); return null; };
  const counted = async <T>(f: () => Promise<T>): Promise<T> => {
    const from = performance.now();
    try { return await f(); } finally { if (!s.asks()) left -= performance.now() - from; }
  };
  for (;;) {
    while (!ends() && (left <= 0 || s.moved(on) || !s.ready(refused !== null))) {
      if (s.moved(on)) {
        await s.wait(() => ends() || !s.moved(s.claude()), limitMs);
        if (!s.over() && s.claude() !== on) { typed = false; s.again(); }
        [on, left, wasIdle] = [s.claude(), limitMs, false]; // whichever runs now has a time of its own
        continue;
      }
      if (s.asks()) { await s.wait(() => ends() || s.moved(on) || !s.asks(), limitMs); continue; }
      if (!wasIdle && s.idle()) { wasIdle = true; left = limitMs; }
      if (left <= 0) return skipped(wasIdle ? s.keptOut() ?? refused ?? NEVER_IN : NEVER_IDLE);
      const was = wasIdle, from = performance.now();
      await s.wait(() => ends() || s.moved(on) || s.ready(refused !== null) || s.asks() || (!was && s.idle()), left);
      left -= performance.now() - from;
    }
    if (has()) return typed ? isIn() : null; // null: by another hand
    if (s.over()) return skipped(typed ? NOT_TAKEN : GIVEN_UP);
    const r = await counted(async (): Promise<{ accepted: boolean; reason?: string; cut?: true; untyped?: true } | null> => {
      await sleep(PAUSE_MS);
      // Never into a claude started in that pause: it still starts, and the Enter could answer what it asks as it does.
      return s.moved(on) ? null : s.type().catch((e: Error) => ({ accepted: false, reason: e.message, untyped: true as const }));
    });
    // Something came in between: a question that opened, or keys of the owner's that answered one. It waits on, for a box with no words in it.
    if (!r || r.untyped) { if (r && !s.moved(on)) { wasIdle = true; refused = r.reason ?? null; } continue; }
    typed = true;
    if (!r.accepted && !r.reason && !r.cut) await settles(s, () => ends() || s.moved(on) || s.lost() !== null, limitMs);
    if (r.accepted || has()) return isIn();
    if (s.over()) return skipped(NOT_TAKEN);
    if (r.cut || s.moved(on)) { left = limitMs; wasIdle = false; continue; }
    // It is not in: the hub tells a task's worker again, as one that was never told (docs/spec.md «Tasks»).
    const lost = r.reason ?? s.lost();
    if (lost !== null) return skipped(lost);
    s.event('session.initial-prompt', { accepted: false });
    return { why: UNHEARD, unsure: true };
  }
}

/** After it was typed: until `done`, or nothing went on there for a while. Its Enter may wait behind a question, or it in Claude Code's queue, as long as those take. */
async function settles<P>(s: FirstPrompt<P>, done: () => boolean, limitMs: number): Promise<void> {
  for (let left = UNHEARD_MS; left > 0 && !done();) {
    const rests = s.rests(), from = performance.now();
    await s.wait(() => done() || s.rests() !== rests, rests ? left : limitMs);
    left = rests ? left - (performance.now() - from) : UNHEARD_MS;
  }
}

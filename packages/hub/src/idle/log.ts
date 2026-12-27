// What a session's own log says of a worker that stands still (ADR-038): which stop this is, and whose words were the last there. A prompt or
// keys are the owner's by the credential they came with; what was typed in a terminal the hub hears as it is typed (`Hub.bus`, «typed»).
import type { SessionInfo } from '@fleet/protocol';
import type { Db } from '../store/index.ts';

const TURN = ['hook.UserPromptSubmit', 'hook.Stop', 'hook.StopFailure'];
/** Words into a session. */
const WORDS = ['audit.prompt', 'audit.keys', 'audit.spawn'];
/** What of the owner's shows that they are at it there, as words of theirs do. */
const AT_IT = [...WORDS, 'audit.interrupt', 'audit.start-again'];
/** What of the owner's shows that they looked at it, without a word of theirs. */
const TAPS = ['audit.answer', 'audit.handoff', 'audit.suggestion.accept', 'audit.suggestion.dismiss'];

/** What the log says of one worker: its latest turn, when each of the two last wrote there or did anything (ms, 0: never), and whether the owner dismissed a suggestion since that turn. */
export interface Logged { turn: number | null; owner: number; hers: number; taps: number; /** When it was last sent to another account. */ moved: number; dismissed: boolean; startedBy: Starter }

/** Who started it, or started it again since it ended. Null: Fleet did, for a task, or the log does not say (any more). */
export type Starter = 'supervisor' | 'human' | null;
/** How one ended: also by a start that failed, again or on another account, of which nothing else is told. */
const ENDED = ['session.exited', 'session.start.failed'];
/** To hand on one that had ended starts it: by the owner that makes it theirs. By Lysica it changes nothing, so she gains no worker that way. */
export function startedBy(db: Db, id: string): Starter {
  const start = db.lastOf(id, ['audit.spawn', 'audit.start-again']), by = start?.actor;
  const handedOn = (before?: number) => db.lastOf(id, ['audit.handoff'], before, start?.id);
  for (let h = handedOn(); h; h = handedOn(h.id)) if (h.actor === 'human' && ENDED.includes(db.lastOf(id, ['session.started', ...ENDED], h.id)?.kind ?? '')) return 'human';
  return by === 'supervisor' || by === 'human' ? by : null;
}

/** Reads that, and again only where the log of a session grew: it is asked of every worker every few seconds. */
export class Logs {
  private readonly read = new Map<string, { newest: number; says: Logged }>();
  constructor(private readonly db: Db) {}

  of(id: string): Logged {
    const newest = this.db.newestOf(id), was = this.read.get(id);
    if (was?.newest === newest) return was.says;
    const at = (actor: 'human' | 'supervisor', kinds: string[]): number => Date.parse(this.db.lastBy(id, actor, kinds, true)?.at ?? '') || 0; // what was refused never got there
    const last = this.db.lastOf(id, TURN), turn = last && this.db.firstTold(last); // told twice, it is one turn still
    const says: Logged = {
      turn, owner: at('human', AT_IT), hers: Math.max(at('supervisor', WORDS), at('human', ['audit.suggestion.accept'])), taps: at('human', TAPS), moved: Date.parse(this.db.lastOf(id, ['audit.handoff'])?.at ?? '') || 0,
      dismissed: this.db.lastOf(id, ['audit.suggestion.dismiss'], undefined, turn ?? 0) !== null, startedBy: startedBy(this.db, id),
    };
    if (this.read.size > 500) this.read.clear();
    this.read.set(id, { newest, says });
    return says;
  }
}

/**
 * Names the stop this session stands at, or null: it does not stand still for anybody to decide. One that is idle has had a turn, and no
 * first prompt of its is still to go in. `room`: another account, or its own again, can go on with one that is out of usage.
 */
export function stopOf(log: Logged, s: SessionInfo, room: boolean): string | null {
  if (s.state === 'awaiting-permission') return `permission ${s.pendingPermission?.seenAt ?? s.pendingPermission?.at ?? s.stateAt ?? ''}`;
  if (s.state === 'limited') return `limited ${s.limitHit?.at ?? s.stateAt ?? ''}${room ? ' room' : ''}`;
  if (s.state !== 'idle' || (s.firstPrompt && s.firstPrompt.why === null)) return null;
  return log.turn === null ? null : `idle ${log.turn}`;
}

export interface LastWords {
  /** When the owner's last words were there, if they were the last; else null. */
  ownerAt: number | null;
  /** When they last did anything there; 0: never, as far as the log goes. */
  word: number;
}

/** `typed`: when they last typed in its terminal; `answered`: when they last answered a card about it (0: never). A suggestion they accepted is her words, and their tap. */
export function lastWords(log: Logged, typed: number, answered: number): LastWords {
  const owner = Math.max(log.owner, typed);
  return { ownerAt: owner > log.hers ? owner : null, word: Math.max(owner, log.taps, answered) };
}

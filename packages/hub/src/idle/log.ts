// What a session's own log says of a worker that stands still (ADR-038): which stop this is, and whose words were the last there. A prompt or
// keys are the owner's by the credential they came with; what was typed in a terminal the hub hears as it is typed (`Hub.bus`, «typed»).
import type { SessionInfo } from '@fleet/protocol';
import type { Db } from '../store/index.ts';

const TURN = ['hook.UserPromptSubmit', 'hook.Stop', 'hook.StopFailure'];
/** Words into a session. */
const WORDS = ['audit.prompt', 'audit.keys', 'audit.spawn'];
/** What of the owner's shows that they looked at it, without a word of theirs. */
const TAPS = ['audit.answer', 'audit.interrupt', 'audit.suggestion.accept', 'audit.suggestion.dismiss', 'audit.start-again'];

/**
 * Names the stop this session stands at, or null: it does not stand still for anybody to decide. One that is idle has had a turn, and no
 * first prompt of its is still to go in. `room`: another account, or its own again, can go on with one that is out of usage.
 */
export function stopOf(db: Db, s: SessionInfo, room: boolean): string | null {
  if (s.state === 'awaiting-permission') return `permission ${s.pendingPermission?.seenAt ?? s.pendingPermission?.at ?? s.stateAt ?? ''}`;
  if (s.state === 'limited') return `limited ${s.limitHit?.at ?? s.stateAt ?? ''}${room ? ' room' : ''}`;
  if (s.state !== 'idle' || (s.firstPrompt && s.firstPrompt.why === null)) return null;
  const turn = db.lastOf(s.id, TURN);
  return turn && `idle ${turn.id}`;
}

export interface LastWords {
  /** When the owner's last words were there, if they were the last; else null. */
  ownerAt: number | null;
  /** When they last did anything there; 0: never, as far as the log goes. */
  word: number;
}

/** `typed`: when they last typed in its terminal (0: never). A suggestion they accepted is her words, and their tap. */
export function lastWords(db: Db, id: string, typed: number): LastWords {
  const at = (actor: 'human' | 'supervisor', kinds: string[]): number => Date.parse(db.lastBy(id, actor, kinds)?.at ?? '') || 0;
  const owner = Math.max(at('human', WORDS), typed), hers = Math.max(at('supervisor', WORDS), at('human', ['audit.suggestion.accept']));
  return { ownerAt: owner > hers ? owner : null, word: Math.max(owner, at('human', TAPS)) };
}

/** Whether the owner dismissed a suggestion for this session since its last turn. */
export function dismissedSince(db: Db, id: string): boolean {
  const turn = db.lastOf(id, TURN)?.id ?? 0;
  return db.lastOf(id, ['audit.suggestion.dismiss'], undefined, turn) !== null;
}

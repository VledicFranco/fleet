// Which worker that stands still Lysica is told of, how often, and when the owner is asked instead (ADR-038, «She is told»). Pure: what the
// hub's log and its sessions say comes in, one verdict goes out.
import { LEAVE_HOURS, usageNow, type AccountInfo, type QuietWhy, type StandingState } from '@fleet/protocol';

const MIN = 60_000;
/** The numbers of the ADR: chosen, not measured, and to be looked at again after a week of use. */
export const IDLE = {
  /** How long one stands still before she is told. */
  afterMs: { idle: MIN, 'awaiting-permission': MIN / 2, limited: MIN } satisfies Record<StandingState, number>,
  /** Where the last words were the owner's, once they were quiet there for this long. */
  ownerMs: 30 * MIN,
  /** Told of one, she has this long to take a step. Then she is told once more, and then the owner is asked. */
  stepMs: 10 * MIN,
  tellings: 2,
  /** So often she is told that one is idle, with no word of the owner's in between. */
  rounds: 5,
  /** So many questions of this kind wait for the owner at once. */
  cards: 3,
  /** The least time between two notes, and where a permission waits. */
  spacingMs: 5 * MIN,
  permissionSpacingMs: MIN,
  /** From here on her account has only enough left for permissions, in % of its 5-hour and its weekly limit. */
  low: { session: 80, week: 90 },
} as const;

/** Why the owner is asked what becomes of one: she was told often enough, or took no step. */
export type AskWhy = 'rounds' | 'no-step';

/**
 * The question to the owner what becomes of one: its card, and the stop it was first asked about. `end`: they chose «End it», when they did and when they were
 * asked (ms). Written as it is seen, so that it outlives the card: cards/ keeps the newest 200 that ended. `last`: tried once more, at a gate, and not a third time.
 */
export interface Question { id: string; stop: string; end?: { at: number; asked: number; last?: true } }

/** What the hub keeps of a worker that stands or stood still. It grows by optional fields only (ADR-016). */
export interface Kept {
  node: string;
  /** How often she was told that it is idle since the owner's last word there, and when that word was (ms). */
  rounds: number;
  word: number;
  told?: { stop: string; at: number; times: number };
  left?: { stop: string; until: number };
  /** The question to the owner, until what became of it is done. */
  card?: Question;
  /** The owner said to leave it there or to end it, or did not answer: of this stop nothing more is said. */
  silent?: string;
  /** From when on new work of hers is news again: when the last question about it was over, or, where that was taken back, was asked (ms). Gone once she is told of that work. The first release wrote none. */
  since?: number;
  /** They chose «leave it there»: she is told of none of its stops until one of the two writes there, and until their next word there no rule of theirs ends it. */
  stays?: true;
  /** The question they answered with «End it», where that could not be done: she is told so for as long as it counts (`endsThere`), or until it ended. */
  ownerEnds?: Question;
}

/** Whether they chose its end and said nothing there since: any later word of theirs raises `word`, also under a release that does not know this. */
export const endsThere = (k: Pick<Kept, 'ownerEnds' | 'word'>): boolean => k.ownerEnds?.end?.at === k.word;

/** What is kept of one from a later word of the owner's on: the count begins anew, and of all before it only a question still to be settled stays. */
export const begunAnew = (k: Pick<Kept, 'node' | 'card'>, word: number): Kept => ({ node: k.node, rounds: 0, word, ...(k.card ? { card: k.card } : {}) });

const isQuestion = (q: Question | undefined): boolean => q === undefined || (typeof q?.id === 'string' && typeof q.stop === 'string' && (q.end === undefined || (Number.isFinite(q.end?.at) && Number.isFinite(q.end.asked))));

export function readKept(v: unknown): Kept {
  const k = v as Kept, num = Number.isFinite, text = (t: unknown) => typeof t === 'string';
  const ok = text(k?.node) && Number.isSafeInteger(k.rounds) && num(k.word)
    && (k.told === undefined || (text(k.told?.stop) && num(k.told.at) && num(k.told.times)))
    && (k.left === undefined || (text(k.left?.stop) && num(k.left.until)))
    && isQuestion(k.card) && isQuestion(k.ownerEnds) && (k.silent === undefined || text(k.silent)) && (k.since === undefined || num(k.since));
  if (!ok) throw new Error('not a worker that stands still');
  return k;
}

/** One that stands still, as it is now. */
export interface Standing {
  state: StandingState;
  /** Names this stop: another turn, question or limit is another. */
  stop: string;
  /** Since when this hub sees it stand so: its computer's clock may differ. */
  seen: number;
  /** When the owner's last words there were, where they were the last; null: hers were, or nobody's. */
  ownerAt: number | null;
  /** The owner is typing there. */
  ownerTypes: boolean;
  /** Something about it waits for the owner already. */
  waits: 'card' | 'suggestion' | 'cut-work' | null;
  /** A card of Lysica's that names it is open, however long: the owner is asked what becomes of it already, and the hub asks no question of its own beside it (ADR-042). */
  named: boolean;
  /** A message of the owner's or a prompt of Fleet's is on its way there, or it is being moved to another account. */
  coming: boolean;
  /** Its task goes on, and the hub checks its work; or that task ended, and she is being told so by itself or was just now. */
  tasked: boolean;
  /** She gave it new work after the last question about it was over, or by which it was. */
  sent: boolean;
  /** The last note told of it, and whether she took that is not known yet: nobody is asked meanwhile. */
  hears: boolean;
  /** The owner dismissed what she suggested for this stop. */
  dismissed: boolean;
}

/** `tell` her, `ask` the owner, or why neither. */
export type Verdict = { does: 'tell' } | { does: 'ask'; why: AskWhy } | { does: 'nothing'; why: QuietWhy };
/** Whether so long went by since `at`. One in the future was written before the clock was set back: long ago (as in notes/). */
const past = (now: number, at: number, ms: number): boolean => Math.abs(now - at) >= ms;
const quiet = (why: QuietWhy): Verdict => ({ does: 'nothing', why });

export function verdict(s: Standing, k: Pick<Kept, 'rounds' | 'told' | 'left' | 'card' | 'silent' | 'stays'>, now: number): Verdict {
  const idle = s.state === 'idle', spent = idle && k.rounds >= IDLE.rounds, told = k.told?.stop === s.stop ? k.told : null;
  // One question about one worker: where a card of hers that names it waits, that card is the question (ADR-042). She is still told of it, as before.
  const ask = (why: AskWhy): Verdict => (s.named ? quiet('card') : { does: 'ask', why });
  if (s.waits) return quiet(s.waits);
  if (idle && k.card) return quiet('card'); // it asks what becomes of one that is idle: a permission or a limit it runs into meanwhile is news
  if (s.coming) return quiet('on-its-way');
  if (idle && s.tasked) return quiet('task');
  if (k.left?.stop === s.stop && now < k.left.until && !past(now, k.left.until, LEAVE_HOURS.max * 60 * MIN + MIN)) return quiet('left');
  if ((k.stays && !s.sent) || s.dismissed || k.silent === s.stop || (spent && k.silent !== undefined)) return quiet('owner-asked');
  if (s.ownerTypes || (s.ownerAt !== null && !past(now, s.ownerAt, IDLE.ownerMs))) return quiet('owner-there');
  if (!past(now, s.seen, IDLE.afterMs[s.state])) return quiet('too-soon');
  if (told && !past(now, told.at, IDLE.stepMs)) return quiet('told');
  if (s.hears) return quiet('told');
  // A permission and a limit are in the owner's tray as it is: no second question about them.
  if (told && told.times >= IDLE.tellings) return idle ? ask('no-step') : quiet('told');
  return spent ? ask('rounds') : { does: 'tell' };
}

/** Whether her account has only enough left for permissions. What is not known, or was read of a window that is over, holds nothing back: held back she takes no turn, and nobody reads it anew. */
export function runsLow(a: AccountInfo | undefined, now: number): boolean {
  const u = a && usageNow(a, now);
  return (u?.fiveHours ?? 0) >= IDLE.low.session || (u?.week ?? 0) >= IDLE.low.week;
}

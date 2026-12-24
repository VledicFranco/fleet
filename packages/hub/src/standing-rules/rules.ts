// What a rule is and when it covers an act (H-10), pure. Every check here fails to the owner: what is missing, unknown or not
// understood is asked, never done.
import { CardAct, RULE_KINDS, RuleLimit, RULES_PER_DAY, type Actor, type DecisionCard, type HeldCredential, type ProtectedKind, type RuleKind, type RuleWhy } from '@fleet/protocol';
import { HttpError } from '../errors.ts';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export const RULES = {
  /** How long after their answer the owner is offered the rule. */
  offeredMs: DAY_MS,
  /** «Not now» holds this long for the same kind of act in the same domain. */
  declinedMs: 30 * DAY_MS,
  /** What a limit's `perDay` is counted in. */
  windowMs: DAY_MS,
  /** A rule that is over is kept this long: longer than a card asked before it ended can wait (30 days) and then be offered as a rule. */
  keptMs: 32 * DAY_MS,
  /** So long after a move to another account was asked for it may still be under way: its computer has 60 s to answer one (fleet/hub.ts). */
  movingMs: 2 * 60_000,
  /** A session that takes more CPU than this, in % of one core, has something at work, whatever its prompt box says. */
  quietCpuPct: 10,
} as const;

/** How a card ended, and when: the option chosen and by whom, neither when nobody answered it. */
export interface Said { at: string; option?: string; by?: Actor }

/**
 * What the hub keeps of one card that asks leave for an act, by the card's id, which is the rule's too. `asked`: no rule was drafted, or
 * none is offered. `draft`: one was, and it is offered once the owner chooses `option`. `standing`: they granted it. The rule and its uses
 * are one value, so they are written together. It grows by optional fields only (ADR-016), and what narrows a rule goes in `limit`:
 * that is read whole or not at all, so an older release never takes a narrower rule for a wider one.
 */
export interface Kept {
  kind: RuleKind;
  domain: string;
  /** The option of the card that is the yes to it; '' when nobody can say which one is, and then any answer is a no. */
  option: string;
  /** The workers the card was about, each with its computer: one, or more when she asked the same question again for another. */
  about: Array<{ session: string; node: string }>;
  at: string;
  /** How the card ended. The desk of cards forgets its oldest, and the owner's no must outlive that. Absent: it waits, or nobody can say. */
  said?: Said;
  state: 'asked' | 'draft' | 'declined' | 'standing' | 'ended';
  /** Null: none was drafted, or what is written there is no limit. A rule without one does nothing (AC-5). */
  limit: RuleLimit | null;
  /** As the owner read and granted it. */
  words?: string;
  grantedAt?: string;
  endsAt?: string;
  by?: HeldCredential;
  /** When it was declined, taken back, or made room for the one granted in its place. */
  over?: string;
  uses: Array<{ at: string; session: string }>;
}

const STATES: readonly string[] = ['asked', 'draft', 'declined', 'standing', 'ended'] satisfies Array<Kept['state']>;

/** A record as it is read from the file: one that is none throws, and reads as absent. A limit that is none is kept as null. */
export function readKept(v: unknown): Kept {
  const k = v as Kept;
  const texts = [k?.domain, k?.option, k?.at];
  if (!RULE_KINDS.includes(k?.kind) || texts.some((t) => typeof t !== 'string') || !STATES.includes(k.state) || !Array.isArray(k.uses) || !Array.isArray(k.about)) throw new Error('not a rule');
  return { ...k, limit: RuleLimit.safeParse(k.limit).data ?? null };
}

/** What a card of Lysica's proposes: the act it asks leave for, and the limit of the rule she drafts from it, if any. */
export type Proposal = { act: CardAct & { kind: RuleKind }; limit: RuleLimit | null } | { act: CardAct & { kind: ProtectedKind }; drafted: boolean };

const wrong = (e: { issues: Array<{ message: string }> }): string => e.issues.map((i) => i.message).join('; ');
export const ruled = (act: CardAct): act is CardAct & { kind: RuleKind } => (RULE_KINDS as readonly string[]).includes(act.kind);

/** The act and the limit of a request, or an HttpError that names what is wrong. A rule without its whole limit is refused here (AC-5). */
export function readProposal(input: unknown, rule: unknown): Proposal {
  if (input === undefined) throw new HttpError(400, 'a rule is drafted from what the card asks to do: name "act" too');
  const act = CardAct.safeParse(input);
  if (!act.success) throw new HttpError(400, `not an act: ${wrong(act.error)}`);
  if (!ruled(act.data)) return { act: act.data as CardAct & { kind: ProtectedKind }, drafted: rule !== undefined };
  if (rule === undefined) return { act: act.data, limit: null };
  const limit = RuleLimit.safeParse(rule);
  if (!limit.success) throw new HttpError(400, `not a rule: it needs its whole limit, idleHours, perDay and days: ${wrong(limit.error)}`);
  return { act: act.data, limit: limit.data };
}

// ================================================================== how its card ended
/** How a card ended, or undefined while it waits. */
export const endOf = (c: DecisionCard): Said | undefined =>
  (c.state === 'open' ? undefined : { at: c.answer?.at ?? c.withdrawn?.at ?? c.until, ...(c.answer ? { option: c.answer.option, by: c.answer.by } : {}) });

/** Whether the owner chose the act on this card. */
const agreed = (k: Kept): boolean => k.said?.by === 'human' && k.said.option === k.option;

/** Whether this card keeps its workers from every rule: it waits, nobody can say how it ended, or something else than the act was chosen. */
export const holdsBack = (k: Kept): boolean => !k.said || (k.said.option !== undefined && k.said.option !== k.option);

// ================================================================== what stands, and what is offered
type What = Pick<Kept, 'kind' | 'domain'>;
export const keyOf = (w: What): string => `${w.kind} ${w.domain}`;

/** Whether the owner's yes holds now: past its end, or with an end that is no time, it does not. */
export const stands = (k: Kept, now: number): boolean => k.state === 'standing' && Date.parse(k.endsAt ?? '') > now;

/** The rule that stands for this kind of act in this domain: there is never more than one. */
export const standingFor = (all: ReadonlyMap<string, Kept>, what: What, now: number): [id: string, rule: Kept] | undefined =>
  [...all].find(([, k]) => keyOf(k) === keyOf(what) && stands(k, now));

/** What keeps a rule from being offered for one kind of act in one domain. */
export interface Bar {
  /** One stands that can cover something. One that cannot (no limit, or it would read otherwise now) makes room for the next. */
  standing: boolean;
  /** The owner said «Not now» lately. */
  declined: boolean;
  /** When the last one ended before its time ('' for none): a card asked before that offers none, or what was taken back would be offered again at once. */
  ended: string;
}
export const NO_BAR: Bar = { standing: false, declined: false, ended: '' };

/** The bars by `keyOf`, all in one pass over the records. `covers`: whether a rule that stands can cover something. */
export function bars(all: Iterable<Kept>, now: number, covers: (k: Kept) => boolean): Map<string, Bar> {
  const out = new Map<string, Bar>();
  for (const k of all) {
    const standing = stands(k, now) && covers(k);
    const declined = k.state === 'declined' && now - Date.parse(k.over ?? '') < RULES.declinedMs;
    const ended = (k.state === 'ended' && k.over) || '';
    if (!standing && !declined && !ended) continue;
    const was = out.get(keyOf(k)) ?? NO_BAR;
    out.set(keyOf(k), { standing: was.standing || standing, declined: was.declined || declined, ended: ended > was.ended ? ended : was.ended });
  }
  return out;
}

/** Until when this record's rule may be offered, in ms: a day from the owner's yes on its card. 0: not now, or never. */
export function offeredUntil(k: Kept, now: number): number {
  const until = k.state === 'draft' && k.limit && agreed(k) ? Date.parse(k.said!.at) + RULES.offeredMs : 0;
  return until > now ? until : 0;
}

/** How many were done in the last 24 hours, by any rule of this kind and domain, or by every rule (null): one taken back and granted again starts at no new count. */
export const usedLately = (all: ReadonlyMap<string, Kept>, what: What | null, now: number): number =>
  [...all.values()].filter((k) => what === null || keyOf(k) === keyOf(what)).flatMap((k) => k.uses).filter((u) => !(now - Date.parse(u.at) >= RULES.windowMs)).length;

// ================================================================== what a rule covers
/** What the hub sees of the worker, and of the rule, at the moment of the act. */
export interface Seen {
  now: number;
  /** The rule as it would read now; null: its domain is gone. */
  words: string | null;
  /** What was done in the last 24 hours, under rules of this kind and domain and under all there are. */
  used: number;
  usedByAll: number;
  /** Its state; undefined: its computer has told of it since in a way this hub cannot read. */
  state: string | undefined;
  /** Since when, by its computer's clock; undefined: that does not say. */
  stateAt: string | undefined;
  /** When its computer last said what its sessions take, by the same clock; undefined: it has not (nor is `cpuPct` known then). */
  readAt: string | undefined;
  /** Something is on its way there, or the owner writes (fleet/note.ts `noteRefusal`). */
  hindered: boolean;
  /** A move to another account was asked for a moment ago: its computer may not have said yet that it starts there. */
  moving: boolean;
  tasked: boolean;
  /** A card about it waits or a prompt for it does, what becomes of its cut work is not settled, or the owner chose otherwise on a card (`holdsBack`). */
  asked: boolean;
  /** What it takes of one core with all it started, by its computer's last word; null or undefined: not known. */
  cpuPct: number | null | undefined;
}

/** Idle for so long by the hub's clock, and by the computer's own, which says since when: either may be hours off. */
const idleFor = ({ now, state, stateAt, readAt }: Seen, ms: number): boolean =>
  state === 'idle' && [now, readAt === undefined ? now : Date.parse(readAt)].every((at) => at - Date.parse(stateAt ?? '') >= ms);

/** Why the owner is asked although this rule stands, or null: it covers the act. */
export function whyAsk(rule: Pick<Kept, 'limit' | 'words'>, seen: Seen): RuleWhy | null {
  if (!rule.limit) return 'no-limit';
  if (seen.words === null || seen.words !== rule.words) return 'changed';
  if (seen.used >= rule.limit.perDay || seen.usedByAll >= RULES_PER_DAY) return 'used-up';
  if (!idleFor(seen, rule.limit.idleHours * HOUR_MS)) return 'not-idle';
  if (seen.tasked) return 'task';
  if (seen.asked) return 'asked';
  if (seen.hindered || seen.moving) return 'in-use';
  return typeof seen.cpuPct === 'number' && seen.cpuPct <= RULES.quietCpuPct ? null : 'running';
}

/**
 * Whether nothing needs this record any more. `there`: its card waits, or one of its workers is on record still: for so long the owner's no
 * holds, however old it is. A card that offers no rule and holds nobody back is dropped at once, so what stays has a tap of the owner's behind it.
 */
export function spent(k: Kept, now: number, there: boolean): boolean {
  if (stands(k, now) || (there && holdsBack(k))) return false;
  if (k.state === 'asked' || k.state === 'draft') return offeredUntil(k, now) === 0;
  return !(now - Date.parse(k.over ?? k.endsAt ?? '') < RULES.keptMs);
}

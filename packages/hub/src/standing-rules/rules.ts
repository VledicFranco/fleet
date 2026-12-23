// What a rule is and when it covers an act (H-10), pure. Every check here fails to the owner: what is missing, unknown or not
// understood is asked, never done.
import { CardAct, RULE_KINDS, RuleLimit, type HeldCredential, type ProtectedKind, type RuleKind, type RuleWhy } from '@fleet/protocol';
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
  /** A record that is over is kept this long: a second tap hears what became of it, and the owner's no about a worker holds. */
  keptMs: 30 * DAY_MS,
  /** A session that takes more CPU than this, in % of one core, has something at work, whatever its prompt box says. */
  quietCpuPct: 10,
} as const;

/**
 * What the hub keeps of one card that asks leave for an act, by the card's id, which is the rule's too. `asked`: no rule was drafted, or
 * none is offered. `draft`: one was, and it is offered once the owner chooses `option`. `standing`: they granted it. The rule and its uses
 * are one value, so they are written together. It grows by optional fields only (ADR-016), and what narrows a rule goes in `limit`:
 * that is read whole or not at all, so an older release never takes a narrower rule for a wider one.
 */
export interface Kept {
  kind: RuleKind;
  domain: string;
  option: string;
  /** The worker the card was about. */
  session: string;
  at: string;
  state: 'asked' | 'draft' | 'declined' | 'standing' | 'ended';
  /** Null: none was drafted, or what is written there is no limit. A rule without one does nothing (AC-5). */
  limit: RuleLimit | null;
  /** As the owner read and granted it. */
  words?: string;
  grantedAt?: string;
  endsAt?: string;
  by?: HeldCredential;
  /** When it was declined or taken back. */
  over?: string;
  uses: Array<{ at: string; session: string }>;
}

const STATES: readonly string[] = ['asked', 'draft', 'declined', 'standing', 'ended'] satisfies Array<Kept['state']>;

/** A record as it is read from the file: one that is none throws, and reads as absent. A limit that is none is kept as null. */
export function readKept(v: unknown): Kept {
  const k = v as Kept;
  const texts = [k?.domain, k?.option, k?.session, k?.at];
  if (!RULE_KINDS.includes(k?.kind) || texts.some((t) => typeof t !== 'string') || !STATES.includes(k.state) || !Array.isArray(k.uses)) throw new Error('not a rule');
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

/** Whether the owner's yes holds now: past its end, or with an end that is no time, it does not. */
export const stands = (k: Kept, now: number): boolean => k.state === 'standing' && Date.parse(k.endsAt ?? '') > now;

const same = (a: Pick<Kept, 'kind' | 'domain'>, b: Pick<Kept, 'kind' | 'domain'>) => a.kind === b.kind && a.domain === b.domain;

/** The rule that stands for this kind of act in this domain: there is never more than one. */
export const standingFor = (all: ReadonlyMap<string, Kept>, what: Pick<Kept, 'kind' | 'domain'>, now: number): [id: string, rule: Kept] | undefined =>
  [...all].find(([, k]) => same(k, what) && stands(k, now));

/** Whether the owner said «Not now» to such a rule lately. */
export const declinedLately = (all: ReadonlyMap<string, Kept>, what: Pick<Kept, 'kind' | 'domain'>, now: number): boolean =>
  [...all.values()].some((k) => same(k, what) && k.state === 'declined' && now - Date.parse(k.over ?? '') < RULES.declinedMs);

/** How many were done in the last 24 hours, by any rule of this kind and domain: one taken back and granted again starts at no new count. */
export const usedLately = (all: ReadonlyMap<string, Kept>, what: Pick<Kept, 'kind' | 'domain'>, now: number): number =>
  [...all.values()].filter((k) => same(k, what)).flatMap((k) => k.uses).filter((u) => !(now - Date.parse(u.at) >= RULES.windowMs)).length;

/** What the hub sees of the worker, and of the rule, at the moment of the act. */
export interface Seen {
  now: number;
  /** The rule as it would read now; null: its domain is gone. */
  words: string | null;
  used: number;
  /** Its state, and since when; undefined: its computer does not say. */
  state: string;
  stateAt: string | undefined;
  /** Something is on its way there, or the owner writes (fleet/note.ts `noteRefusal`). */
  hindered: boolean;
  tasked: boolean;
  /** A card about it waits, or the owner chose otherwise on one. */
  asked: boolean;
  /** What it takes of one core with all it started, by its computer's last word; null or undefined: not known. */
  cpuPct: number | null | undefined;
}

/** Why the owner is asked although this rule stands, or null: it covers the act. */
export function whyAsk(rule: Pick<Kept, 'limit' | 'words'>, seen: Seen): RuleWhy | null {
  if (!rule.limit) return 'no-limit';
  if (seen.words === null || seen.words !== rule.words) return 'changed';
  if (seen.used >= rule.limit.perDay) return 'used-up';
  if (seen.state !== 'idle' || !(seen.now - Date.parse(seen.stateAt ?? '') >= rule.limit.idleHours * HOUR_MS)) return 'not-idle';
  if (seen.tasked) return 'task';
  if (seen.asked) return 'asked';
  if (seen.hindered) return 'in-use';
  return typeof seen.cpuPct === 'number' && seen.cpuPct <= RULES.quietCpuPct ? null : 'running';
}

/** Whether nothing asks for this record any more: no rule that stands, no card that waits, and over for long enough. */
export const spent = (k: Kept, now: number, cardWaits: boolean): boolean =>
  !cardWaits && !stands(k, now) && !(now - Date.parse(k.over ?? k.endsAt ?? k.at) < RULES.keptMs);

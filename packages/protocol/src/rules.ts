// Standing rules (H-10, docs/vision.md D-3): the owner's yes to a kind of act, so that the next one is done and not
// asked. A rule is a typed act from a closed list, never words somebody wrote: what no name here says, no rule can cover. It has a
// limit or it does nothing. The hub keeps the rules, two releases of it read them (ADR-016), and it alone composes a rule's words.
import { z } from 'zod';

/** What a rule may cover. `session.stop`: end idle workers of one domain. Anything new here is the owner's to decide, as what no rule may cover before H-11 is (H-10's AC-4). */
export const RULE_KINDS = ['session.stop'] as const;
export type RuleKind = (typeof RULE_KINDS)[number];
/** What no rule may cover before the owner's device can prove the tap (H-11): money, a word to another person in the owner's name, what cannot be undone, a login outside Fleet. */
export const PROTECTED_KINDS = ['money', 'message', 'irreversible', 'outside-login'] as const;
export type ProtectedKind = (typeof PROTECTED_KINDS)[number];

const option = z.string({ required_error: '"act.option" (the id of the option that is the yes to it) is missing' }).min(1).max(32);

/**
 * What a card of Lysica's asks leave for, by her word: the act she does when the owner chooses `option`. Her word only decides what
 * she may be spared asking; what the hub then does it reads from its own records.
 */
export const CardAct = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('session.stop'), option, session: z.string({ required_error: '"act.session" (the id of the worker) is missing' }).min(1).max(100) }).strict(),
  z.object({ kind: z.enum(PROTECTED_KINDS), option }).strict(),
], { errorMap: (issue, c) => ({ message: issue.code === 'invalid_union_discriminator' ? `"act.kind" must be one of ${[...RULE_KINDS, ...PROTECTED_KINDS].join(', ')}` : c.defaultError }) });
export type CardAct = z.infer<typeof CardAct>;

const whole = (name: string, min: number, max: number) => z.number({ required_error: `"${name}" is missing`, invalid_type_error: `"${name}" must be a number` })
  .int(`"${name}" must be a whole number`).min(min, `"${name}" is under ${min}`).max(max, `"${name}" is over ${max}`);

/** The most that is done in any 24 hours under all the owner's rules together, however many stand: what they were told as they took the risk (ADR-030). No one rule allows more. */
export const RULES_PER_DAY = 10;

/** How far a rule goes. Every part of it is required: a rule without its limit is refused, never taken as without one (AC-5). */
export const RuleLimit = z.object({
  /** How long the worker has done nothing. */
  idleHours: whole('idleHours', 12, 720),
  /** How many in any 24 hours, all rules of the same kind and domain together; and never more than `RULES_PER_DAY` with those of other domains. */
  perDay: whole('perDay', 1, RULES_PER_DAY),
  /** How long the rule stands. */
  days: whole('days', 1, 90),
}).strict();
export type RuleLimit = z.infer<typeof RuleLimit>;

/** Which credential did something: the owner's page (its cookie, which any device inside the VPN gets: ADR-013), the owner's token, or the supervisor's. */
export type HeldCredential = 'page-cookie' | 'owner-token' | 'api-token';

/** A rule Lysica drafted from a card the owner answered: it does nothing until the owner grants it by these very words. */
export interface RuleOffer {
  /** The card it was drafted from, and the rule's id once granted. */
  id: string;
  /** Composed by the hub from the act, the domain and the limit. No word of it is Lysica's, a worker's or anybody's from outside. */
  words: string;
  /** Until when it is offered. */
  until: string;
}

/** A rule that stands. */
export interface StandingRule {
  id: string;
  kind: RuleKind;
  /** The domain's id. */
  domain: string;
  /** As the owner granted it. */
  words: string;
  limit: RuleLimit | null;
  grantedAt: string;
  endsAt: string;
  /** How many were done in the last 24 hours, of `limit.perDay`. */
  used: number;
  /** Why nothing is done under it and the owner is asked: it has no limit, it would read otherwise now, or the supervisor may end no worker there now. */
  problem?: 'no-limit' | 'changed' | 'not-allowed';
}

/** `GET /api/rules`, and what a page is sent (`{t:'rules'}`). */
export interface Rules { rules: StandingRule[]; offers: RuleOffer[] }

/**
 * What the supervisor is told of the rule she drafted on a card. `offered`: once the owner chooses that option. `standing`: one stands
 * for this already, and this act is not in it now (`uncovered`). `declined`: the owner said «Not now» to it lately. `not-allowed`: she may end no
 * worker there now, so a rule would do nothing: it is offered only once the owner lets her. `not-taken`: the question was
 * asked already, and what was drafted first stays. `refused`: no rule may cover this kind of act before H-11.
 */
export const DRAFT_SAID = ['offered', 'standing', 'declined', 'not-allowed', 'not-taken', 'refused'] as const;
export type DraftSaid = (typeof DRAFT_SAID)[number];

/** What `POST /api/cards` answers when a rule of the owner's covered the act: it was done, and there is no card. */
export interface DoneUnderRule { done: true; rule: string; session: string; used: number; perDay: number }

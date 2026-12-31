// Decision cards (H-9, docs/vision.md «Decide»): one question for the owner, whoever asks it, answered in one tap. What an
// asker hands in (NewDecisionCard) and what the hub keeps and sends to every page (DecisionCard). A card never changes
// what it asks: the owner answers what they read, and another question is another card. The hub keeps these, and two
// releases of it read them (ADR-016): they grow by optional fields only.
import { z } from 'zod';
import { WORKER_STEPS } from './idle.ts';
import { Actor } from './model.ts';
import type { RuleWhy } from './rulelog.ts';
import type { DraftSaid } from './rules.ts';

/** How much a card may say, in characters: it is read on a phone, in seconds. */
export const CARD_LIMITS = { what: 200, why: 400, undo: 200, label: 40, cost: 120, from: 80, outside: 2000, outsideParts: 3, options: 4, workstreams: 20 } as const;

const text = (name: string, max: number) => z
  .string({ required_error: `${name} is missing`, invalid_type_error: `${name} must be text` })
  .trim().min(1, `${name} is missing`).max(max, `${name} is longer than ${max} characters`);

const NewOption = z.object({
  /** What the answer names, and what the asker acts on: `deploy`, `wait`. */
  id: text('"id"', 32).regex(/^[a-z0-9][a-z0-9-]*$/, '"id" has small letters, digits and - only'),
  /** The button. Says the outcome, never a bare «Yes». */
  label: text('"label"', CARD_LIMITS.label),
  /** What choosing it costs: money, time, or what is given up. «Nothing» is a cost too. */
  cost: text('"cost"', CARD_LIMITS.cost),
}).strict();

/** Words somebody outside Fleet wrote (a message, a page, a build's output), and who. Data: the page draws them apart and says so. */
export const OutsideWords = z.object({ from: z.string(), text: z.string() });
export type OutsideWords = z.infer<typeof OutsideWords>;

/** The worker a card of Lysica's is about (ADR-038), and the step she would take there: `option` is the owner's yes to it. While it waits she is not told of that worker again. */
const CardWorker = z.object({ session: text('"worker.session" (the id of the worker)', 100), step: z.enum(WORKER_STEPS), option: text('"worker.option" (the id of the option that is the yes to it)', 32) }).strict();

/** The open workstreams and to-dos a card is about, by id (V-17): while it waits, no other card about one of them is asked. None: it is about none, and holds back nothing. */
const ABOUT = `"workstreams" lists 1 to ${CARD_LIMITS.workstreams} of them, each by its number: leave it out when the card is about none`;
const CardWorkstreams = z.array(z.number({ invalid_type_error: ABOUT }).int(ABOUT).min(1, ABOUT), { invalid_type_error: ABOUT }).min(1, ABOUT).max(CARD_LIMITS.workstreams, ABOUT);

/**
 * A card as it is asked for. Every text but `outside` is the asker's own. A field that is not known is refused, never
 * dropped: `money` misspelt would be a money card nobody knows of.
 */
export const NewDecisionCard = z.object({
  /** The question, in one line. */
  what: text('"what" (what is to be decided)', CARD_LIMITS.what),
  why: text('"why" (why it is asked now)', CARD_LIMITS.why),
  options: z.array(NewOption, { required_error: '"options" needs at least two', invalid_type_error: '"options" must be a list' })
    .min(2, '"options" needs at least two').max(CARD_LIMITS.options, `"options" holds at most ${CARD_LIMITS.options}`),
  /** The id of the option the asker would take. */
  recommend: text('"recommend" (the id of the option you would take)', 32),
  /** How the choice is taken back, or that it cannot be. */
  undo: text('"undo" (how it is undone)', CARD_LIMITS.undo),
  outside: z.array(z.object({ from: text('"from" (who wrote it)', CARD_LIMITS.from), text: text('"text"', CARD_LIMITS.outside) }).strict()).max(CARD_LIMITS.outsideParts).optional(),
  /** The last moment an answer is of use. Without it the hub sets one. */
  until: z.string().datetime({ offset: true, message: '"until" must be a time such as 2027-01-31T18:00:00Z' }).optional(),
  worker: CardWorker.optional(),
  workstreams: CardWorkstreams.optional(),
  /** It moves money. Refused until the owner's own device can prove the tap (H-11). */
  money: z.boolean().optional(),
}).strict().superRefine((c, ctx) => {
  if (c.options.length < 2) return; // said already
  const ids = c.options.map((o) => o.id);
  const wrong = (path: string, message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message });
  if (new Set(ids).size < ids.length || new Set(c.options.map((o) => o.label.toLowerCase())).size < ids.length) wrong('options', 'two options have the same "id" or "label"');
  if (c.worker && !ids.includes(c.worker.option)) wrong('worker', `"worker.option" must be the id of one of the options (${ids.join(', ')})`);
  if (!ids.includes(c.recommend)) wrong('recommend', `"recommend" must be the id of one of the options (${ids.join(', ')})`);
});
export type NewDecisionCard = z.infer<typeof NewDecisionCard>;

export const DecisionOption = z.object({ id: z.string(), label: z.string(), cost: z.string() });
export type DecisionOption = z.infer<typeof DecisionOption>;

/** Who waits for the answer, and is told it. `session`: Fleet types it a note. `owner`: nobody, the answer is read back. */
export const CardAsker = z.object({
  kind: z.enum(['session', 'owner']),
  /** The session's name as it was asked. */
  name: z.string(),
  sessionId: z.string().optional(),
  nodeId: z.string().optional(),
});
export type CardAsker = z.infer<typeof CardAsker>;

/** `open` waits for the owner. The others are the end of it: answered, not answered in time, or taken back, as nobody is left to hear it. */
export const CardState = z.enum(['open', 'answered', 'expired', 'withdrawn']);
export type CardState = z.infer<typeof CardState>;

export const DecisionCard = z.object({
  id: z.string(),
  what: z.string(),
  why: z.string(),
  options: z.array(DecisionOption),
  recommend: z.string(),
  undo: z.string(),
  outside: z.array(OutsideWords).optional(),
  worker: z.object({ session: z.string(), step: z.enum(WORKER_STEPS), option: z.string() }).optional().catch(undefined),
  workstreams: CardWorkstreams.optional().catch(undefined),
  /** On a card of Lysica's: whether it asks leave for an act no rule may cover (`PROTECTED_KINDS`, by her word): then no yes to it counts towards how the owner wants workers managed. Absent: a release that did not look made it, and none does either. */
  guarded: z.boolean().optional().catch(undefined),
  asker: CardAsker,
  /** Whose credential made it: the owner's (`human`), or the supervisor's, and then it is Lysica's own (V-8) and goes on to the session that takes her place. */
  by: Actor,
  createdAt: z.string(),
  until: z.string(),
  state: CardState,
  answer: z.object({ option: z.string(), by: Actor, at: z.string() }).optional(),
  withdrawn: z.object({ why: z.string(), at: z.string() }).optional(),
  /** Whether the asker knows how it ended. `waiting`: it is told as soon as it can hear. `lost`: no note of it was taken and none is typed any more; an answered card of Lysica's own is `told` after all if she asks the same again within a week (V-8). Absent: nobody to tell (the owner's own, or one taken back because its session is gone), or not ended. */
  told: z.enum(['waiting', 'told', 'lost']).optional(),
  /** Why the asker does not know yet (`waiting`), or why no note tells it any more (`lost`), in words for the owner. It changes while it waits. */
  untold: z.string().optional(),
});
export type DecisionCard = z.infer<typeof DecisionCard>;

/**
 * What the owner reads on a card besides its question, and answers by, and which workstreams it is about: where one differs, a yes to one card is no yes to the other (V-8). `until` is not of it: when an answer
 * ends says nothing of what it is to.
 */
export const CARD_READ_FIELDS = ['why', 'options', 'recommend', 'undo', 'outside', 'worker', 'workstreams'] as const;
export type CardReadField = (typeof CARD_READ_FIELDS)[number];

/**
 * What `POST /api/cards` answers the supervisor: her card, or with `already` the one of hers that asks this question already (V-8),
 * and then `differs`: the fields, by name alone, in which it is not what was asked for now. With `act` on her request, `rule`: what became of
 * the rule she drafted; and `uncovered`: why she had to ask although one of the owner's stands (H-10).
 */
export type AskedCard = DecisionCard & { already?: boolean; differs?: CardReadField[]; rule?: DraftSaid; uncovered?: RuleWhy };

/**
 * A card read back (`GET /api/cards/:id`). To the supervisor's token alone the hub adds `forYou`: whether it is her own or was asked for the
 * session that is Lysica now, by that session's id, never by a name (a worker may be called Lysica too).
 */
export type ReadCard = DecisionCard & { forYou?: boolean };

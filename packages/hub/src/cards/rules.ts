// What a card must be, how long it waits and how many may (H-9), pure. What is refused is refused whole and says everything
// that is missing, so an asker mends it in one go; the numbers are the owner's attention, which is what a card spends.
import { oneLine } from '@fleet/harness';
import { CARD_READ_FIELDS, NewDecisionCard, type CardAsker, type CardReadField, type DecisionCard } from '@fleet/protocol';
import { HttpError } from '../errors.ts';

const DAY_MS = 86_400_000;

export const CARD_RULES = {
  /** Open at once, in all and from one asker: past either, the next one is refused, and nothing is dropped to make room. */
  open: 20,
  openPerAsker: 5,
  /** How long a card waits when its asker set no end, and the furthest end it may set. */
  waitsMs: 7 * DAY_MS,
  furthestMs: 30 * DAY_MS,
  /** A session that ended this long ago will not hear an answer: its card is taken back. Longer than a move or a release takes. */
  endedMs: 10 * 60_000,
  /** How long the end of a card waits for an asker that cannot hear it. */
  untoldMs: 7 * DAY_MS,
  /** How many times an answer that nothing says was taken is typed into a session. */
  typings: 3,
  /** Ended cards kept to be read back; the audit log has the rest. */
  ended: 200,
} as const;

/** The time of every card's end. */
export const endedAt = (c: DecisionCard): string => c.answer?.at ?? c.withdrawn?.at ?? c.until;

/** Whose cards count together: one session's, the owner's. */
export const askerKey = (a: CardAsker): string => (a.kind === 'session' ? `session:${a.sessionId}` : 'owner');

/** Whether a card is Lysica's own (V-8): made with her credential, whichever of her sessions it was. */
export const isHers = (c: DecisionCard): boolean => c.by === 'supervisor';

/**
 * A question as it is compared: its spacing and the marks it ends with aside, and the two ways to write one accented letter (NFC).
 * Nothing cleverer: "1.2" is not "12", nor "10²" "102", and `Fix` and `fix` are two branches.
 */
const asCompared = (what: string): string => { const t = oneLine(what).normalize('NFC'); return t.replace(/[\s.?!…]+$/u, '') || t; };

/** Whether this card is one of hers that asks this very question. */
const asksThis = (c: DecisionCard, asked: NewDecisionCard): boolean => isHers(c) && asCompared(c.what) === asCompared(asked.what);

/** What the owner reads of each field, to be compared: the options by their id, as their order says nothing. */
const READ: Record<CardReadField, (c: NewDecisionCard) => unknown> = {
  why: (c) => c.why,
  options: (c) => c.options.map((o) => [o.id, o.label, o.cost]).sort(([a], [b]) => (a < b ? -1 : 1)),
  recommend: (c) => c.recommend,
  undo: (c) => c.undo,
  outside: (c) => (c.outside ?? []).map((w) => [w.from, w.text]),
  worker: (c) => (c.worker ? [c.worker.session, c.worker.step, c.worker.option] : null),
  workstreams: (c) => c.workstreams ?? null, // in order, once each (`cleaned`)
};
/**
 * In what the card `kept` differs from what she asks now. What a request does not say of the worker is no difference: the hub writes it on a card that asks leave to end one
 * (ADR-042), and what she leaves out takes nothing from what the owner read. Nor is it one where either names no workstream (V-17): the owner does not read those, so only two that name others tell two matters apart.
 */
const differing = (kept: NewDecisionCard, asked: NewDecisionCard): CardReadField[] =>
  CARD_READ_FIELDS.filter((f) => !(f === 'worker' && !asked.worker) && !(f === 'workstreams' && !(kept.workstreams && asked.workstreams)) && JSON.stringify(READ[f](kept)).normalize('NFC') !== JSON.stringify(READ[f](asked)).normalize('NFC'));

/** Whether the owner answered it and she does not know: its note is on its way, or was given up on, and not so long ago that the answer is stale. */
const unheard = (c: DecisionCard, now: number): boolean =>
  c.state === 'answered' && (c.told === 'waiting' || (c.told === 'lost' && now - Date.parse(endedAt(c)) <= CARD_RULES.untoldMs));

/**
 * The card of hers that asks this question already, and in what it differs from what she asks now; or undefined, and then it is a
 * new card. Only the last card with this `what` (asCompared) counts. Open, it is given back whatever differs, so the owner has one card
 * of a question. Answered and not heard, only when nothing they read differs: their yes is to what they were shown.
 */
export function askedAlready(cards: readonly DecisionCard[], asked: NewDecisionCard, now: number): { card: DecisionCard; differs: CardReadField[] } | undefined {
  const card = cards.filter((c) => asksThis(c, asked)).at(-1);
  if (!card) return undefined;
  const differs = differing(card, asked);
  return card.state === 'open' || (differs.length === 0 && unheard(card, now)) ? { card, differs } : undefined;
}

/** The last card of hers with this question that the owner answered, heard or not (H-10). One that nobody answered since takes nothing of it back. */
export const answeredLast = (cards: readonly DecisionCard[], asked: NewDecisionCard): DecisionCard | undefined =>
  cards.filter((c) => c.state === 'answered' && asksThis(c, asked)).at(-1);

/** Every card of `open` that waits about a workstream this one names too (V-17), and which: all of them, so an asker mends it in one go. */
export function waitingAbout(open: readonly DecisionCard[], asked: Pick<NewDecisionCard, 'workstreams'>): Array<{ card: string; workstreams: number[] }> {
  return open.map((c) => ({ card: c.id, workstreams: (c.workstreams ?? []).filter((id) => asked.workstreams?.includes(id)) })).filter((c) => c.workstreams.length > 0);
}

/** Every text on one line and without what prints as nothing; somebody else's words keep their lines. The workstreams once each, in order. */
function cleaned(c: NewDecisionCard): NewDecisionCard {
  const lines = (s: string) => s.split('\n').map(oneLine).join('\n').replace(/\n{3,}/g, '\n\n');
  return {
    ...c, what: oneLine(c.what), why: oneLine(c.why), undo: oneLine(c.undo),
    options: c.options.map((o) => ({ ...o, label: oneLine(o.label), cost: oneLine(o.cost) })),
    ...(c.outside ? { outside: c.outside.map((w) => ({ from: oneLine(w.from), text: lines(w.text) })) } : {}),
    ...(c.workstreams ? { workstreams: [...new Set(c.workstreams)].sort((a, b) => a - b) } : {}),
  };
}

/** The card that was asked for, with its end; or an HttpError that names all that is missing from it. */
export function readCard(input: unknown, now: number): NewDecisionCard & { until: string } {
  const given = NewDecisionCard.safeParse(input);
  // Read again once cleaned: a line of characters that print as nothing is no undo line.
  const card = given.success ? NewDecisionCard.safeParse(cleaned(given.data)) : given;
  if (!card.success) {
    const said = card.error.issues.map((i) => (i.path[0] === 'options' && typeof i.path[1] === 'number' ? `option ${i.path[1] + 1}: ${i.message}` : i.message));
    throw new HttpError(400, `not a decision card: ${said.join('; ')}`);
  }
  if (card.data.money) throw new HttpError(403, 'a card that moves money needs proof from your own device, which Fleet cannot ask for yet (H-11)');
  const until = card.data.until === undefined ? now + CARD_RULES.waitsMs : Date.parse(card.data.until);
  if (!(until > now)) throw new HttpError(400, 'not a decision card: "until" is over already, or is no time');
  if (until > now + CARD_RULES.furthestMs) throw new HttpError(400, 'not a decision card: "until" is more than 30 days away');
  return { ...card.data, until: new Date(until).toISOString() };
}

/** Why one more card from this asker may not wait, or null. `open` are those that do. */
export function fullRefusal(open: readonly DecisionCard[], asker: CardAsker): string | null {
  if (open.filter((c) => askerKey(c.asker) === askerKey(asker)).length >= CARD_RULES.openPerAsker) return `${CARD_RULES.openPerAsker} cards from ${asker.name} wait for the owner already: ask again when one is answered`;
  return open.length >= CARD_RULES.open ? `${CARD_RULES.open} cards wait for the owner already: ask again when one is answered` : null;
}

/** The ended cards that are no longer kept: all but the newest, and never one whose asker is still to be told. */
export function forgotten(cards: readonly DecisionCard[]): DecisionCard[] {
  return cards.filter((c) => c.state !== 'open' && c.told !== 'waiting').sort((a, b) => endedAt(b).localeCompare(endedAt(a))).slice(CARD_RULES.ended);
}

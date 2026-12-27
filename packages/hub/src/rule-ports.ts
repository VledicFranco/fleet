// What the owner's standing rules (H-10), and who sees that no worker stands still (ADR-038), ask of the hub's other parts, bound in this one place: parts.ts runs it, and so do the api folder's
// tests, so that what keeps a rule off a worker, and how one is stopped, is tested as it runs.
import { LEAVE_HOURS, type DecisionCard, type WorkerStep } from '@fleet/protocol';
import type { CardDesk } from './cards/index.ts';
import type { Cuts } from './cuts/index.ts';
import { messageComing, type Hub } from './fleet/index.ts';
import type { IdlePorts } from './idle/index.ts';
import type { RulePorts } from './standing-rules/index.ts';
import { stopSession, type TaskRunner } from './tasks/index.ts';

/** A card about a worker: one it asked, or one of Lysica's that names it (ADR-038). The hub's own question what should become of one holds no rule back: the rule says it. */
const about = (c: DecisionCard, session: string): boolean => c.asker.sessionId === session || (c.by !== 'system' && c.worker?.session === session);

/** A card that only names a worker keeps Lysica from being told of it for a day, as «leave it» does at most: it may wait for thirty. The hub's own question is on its record (idle/rules.ts), and says that it is idle, no more. */
const keepsQuiet = (c: DecisionCard, session: string, now: number): boolean => about(c, session) && (c.asker.sessionId === session || now - Date.parse(c.createdAt) < LEAVE_HOURS.max * 3_600_000);

/**
 * A card of Lysica's that names a worker and waits, however long: the owner is asked what becomes of that worker, so the hub asks no question of its own beside it and takes one back that
 * it had asked (ADR-042). Hers by the credential that made it, never by a name; and it names a worker only in `worker`, which says the step that is asked for there, never by a word in its text.
 */
const names = (c: DecisionCard, session: string): boolean => c.state === 'open' && c.by === 'supervisor' && c.worker?.session === session;

/** Whether its answer is the yes to this step for that worker. */
const chose = (c: DecisionCard, session: string, step: WorkerStep): boolean => c.worker?.session === session && c.worker.step === step && c.worker.option === c.answer?.option;

type Workers = Pick<TaskRunner['workers'], 'stoppedByHand'>;

export const rulePorts = (hub: Hub, cards: CardDesk, cuts: Pick<Cuts, 'holds'>, workers: Workers, staysPut: (session: string) => boolean = () => false): RulePorts => ({
  card: (id) => cards.find(id),
  waits: (id) => cuts.holds(id) || staysPut(id) || cards.shown().some((c) => about(c, id)) || hub.db.pendingSuggestions().some((x) => x.sessionId === id),
  coming: (id) => messageComing(hub, id),
  stop: (s) => stopSession(hub, workers, s),
});

/** The question what becomes of one is the hub's own: nobody is told the answer, it is done. */
export const idlePorts = (hub: Hub, cards: CardDesk, cuts: Pick<Cuts, 'holds'>, workers: Workers, now: () => number = Date.now): IdlePorts => ({
  asked: () => {
    const all = cards.list(), shown = all.filter((c) => c.state === 'open' || c.told === 'waiting'), at = now(), suggested = new Set(hub.db.pendingSuggestions().map((x) => x.sessionId));
    return {
      waits: (id) => (cuts.holds(id) ? 'cut-work' : shown.some((c) => keepsQuiet(c, id, at)) ? 'card' : suggested.has(id) ? 'suggestion' : null),
      named: (id) => all.some((c) => names(c, id)),
      answered: (id, but) => Math.max(0, ...all.filter((c) => c.answer?.by === 'human' && about(c, id) && !(but && chose(c, id, but))).map((c) => Date.parse(c.answer!.at) || 0)),
    };
  },
  coming: (id) => messageComing(hub, id),
  stop: (s) => stopSession(hub, workers, s),
  ask: (card) => cards.ask(card, 'system'),
  card: (id) => cards.find(id),
  takeBack: (id, why) => cards.takeBack(id, why),
});

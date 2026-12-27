// What the owner's standing rules (H-10), and who sees that no worker stands still (ADR-038), ask of the hub's other parts, bound in this one place: parts.ts runs it, and so do the api folder's
// tests, so that what keeps a rule off a worker, and how one is stopped, is tested as it runs.
import type { DecisionCard } from '@fleet/protocol';
import type { CardDesk } from './cards/index.ts';
import type { Cuts } from './cuts/index.ts';
import { messageComing, type Hub } from './fleet/index.ts';
import type { IdlePorts } from './idle/index.ts';
import type { RulePorts } from './standing-rules/index.ts';
import { stopSession, type TaskRunner } from './tasks/index.ts';

/** A card about a worker: one it asked, or one that names it (ADR-038). */
const about = (c: DecisionCard, session: string): boolean => c.asker.sessionId === session || c.worker?.session === session;

type Workers = Pick<TaskRunner['workers'], 'stoppedByHand'>;

export const rulePorts = (hub: Hub, cards: CardDesk, cuts: Pick<Cuts, 'holds'>, workers: Workers): RulePorts => ({
  card: (id) => cards.find(id),
  waits: (id) => cuts.holds(id) || cards.shown().some((c) => about(c, id)) || hub.db.pendingSuggestions().some((x) => x.sessionId === id),
  coming: (id) => messageComing(hub, id),
  stop: (s) => stopSession(hub, workers, s),
});

/** The question what becomes of one is the hub's own: nobody is told the answer, it is done. */
export const idlePorts = (hub: Hub, cards: CardDesk, cuts: Pick<Cuts, 'holds'>, workers: Workers): IdlePorts => ({
  waits: (id) => (cuts.holds(id) ? 'cut-work' : cards.shown().some((c) => about(c, id)) ? 'card' : hub.db.pendingSuggestions().some((x) => x.sessionId === id) ? 'suggestion' : null),
  coming: (id) => messageComing(hub, id),
  stop: (s) => stopSession(hub, workers, s),
  ask: (card) => cards.ask(card, 'system'),
  card: (id) => cards.find(id),
  takeBack: (id, why) => cards.takeBack(id, why),
});

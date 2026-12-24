// What the owner's standing rules ask of the hub's other parts (H-10), bound in this one place: parts.ts runs it, and so do the api folder's
// tests, so that what keeps a rule off a worker, and how one is stopped, is tested as it runs.
import type { CardDesk } from './cards/index.ts';
import type { Cuts } from './cuts/index.ts';
import { messageComing, type Hub } from './fleet/index.ts';
import type { RulePorts } from './standing-rules/index.ts';
import { stopSession, type TaskRunner } from './tasks/index.ts';

export const rulePorts = (hub: Hub, cards: CardDesk, cuts: Pick<Cuts, 'holds'>, workers: Pick<TaskRunner['workers'], 'stoppedByHand'>): RulePorts => ({
  card: (id) => cards.find(id),
  waits: (id) => cuts.holds(id) || cards.shown().some((c) => c.asker.sessionId === id) || hub.db.pendingSuggestions().some((x) => x.sessionId === id),
  coming: (id) => messageComing(hub, id),
  stop: (s) => stopSession(hub, workers, s),
});

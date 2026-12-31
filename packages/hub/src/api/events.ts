// The outside events' routes (ADR-020, docs/spec.md «Outside events»), the owner's and Lysica's alike: what waits, one
// event whole, and the decision about one. Who decided is the credential's to say. Lysica's decisions do not pass the
// provenance gate: whoever decides an event has just read it, and what a decision writes (V-17: the event on the timeline it is attached to) is in the hub's own hand and
// marked as outside text, so it raises nobody's trust in anything. What she does about it passes the gate, which only records for now (A-2).
import { EVENT_LIMITS, EventState, EventTriage } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { EventDesk, EventTeller } from '../events/index.ts';
import type { WebhookSource } from '../webhook/index.ts';
import type { Ctx, Router } from './router.ts';

/** The desk the sources bring to, the one source that is a route, and who tells Lysica that something waits (E-12); null on a hub that runs without them (a test). */
export interface EventDeps { desk: EventDesk | null; webhooks: WebhookSource | null; teller: EventTeller | null }
export const NO_EVENTS: EventDeps = { desk: null, webhooks: null, teller: null };

export function eventRoutes(r: Router, desk: EventDesk | null): void {
  const need = (): EventDesk => { if (!desk) throw new HttpError(503, 'this hub takes no outside events'); return desk; };
  const idOf = (c: Ctx): number => {
    const n = Number(c.params[0]);
    if (!Number.isSafeInteger(n) || n < 1) throw new HttpError(400, 'an event id is a whole number');
    return n;
  };
  /** `limit=0` asks for the count alone; anything that is no number is the default. */
  const limitOf = (v: string | null): number => (v !== null && /^\d+$/.test(v) ? Math.min(Number(v), EVENT_LIMITS.list) : EVENT_LIMITS.list);

  r.route('GET', '/api/events', (c) => {
    const q = c.url.searchParams;
    const state = EventState.safeParse(q.get('state') || 'waiting');
    if (!state.success) throw new HttpError(400, `state is one of ${EventState.options.join(', ')}`);
    return need().list({ state: state.data, source: q.get('source') || undefined, limit: limitOf(q.get('limit')) });
  });
  r.route('GET', '/api/events/:id', (c) => need().get(idOf(c)));
  r.route('POST', '/api/events/:id/triage', (c) => {
    const t = EventTriage.safeParse(c.body);
    if (!t.success) throw new HttpError(400, t.error.issues[0].message);
    return need().triage(idOf(c), t.data, c.actor);
  });
}

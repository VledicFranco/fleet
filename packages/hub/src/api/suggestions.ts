// What an observe-only supervisor (Lysica, ADR-006) leaves for the owner: a prompt for a worker that waits for the
// owner to accept it (it is then typed as the owner) or dismiss it. Owner only.
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { mustSession, refs } from './common.ts';
import type { Router } from './router.ts';

export function suggestionRoutes(r: Router, hub: Hub): void {
  r.route('GET', '/api/suggestions', () => ({ suggestions: hub.db.pendingSuggestions() }));
  r.route('POST', '/api/suggestions/:id/accept', async (c) => {
    const sug = hub.db.suggestion(Number(c.params[0]));
    if (!sug || sug.status !== 'pending') throw new HttpError(404, 'no pending suggestion');
    const s = mustSession(hub, sug.sessionId);
    hub.markHuman(s.id);
    const r = await hub.rpc(s.nodeId, 'session.submit', { sessionId: s.id, text: sug.text });
    hub.suggestionChanged(hub.db.resolveSuggestion(sug.id, 'accepted')!);
    hub.audit(c.actor, 'suggestion.accept', refs(s), { text: sug.text.slice(0, 2000), accepted: r.accepted });
    return { ok: true, accepted: r.accepted };
  }, true);
  r.route('POST', '/api/suggestions/:id/dismiss', async (c) => {
    const sug = hub.db.suggestion(Number(c.params[0]));
    if (!sug || sug.status !== 'pending') throw new HttpError(404, 'no pending suggestion');
    hub.suggestionChanged(hub.db.resolveSuggestion(sug.id, 'dismissed')!);
    hub.audit(c.actor, 'suggestion.dismiss', { sessionId: sug.sessionId });
    return { ok: true };
  }, true);
}

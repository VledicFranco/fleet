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
    // Claimed before the node is asked: a suggestion settled meanwhile (a task that ended dismisses its own) is never
    // revived by a slow submit; one whose submit fails goes back to pending.
    const claimed = hub.db.resolveSuggestion(sug.id, 'accepted');
    if (!claimed) throw new HttpError(404, 'no pending suggestion');
    hub.markHuman(s.id);
    let r: { accepted: boolean };
    try {
      r = await hub.rpc(s.nodeId, 'session.submit', { sessionId: s.id, text: sug.text });
    } catch (e) {
      const back = hub.db.reopenSuggestion(sug.id);
      if (back) hub.suggestionChanged(back);
      throw e;
    }
    hub.suggestionChanged(claimed);
    hub.audit(c.actor, 'suggestion.accept', refs(s), { text: sug.text.slice(0, 2000), accepted: r.accepted });
    return { ok: true, accepted: r.accepted };
  }, true);
  r.route('POST', '/api/suggestions/:id/dismiss', async (c) => {
    const sug = hub.db.suggestion(Number(c.params[0]));
    if (!sug || sug.status !== 'pending') throw new HttpError(404, 'no pending suggestion');
    const done = hub.db.resolveSuggestion(sug.id, 'dismissed');
    if (!done) throw new HttpError(404, 'no pending suggestion');
    hub.suggestionChanged(done);
    hub.audit(c.actor, 'suggestion.dismiss', { sessionId: sug.sessionId });
    return { ok: true };
  }, true);
}

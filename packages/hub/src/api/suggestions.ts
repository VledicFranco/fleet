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
    // Claimed as `sending` before the node is asked, so no one settles it twice and a task waiting on it still counts it
    // as pending. If the text surely did not arrive (the node refused, or was offline before anything was sent) it goes
    // back to pending; if it may have arrived (a timeout, a link lost mid-call) it counts as accepted, so a second
    // click cannot type it twice, and the audit says the outcome is unknown.
    const claimed = hub.db.claimSuggestion(sug.id);
    if (!claimed) throw new HttpError(404, 'no pending suggestion');
    hub.suggestionChanged(claimed);
    hub.markHuman(s.id);
    let r: { accepted: boolean };
    try {
      r = await hub.rpc(s.nodeId, 'session.submit', { sessionId: s.id, text: sug.text });
    } catch (e) {
      const notSent = e instanceof HttpError && (e.status < 500 || /is offline$/.test(e.message));
      const after = notSent ? hub.db.reopenSuggestion(sug.id) : hub.db.resolveSuggestion(sug.id, 'accepted');
      if (after) hub.suggestionChanged(after);
      if (!notSent) hub.audit(c.actor, 'suggestion.accept', refs(s), { text: sug.text.slice(0, 2000), accepted: 'unknown' });
      throw e;
    }
    const done = hub.db.resolveSuggestion(sug.id, 'accepted');
    if (done) hub.suggestionChanged(done);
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

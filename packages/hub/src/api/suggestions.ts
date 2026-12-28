// What an observe-only supervisor (Lysica, ADR-008) leaves for the owner: a prompt for a worker that waits for the
// owner to accept it (it is then typed as the owner, but only where a prompt of hers may go: A-23) or dismiss it. Owner only. Either is an
// answer of theirs (answers.ts): sent again with its mark it is told what it was the first time.
import type { RpcResults } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import type { Hub } from '../fleet/index.ts';
import { Answers } from './answers.ts';
import { mustSession, mustTakePrompt, refs } from './common.ts';
import type { Router } from './router.ts';

export function suggestionRoutes(r: Router, hub: Hub): void {
  const answers = new Answers(hub);
  r.route('GET', '/api/suggestions', () => ({ suggestions: hub.db.pendingSuggestions() }));
  r.route('POST', '/api/suggestions/:id/accept', (c) => answers.once(c, async (): Promise<{ ok: boolean } & Partial<RpcResults['session.submit']>> => {
    // A note of Fleet's on its way in goes first, before anything is decided, as for any prompt (fleet/hub.ts `telling`).
    await hub.telling.get(hub.db.suggestion(Number(c.params[0]))?.sessionId ?? '');
    const sug = hub.db.suggestion(Number(c.params[0]));
    if (!sug || sug.status !== 'pending') throw new HttpError(404, 'no pending suggestion');
    const s = mustSession(hub, sug.sessionId);
    // Claimed as `sending` before the node is asked, so no one settles it twice and a task waiting on it still counts it
    // as pending. If the text surely did not arrive (the node refused, or was offline before anything was sent) it goes
    // back to pending; if it may have arrived (a timeout, a link lost mid-call) it counts as accepted, so a second
    // click cannot type it twice, and the audit says the outcome is unknown.
    mustTakePrompt(hub, s, c.actor, sug.text);
    const claimed = hub.db.claimSuggestion(sug.id);
    if (!claimed) throw new HttpError(404, 'no pending suggestion');
    hub.suggestionChanged(claimed);
    // Audited at the claim, so even a hub that stops mid-delivery leaves the owner's acceptance in the trail.
    hub.audit(c.actor, 'suggestion.accept', refs(s), { suggestion: sug.id, text: sug.text.slice(0, 2000) });
    hub.markHuman(s.id);
    let r: RpcResults['session.submit'];
    try {
      r = await hub.rpc(s.nodeId, 'session.submit', { sessionId: s.id, text: sug.text, by: 'supervisor' });
    } catch (e) {
      const unsent = e instanceof HttpError && e.unsent;
      // A task that ended meanwhile withdrew it (dismissed): reopening finds nothing to reopen, and it stays withdrawn.
      const after = unsent ? hub.db.reopenSuggestion(sug.id) : hub.db.resolveSuggestion(sug.id, 'accepted');
      if (after) hub.suggestionChanged(after);
      const kind = !unsent ? 'suggestion.unknown' : after ? 'suggestion.undelivered' : 'suggestion.withdrawn';
      hub.audit('system', kind, refs(s), { suggestion: sug.id, reason: e instanceof Error ? e.message : String(e), ...(kind === 'suggestion.unknown' ? { withdrawn: after === null } : {}) });
      throw e;
    }
    const done = hub.db.resolveSuggestion(sug.id, 'accepted');
    if (done) hub.suggestionChanged(done);
    // Typed: whether Claude took the prompt, and whether its task withdrew it meanwhile (it stays dismissed, yet was typed).
    hub.audit('system', 'suggestion.delivered', refs(s), { suggestion: sug.id, ...r, withdrawn: done === null });
    return { ok: true, ...r };
  }, (first) => first ?? { ok: true }), true);
  r.route('POST', '/api/suggestions/:id/dismiss', (c) => answers.once(c, () => {
    const sug = hub.db.suggestion(Number(c.params[0]));
    if (!sug || sug.status !== 'pending') throw new HttpError(404, 'no pending suggestion');
    const done = hub.db.resolveSuggestion(sug.id, 'dismissed');
    if (!done) throw new HttpError(404, 'no pending suggestion');
    hub.suggestionChanged(done);
    hub.audit(c.actor, 'suggestion.dismiss', { sessionId: sug.sessionId });
    return { ok: true };
  }, () => ({ ok: true })), true);
}

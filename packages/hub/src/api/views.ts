// A session's browser over REST (W-2, ADR-040): the owner takes it and hands it back (the owner alone; the supervisor gets
// 403), and what it shows is read as text, by the owner and by the supervisor where that browser is one she could have
// been given (rules/views.ts lookRefusal). Both are audited by name alone: never an address, a title or a word of the page.
// Watching it live is the page socket's (views/); the supervisor's read is outside text, which the provenance gate counts
// by its tool (`fleet_browser_look`, rules/supervisor-gate.ts toolIntegrity). A read that fails is said in the hub's own
// words: what a computer says of a page it could not read may quote the page, and an error is read outside the marks.
import type { SessionInfo } from '@fleet/protocol';
import { HttpError } from '../errors.ts';
import { outcome, type Hub } from '../fleet/index.ts';
import { browserProfile, LOOK_UNREAD, lookRefusal, profileKey, viewRefusal } from '../rules/index.ts';
import { mustSession, refs } from './common.ts';
import type { Router } from './router.ts';

/** The session, once its browser can be asked about: it has one (409) on a computer that shows browsers (409). */
function mustBrowse(hub: Hub, id: string): SessionInfo {
  const s = mustSession(hub, id);
  const refused = viewRefusal(s, hub.views.can(s.nodeId));
  if (refused) throw new HttpError(409, refused);
  return s;
}

export function viewRoutes(r: Router, hub: Hub): void {
  // The owner takes the browser (its session's own browser tools wait meanwhile) or hands it back. Owner only: what
  // they do there is done with their logins. The page hands it back as its view closes; nothing else on the hub does (the node ends a hold nobody moves in).
  r.route('POST', '/api/sessions/:id/browser/hold', async (c) => {
    const s = mustBrowse(hub, c.params[0]);
    if (typeof c.body.on !== 'boolean') throw new HttpError(400, 'on must be true or false');
    const record = hub.audit(c.actor, 'browser.hold', refs(s), { on: c.body.on });
    const { held } = await outcome(record, () => hub.rpc(s.nodeId, 'browser.hold', { sessionId: s.id, on: c.body.on as boolean }));
    return { held };
  }, true);
  // What the tab in front holds, as text. The audit names the browser (its profile, the session it joined), never the page.
  r.route('GET', '/api/sessions/:id/browser', async (c) => {
    const s = mustBrowse(hub, c.params[0]);
    const find = (id: string) => hub.sessions.get(id);
    // What the hub has of it may be over: its computer has yet to report on this link, or tells of it, or of the one whose browser it joined, in a way this hub cannot read,
    // that one known from before or not: a helper that ended says nothing of the browser it was in, which is open as long as the session it joined runs.
    const join = s.browser?.join, host = join === undefined ? undefined : find(join);
    const old = !hub.reported.has(s.nodeId) || hub.unread.since(s) || (join !== undefined && (host ? hub.unread.since(host) : !hub.gone(s.nodeId, join)));
    const refused = lookRefusal(c.actor, s, find, (profile) => hub.db.profiles.get(s.nodeId, profileKey(profile)), hub.commander(), old);
    if (refused) throw new HttpError(refused.status, refused.error);
    const record = hub.audit(c.actor, 'browser.look', refs(s), { profile: browserProfile(s, find), ...(s.browser?.join === undefined ? {} : { join: s.browser.join }) });
    // Whatever its computer answered a failed read with stays there: the status says what kind of failure, the words are Fleet's.
    const { open, url, title, text, cut, tabs } = await outcome(record, () => hub.rpc(s.nodeId, 'browser.look', { sessionId: s.id })).catch((e: unknown) => {
      throw new HttpError(e instanceof HttpError ? e.status : 502, LOOK_UNREAD);
    });
    return { open, url, title, text, cut, tabs };
  });
}

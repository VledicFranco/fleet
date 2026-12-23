// The owner's answer to a permission a session asks for. It names the question it was given to: a session can ask
// something else between the look and the tap, and the hub then refuses the answer instead of handing it to that.
import type { SessionInfo } from '@fleet/protocol';
import { post, unanswered } from './api.ts';

/** 1: yes. 2: the yes that also allows what comes after («don't ask again», accepted edits, auto mode for a plan). 3: no. */
export const answer = (s: Pick<SessionInfo, 'id' | 'pendingPermission'>, choice: 1 | 2 | 3) =>
  post(`/api/sessions/${encodeURIComponent(s.id)}/answer`, { choice, ...(s.pendingPermission ? { asked: s.pendingPermission } : {}) });

/** The same where the page cannot look whether it is still asked (a plugin's card, a connection to try again); the reason stands under it. */
export const notAnswered = (e: unknown): string => (unanswered(e) ? 'Your answer may not have arrived' : 'Your answer did not go through');

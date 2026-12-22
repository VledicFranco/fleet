// What the hub writes down (the audit log, the registry it keeps for a restart) of a permission that is asked for: the node's
// `brief`, which never holds the values given to a tool Fleet does not know (one can be a password typed into a page, ADR-010
// §4). The whole question is for whoever answers it, and stays in memory. And which answer of the supervisor's it takes while a
// question waits: only one to the question she was shown (A-3, ADR-024).
import { KEYS, sameQuestion, type Actor, type Asked, type SessionInfo } from '@fleet/protocol';

/** A node of an older release sends no brief, and its summary holds no such values. */
export const writtenDown = (p: Asked): Asked => ({ tool: p.tool, summary: p.brief ?? p.summary, ...(p.at ? { at: p.at } : {}) });

/** The choice that is a no: the only answer that allows nothing. */
export const NO_CHOICE = 3;

/** Whether what is typed is the no: Esc alone. With anything beside it, it can be a yes. */
export const keysAreNo = (data: string): boolean => data === KEYS.esc;

/** Whether what was typed can have answered a permission's menu: it holds an Enter, a digit or shift-tab, or ends with Esc. */
export const keysCanAnswer = (data: string): boolean => /[\r\d]|\x1b(?:\[Z|$)/.test(data);

const UNREAD = 'Read what it asks with fleet_last_message first, then decide: a yes is taken only to the question that read showed you';

/**
 * Why the hub refuses the supervisor's answer or keys, or null. Her status tells that a question waits and for which tool, never
 * its words (A-3), so while a session waits at a question the hub holds the words of, she says yes only to the one a read that
 * counts last served her of that session (`shown`, api/shown.ts): never to one she was not shown, nor to one asked since.
 * `no`: a no (`NO_CHOICE`, `keysAreNo`), always taken. A question the hub holds no words of was never in her status either, and is
 * answered as it was before A-3 (ADR-007, «Her keys and answers where no read is asked for»). The owner is never held to it.
 */
export function blindRefusal(actor: Actor, no: boolean, shown: Asked | undefined, s: Pick<SessionInfo, 'pendingPermission'>): string | null {
  return actor !== 'supervisor' || no || !s.pendingPermission || sameQuestion(shown, s.pendingPermission) ? null : UNREAD;
}

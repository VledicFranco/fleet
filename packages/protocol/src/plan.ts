// An account whose plan has ended or is unpaid: Claude Code refuses every turn on it, and says so. It is `depleted` as one out of usage is, so whatever keeps work
// away from that one keeps it away from this one, in an older Fleet too; what tells the two apart is `depletedReason`, which holds the refusal's words, and
// nobody knows when it ends (`depletedUntil` null). The node, the hub and the page all ask here. Pure; it imports types alone.
import type { AccountInfo } from './model.ts';

/** Whether these words, of an account's `depletedReason` or a session's `limitHit`, are Claude Code's refusal of a plan (`@fleet/claude` `planRefusal` gives them) and no limit's notice. */
export const planRefused = (words: string | null | undefined): boolean => /^Claude Code (?:can't use your Claude subscription|isn't included in your plan)\b/.test(words ?? '');

/** Whether Claude Code refuses this account now for its plan. */
export const accountRefused = (a: Pick<AccountInfo, 'status' | 'depletedReason'>): boolean => a.status === 'depleted' && planRefused(a.depletedReason);

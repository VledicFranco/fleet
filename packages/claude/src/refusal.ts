// Claude Code's refusal of an account whose plan has ended or is unpaid, as 2.1.356 to 2.1.358 have it in their strings; the first was seen on a live screen:
//   Claude Code can't use your Claude subscription, usually because your plan has ended or a payment is past due · Pay or renew at https://… (if you just paid, try again shortly)
//   Claude Code can't use your Claude subscription, usually because your organization's payment is past due, its plan has ended, or you don't have a seat that includes Claude Code · Ask an owner …
//   Claude Code isn't included in your plan · Upgrade to Pro to keep going: https://… (if you just paid, try again shortly)
// It is told by the StopFailure hook alone. The screen never says it: it draws there behind «⎿», where a tool's output and what the owner pasted stand too, and
// an account taken for an ended plan has no hour at which it comes back by itself, as one that a limit's notice stopped has.

const REFUSAL = /^(Claude Code (?:can't use your Claude subscription, usually because [^·]{1,300}?|isn't included in your plan))(?: ?·.*)?$/;

/**
 * The refusal's own words where all of `said`, the message of a turn that failed, is one, or null: in the middle of a sentence they are somebody's. What it offers
 * behind «·», an address too, is left out: it is never followed. The same words wherever its lines are broken. `@fleet/protocol` `planRefused` knows them again.
 */
export const planRefusal = (said: string): string | null => REFUSAL.exec(said.replace(/\s+/g, ' ').trim())?.[1] ?? null;

// Which computer that answers is not read (H-22): one pure rule over what the page that reads sees (takes.tsx feeds it and reads it), with no clock and no
// request in it. A reading that does not name a computer that answers leaves «No decision waits.» unsaid, and one that never reports (its readings fail, or
// it is from before O-12) would leave it unsaid for good with nothing to say why: once no reading has named it for longer than a report may take, the page names it.

/**
 * As long as a computer may take to be named: the hub leaves a report out once it is this old (STALE_MS in packages/hub/src/fleet/resources.ts), and a computer
 * reports every 10 s, 100 s apart at most where its reading is slow (packages/node/src/resources/rules.ts). One no reading names for longer does not report.
 */
export const REPORT_MS = 120_000;

/** `online`: the computers that answer. `since`: of those that the last reading the page took did not name, when the first reading that did not name it was taken. */
export interface Unread { online: ReadonlySet<string>; since: ReadonlyMap<string, number> }

export const NONE_UNREAD: Unread = { online: new Set(), since: new Map() };

/**
 * What the page sees. `answer`: these computers answer now. `read`: the page took a reading at `at`, and it names these; a reading that failed is none, and is
 * not told. `anew`: the page is left or seen again, or the hub went or came back: what was read before says nothing of now.
 */
export type Seen = { t: 'answer'; online: readonly string[] } | { t: 'read'; at: number; names: readonly string[] } | { t: 'anew' };

export function seen(s: Unread, e: Seen): Unread {
  switch (e.t) {
    // One that answers no more is forgotten; one that answers anew counts from the first reading that does not name it.
    case 'answer': return { online: new Set(e.online), since: new Map([...s.since].filter(([id]) => e.online.includes(id))) };
    // One the reading names is forgotten; one it does not name counts from the first reading since then that did not.
    case 'read': return { ...s, since: new Map([...s.online].filter((id) => !e.names.includes(id)).map((id) => [id, s.since.get(id) ?? e.at])) };
    default: return { ...s, since: new Map() };
  }
}

/**
 * The computers that are not read at `now`. The rule, which unread.test.ts holds at every state of every order of the events above, up to six of them with two
 * computers: a computer is not read exactly when it answers, the last reading the page took did not name it, and the first reading of that unbroken run of
 * readings that did not name it is more than 120 s old. A run begins anew as the computer comes to answer, as the page is left or seen again, and as the hub
 * goes or comes back.
 */
export function notRead(s: Unread, now: number): string[] {
  return [...s.since].filter(([, at]) => now - at > REPORT_MS).map(([id]) => id);
}

// Which computer that answers is not read (H-22): one pure rule over what the page that reads sees (takes.tsx feeds it and reads it), with no clock and no
// request in it. A reading that does not name a computer that answers leaves «No decision waits.» unsaid, and one that never reports (its readings fail, or
// it is from before O-12) would leave it unsaid for good with nothing to say why: a reading that leaves out a computer whose link the page has known for longer
// than a report may take names it. The wait belongs to the computer's link, not to the look: a page that is left and seen again has known the link all the while.

/**
 * As long as a computer may take to be named: the hub leaves a report out once it is this old (STALE_MS in packages/hub/src/fleet/resources.ts), and a computer
 * reports every 10 s, 100 s apart at most where its reading is slow (packages/node/src/resources/rules.ts). One that a reading leaves out though it has been
 * linked for longer does not report.
 */
export const REPORT_MS = 120_000;

/**
 * A computer that answers, and its link to the hub: what the hub says of when it linked (`connectedAt`, set anew at every hello and by nothing else:
 * packages/hub/src/fleet/hub.ts `nodeHello`). It is the hub's clock, so it is an identity and nothing else here: never compared with the page's own.
 */
export interface Link { id: string; link: string }

/**
 * `links`: of each computer that answers, the link it has and when the page first saw that link, by the page's clock. `said`: the computers that the last
 * reading taken says are not read; none once that reading stands no more.
 */
export interface Unread { links: ReadonlyMap<string, { link: string; since: number }>; said: readonly string[] }

export const NONE_UNREAD: Unread = { links: new Map(), said: [] };

/**
 * What the page sees. `answer`: at `at`, these computers answer, each by this link. `read`: the page took a reading at `at` that answered, and it names these.
 * `lost`: no reading stands any more: one failed, the hub went away, or the page was left.
 */
export type Seen = { t: 'answer'; at: number; online: readonly Link[] } | { t: 'read'; at: number; names: readonly string[] } | { t: 'lost' };

export function seen(s: Unread, e: Seen): Unread {
  switch (e.t) {
    case 'answer': {
      // A link the page knows keeps when it was first seen; another one begins anew; a computer that answers no more is forgotten, as if it never had one.
      const links = new Map(e.online.map((c) => { const had = s.links.get(c.id); return [c.id, had?.link === c.link ? had : { link: c.link, since: e.at }]; }));
      // What was said of a link that is gone is said no more: the reading was of that link.
      return { links, said: s.said.filter((id) => links.get(id) === s.links.get(id)) };
    }
    // Only a reading says it, and of each computer it leaves out by itself: whatever one before it said is gone.
    case 'read': return { ...s, said: [...s.links].filter(([id, l]) => !e.names.includes(id) && e.at - l.since > REPORT_MS).map(([id]) => id) };
    // The links stand: a page that is left, or whose hub was away, has known them all the while.
    default: return { ...s, said: [] };
  }
}

/**
 * The computers that are not read. The rule, which unread.test.ts holds at every state of every order of the events above, up to five of them with two computers
 * and two links each: a computer is not read exactly when the last reading taken answered, none failed since and neither did the hub go away nor was the page
 * left, that reading left the computer out, the computer answers, and the page had known its present link for more than 120 s at that reading.
 */
export const notRead = (s: Unread): readonly string[] => s.said;

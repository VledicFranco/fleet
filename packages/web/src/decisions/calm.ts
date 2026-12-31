// What the page says where no amber count stands (H-22): that no decision waits, and only while it can know that. Never that
// nothing needs the owner: Fleet cannot know what does. Pure.

/** A computer as the claim needs it: its name, whether it answers, and whether it starts no new worker until the owner acts (kit `useFull`). */
export interface Computer { name: string; online: boolean; full: boolean }

export const NO_DECISION = 'No decision waits.';

const named = (names: readonly string[]): string => (names.length > 2 ? `${names[0]} and ${names.length - 1} more` : names.join(' and '));
const are = (names: readonly string[], what: string): string => `${named(names)} ${names.length === 1 ? 'is' : 'are'} ${what}`;

/**
 * `heard`: the hub is in reach and has itself said that it told all that waits (data/ws.ts, `told`): until then, and while it is away,
 * nothing is claimed. `waiting`: what the status line counts in amber, which says it then. A computer that does not answer may hold a question
 * nobody sees, and a full one waits for the owner itself: it is named there, and «no decision» is not said of a fleet with one.
 */
export function calm(o: { heard: boolean; waiting: number; computers: readonly Computer[] }): string | null {
  if (!o.heard || o.waiting > 0) return null;
  const offline = o.computers.filter((c) => !c.online).map((c) => c.name), full = o.computers.filter((c) => c.online && c.full).map((c) => c.name);
  const amiss = [...(offline.length ? [are(offline, 'offline')] : []), ...(full.length ? [are(full, 'full')] : [])];
  return amiss.length ? `${amiss.join(', ')}.` : NO_DECISION;
}

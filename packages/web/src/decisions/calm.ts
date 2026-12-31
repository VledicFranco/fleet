// What the page says where no amber count stands (H-22): that no decision waits, and only while it can know that. Never that
// nothing needs the owner: Fleet cannot know what does. Pure.

/** A computer as the claim needs it: its name, whether it answers, and whether it starts no new worker until the owner acts (kit `useFull`). */
export interface Computer { name: string; online: boolean; full: boolean }

export const NO_DECISION = 'No decision waits.';

const named = (names: readonly string[]): string => (names.length > 2 ? `${names[0]} and ${names.length - 1} more` : names.join(' and '));

/**
 * `heard`: the page holds all that waits: the hub is in reach and has itself said that it told all it tells by itself (data/ws.ts, `told`), and what the page
 * asks for has been answered since, the tasks and the computers' reading (mission/Mission.tsx). Until then, and while the hub is away, nothing is claimed. `waiting`: what the status line counts in amber, which says it then. A computer that does not answer may hold a question
 * nobody sees, and a full one waits for the owner itself: it is named there, and «no decision» is not said of a fleet with one. The state stands before the names
 * and the full ones first («Full: desk. Offline: attic and shed.»): where a phone cuts the line, what is lost is the end of a name, never what is wrong, and of
 * the two it is the full one that waits for the owner.
 */
export function calm(o: { heard: boolean; waiting: number; computers: readonly Computer[] }): string | null {
  if (!o.heard || o.waiting > 0) return null;
  const offline = o.computers.filter((c) => !c.online).map((c) => c.name), full = o.computers.filter((c) => c.online && c.full).map((c) => c.name);
  const amiss = [...(full.length ? [`Full: ${named(full)}.`] : []), ...(offline.length ? [`Offline: ${named(offline)}.`] : [])];
  return amiss.length ? amiss.join(' ') : NO_DECISION;
}

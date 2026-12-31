// What the page says where no amber count stands (H-22): that no decision waits, and only while it can know that. Never that
// nothing needs the owner: Fleet cannot know what does. Pure.

/** A computer as the claim needs it: its name, whether it answers, and whether it starts no new worker until the owner acts (kit `useFull`). */
export interface Computer { name: string; online: boolean; full: boolean }

export const NO_DECISION = 'No decision waits.';

const named = (names: readonly string[]): string => (names.length > 2 ? `${names[0]} and ${names.length - 1} more` : names.join(' and '));

/**
 * `heard`: the hub is in reach and has itself said that it told all it tells by itself (data/ws.ts, `told`): until then, and while it is away, nothing is said.
 * `tasks`, `read`: what the page asks for by a request of its own is the hub's answer (mission/Mission.tsx): the tasks, of which one may wait for the owner's
 * yes, and the reading that says which computer is full. That no decision waits is said only with both, and that a computer is full only with a reading; that
 * one is offline is the hub's own word, and waits for neither. `waiting`: what the status line counts in amber, which says it then. A computer that does not answer may hold a question
 * nobody sees, and a full one waits for the owner itself: it is named there, and «no decision» is not said of a fleet with one. The state stands before the names
 * and the full ones first («Full: desk. Offline: attic and shed.»): where a phone cuts the line, what is lost is the end of a name, never what is wrong, and of
 * the two it is the full one that waits for the owner.
 */
export function calm(o: { heard: boolean; tasks: boolean; read: boolean; waiting: number; computers: readonly Computer[] }): string | null {
  if (!o.heard || o.waiting > 0) return null;
  const offline = o.computers.filter((c) => !c.online).map((c) => c.name), full = o.read ? o.computers.filter((c) => c.online && c.full).map((c) => c.name) : [];
  const amiss = [...(full.length ? [`Full: ${named(full)}.`] : []), ...(offline.length ? [`Offline: ${named(offline)}.`] : [])];
  return amiss.length ? amiss.join(' ') : o.tasks && o.read ? NO_DECISION : null;
}

// What the page says where no amber count stands (H-22): that no decision waits, and only while it can know that. Never that
// nothing needs the owner: Fleet cannot know what does. Pure.

/**
 * A computer as the claim needs it: its name, whether it answers, and whether it starts no new worker until the owner acts (kit `useFull`). `full` null: the last
 * reading does not name it (kit `useRead`), so whether it has room is not known. `notRead`: the reading just taken left it out though it has been linked for longer than a report may take
 * (kit `useNotRead`): it does not report, which is the owner's to know.
 */
export interface Computer { name: string; online: boolean; full: boolean | null; notRead: boolean }

export const NO_DECISION = 'No decision waits.';

const named = (of: readonly Computer[]): string => (of.length > 2 ? `${of[0].name} and ${of.length - 1} more` : of.map((c) => c.name).join(' and '));

/**
 * The computers the line names, as it orders them: the full ones, those that are offline, those that are not read. One that does not answer is offline and
 * nothing else, and one the last reading names is not «not read», whatever was so a moment before.
 */
export function wrongWith<T extends Computer>(computers: readonly T[]): { full: T[]; offline: T[]; unread: T[] } {
  const online = computers.filter((c) => c.online);
  return { full: online.filter((c) => c.full), offline: computers.filter((c) => !c.online), unread: online.filter((c) => c.full === null && c.notRead) };
}

/**
 * `heard`: the hub is in reach and has itself said that it told all it tells by itself (data/ws.ts, `told`): until then, and while it is away, nothing is said.
 * `tasks`: the tasks, which the page asks for by a request of its own and of which one may wait for the owner's yes, are known to be the hub's answer (kit
 * known.ts). That no decision waits is said only with that and with a reading, also the page's own request, that names every computer that answers: one it does
 * not name has yet to report, and may be full. That a computer is full is said of one the reading names; that one is offline is the hub's own word, and waits
 * for neither; that one is not read is said once a reading leaves it out though it has been linked for longer than a report may take, so that the place where
 * «No decision waits.» would stand is never empty for good with nothing to say why. `waiting`: what the status line counts in amber, which says it then. A computer that does not answer may hold a question
 * nobody sees, and a full one waits for the owner itself: it is named there, and «no decision» is not said of a fleet with one. The state stands before the names
 * and the full ones first («Full: desk. Offline: attic and shed. Not read: barn.»): where a phone cuts the line, what is lost is the end of a name, and with
 * all three at once the last of them, which the tap still goes to; the full one waits for the owner, and the one that is not read holds nothing back by itself.
 */
export function calm(o: { heard: boolean; tasks: boolean; waiting: number; computers: readonly Computer[] }): string | null {
  if (!o.heard || o.waiting > 0) return null;
  const { full, offline, unread } = wrongWith(o.computers);
  const amiss = [...(full.length ? [`Full: ${named(full)}.`] : []), ...(offline.length ? [`Offline: ${named(offline)}.`] : []), ...(unread.length ? [`Not read: ${named(unread)}.`] : [])];
  return amiss.length ? amiss.join(' ') : o.tasks && o.computers.every((c) => !c.online || c.full !== null) ? NO_DECISION : null;
}

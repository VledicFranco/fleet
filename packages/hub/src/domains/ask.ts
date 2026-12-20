// How the hub asks a computer what a folder of the domains file is there (ADR-021): one folder at a time, and no other for
// as long as it has not answered, in this report or a later one. Looking for a folder on a server that is off takes a
// computer 20 s or more and one of its few threads for files; on a computer of an older release, the only thread it has.

/**
 * What a computer says of a folder: the path it resolves to, why it runs no session there, or nothing in time, with the
 * folder it is still looking for (this one, or one asked before it). `unasked`: it answers, but the report's time was up
 * before this folder's turn. Null: it cannot be asked (too old, or gone).
 */
export type FolderAnswer = { cwd: string } | { refused: string } | { stillAt: string } | { unasked: true } | null;
export type AskFolder = (nodeId: string, path: string) => Promise<FolderAnswer>;

export interface AskLimits {
  /** How long a computer may take over one folder, counted from when it was asked about it (or from this report's start, for one an earlier report asked). */
  askMs: number;
  /** How long a report goes on asking: it asks for all its folders at once, and each waits here for its turn. */
  reportMs: number;
}

/** `resolve` must not throw, and must give a computer up at some point: until then it is asked nothing more. */
export function oneFolderAtATime(resolve: AskFolder, { askMs, reportMs }: AskLimits): AskFolder {
  const looking = new Map<string, { path: string; since: number; done: Promise<void> }>();
  return async (nodeId, path) => {
    const start = Date.now();
    for (let now = looking.get(nodeId); now; now = looking.get(nodeId)) {
      const late = Math.max(now.since, start) + askMs;
      if (await within(now.done, Math.min(late, start + reportMs) - Date.now())) continue;
      return late <= start + reportMs ? { stillAt: now.path } : { unasked: true };
    }
    const answer = resolve(nodeId, path);
    const done = answer.then(() => { looking.delete(nodeId); });
    looking.set(nodeId, { path, since: Date.now(), done });
    return await within(done, askMs) ? answer : { stillAt: path };
  };
}

/** Whether `p`, which never rejects, settles within `ms`. */
const within = (p: Promise<unknown>, ms: number) => new Promise<boolean>((resolve) => {
  const t = setTimeout(resolve, ms, false);
  void p.then(() => { clearTimeout(t); resolve(true); });
});

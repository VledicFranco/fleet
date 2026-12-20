// How the hub asks a computer what a folder of the domains file is there (ADR-021): one folder at a time, and no other for
// as long as it has not answered, in this report or a later one. Looking for a folder on a server that is off takes a
// computer 20 s or more and one of its few threads for files; on a computer of an older release, the only thread it has.

/**
 * What a computer says of a folder: the path it resolves to, why it runs no session there, or nothing in time, with the
 * folder it is still looking for (this one, or one asked before it). Null: it cannot be asked (too old, or gone).
 */
export type FolderAnswer = { cwd: string } | { refused: string } | { stillAt: string } | null;
export type AskFolder = (nodeId: string, path: string) => Promise<FolderAnswer>;

/** `resolve` must not throw, and must give a computer up at some point: until then it is asked nothing more. Each question has its answer within `ms`. */
export function oneFolderAtATime(resolve: AskFolder, ms: number): AskFolder {
  const looking = new Map<string, { path: string; done: Promise<void> }>();
  return async (nodeId, path) => {
    const end = Date.now() + ms;
    for (let now = looking.get(nodeId); now; now = looking.get(nodeId)) {
      if (!await within(now.done, end - Date.now())) return { stillAt: now.path };
    }
    const answer = resolve(nodeId, path);
    const done = answer.then(() => { looking.delete(nodeId); });
    looking.set(nodeId, { path, done });
    return await within(done, end - Date.now()) ? answer : { stillAt: path };
  };
}

/** Whether `p`, which never rejects, settles within `ms`. */
const within = (p: Promise<unknown>, ms: number) => new Promise<boolean>((resolve) => {
  const t = setTimeout(resolve, ms, false);
  void p.then(() => { clearTimeout(t); resolve(true); });
});

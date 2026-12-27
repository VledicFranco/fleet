// The hub's error type: HttpError carries the status the API answers with. nodeError maps a node's refusal of an
// RPC to that status (404 unknown, 409 conflict with the current state, 503 shutting down, else 400), and keeps the
// node's telling for the owner alone, when it has one (N-7: git's own line), apart from its words for anyone.
export class HttpError extends Error {
  /**
   * `unsent`: the call never reached a node, or the node answered with an error, as opposed to a timeout or a link lost
   * mid-call, after which the node may have acted. An error answer means "did nothing" only for RPCs written so that
   * nothing throws after their action: `session.submit` and `session.answer` are (typing.ts), and the node's RPC loop
   * (node daemon/rpc.ts rpcAnswer, tested) never turns a success into an error; check before relying on it for another.
   * `forOwner`: the same refusal with words a repository may have written (a node's `ownerError`), which the API gives
   * the owner alone (server.ts); `message` says it in Fleet's words, for anyone.
   */
  constructor(readonly status: number, message: string, readonly unsent = false, readonly forOwner?: string) { super(message); }
}

/**
 * How a node says it has no room for new work now: its session cap, or its owner's memory limit. Told by its fixed start,
 * before any other words are looked for: what follows can hold a session's name, which is free text.
 */
const NO_ROOM = /^node (session|memory) cap /;

/** Whether these are a node's words for having no room (a task that waits for some has them as its reason). */
export const saysNoRoom = (words: string | null): boolean => words !== null && NO_ROOM.test(words);

/** A refusal that passes once something on that node stops, or its owner mends the limit: to wait for, not a failure. */
export const noRoom = (e: unknown): e is HttpError => e instanceof HttpError && e.unsent && saysNoRoom(e.message);

/** A node refused an RPC: map its message (its words for anyone) to the HTTP status the API should answer with. */
export function nodeError(message: string, forOwner?: string): HttpError {
  const as = (status: number) => new HttpError(status, message, true, forOwner);
  if (saysNoRoom(message)) return as(409);
  if (/^no (session|account) /.test(message)) return as(404);
  if (/^A hook did not reach Fleet|^Its dialog can be /.test(message)) return as(409); // whether a dialog is the question asked: node session/questions.ts (the second as a node from before A-23 says it)
  if (/shutting down/.test(message)) return as(503);
  if (/still running|already running|already exists|already runs|has running sessions|(stopped|started again) during the handoff|stopped as it was being started again|already under way|asks for nothing|no longer asks|^It (asks|is|has|shows|was)\b|setup screen/.test(message)) return as(409);
  return as(400);
}

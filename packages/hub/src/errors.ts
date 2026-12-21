// The hub's error type: HttpError carries the status the API answers with. nodeError maps a node's refusal of an
// RPC to that status (404 unknown, 409 conflict with the current state, 503 shutting down, else 400).
export class HttpError extends Error {
  /**
   * `unsent`: the call never reached a node, or the node answered with an error, as opposed to a timeout or a link lost
   * mid-call, after which the node may have acted. An error answer means "did nothing" only for RPCs written so that
   * nothing throws after their action: `session.submit` is (managed-session.ts says so), and the node's RPC loop
   * (node daemon/rpc.ts rpcAnswer, tested) never turns a success into an error; check before relying on it for another.
   */
  constructor(readonly status: number, message: string, readonly unsent = false) { super(message); }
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

/** A node refused an RPC: map its message to the HTTP status the API should answer with. */
export function nodeError(message: string): HttpError {
  if (saysNoRoom(message)) return new HttpError(409, message, true);
  if (/^no (session|account) /.test(message)) return new HttpError(404, message, true);
  if (/shutting down/.test(message)) return new HttpError(503, message, true);
  if (/still running|already running|already exists|already runs|has running sessions|stopped during the handoff|already under way|asks for nothing|no longer asks|^It asks |setup screen|prompt of Fleet's is on its way|keys were typed into its terminal/.test(message)) return new HttpError(409, message, true);
  return new HttpError(400, message, true);
}

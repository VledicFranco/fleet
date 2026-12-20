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

/** A node refused an RPC: map its message to the HTTP status the API should answer with. */
export function nodeError(message: string): HttpError {
  if (/^no (session|account) /.test(message)) return new HttpError(404, message, true);
  if (/shutting down/.test(message)) return new HttpError(503, message, true);
  if (/still running|already running|already exists|already runs|has running sessions|cap reached|stopped during the handoff|already under way|asks for nothing|no longer asks|^It asks |setup screen/.test(message)) return new HttpError(409, message, true);
  return new HttpError(400, message, true);
}

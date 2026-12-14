// The hub's error type: HttpError carries the status the API answers with. nodeError maps a node's refusal of an
// RPC to that status (404 unknown, 409 conflict with the current state, 503 shutting down, else 400).
export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

/** A node refused an RPC: map its message to the HTTP status the API should answer with. */
export function nodeError(message: string): HttpError {
  if (/^no (session|account) /.test(message)) return new HttpError(404, message);
  if (/shutting down/.test(message)) return new HttpError(503, message);
  if (/still running|already running|already exists|already runs|has running sessions|cap reached|stopped during the handoff|already under way/.test(message)) return new HttpError(409, message);
  return new HttpError(400, message);
}

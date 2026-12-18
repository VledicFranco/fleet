// The one error this package throws: a closed reason a caller can branch on and a message that never holds a
// connection string, a user name or a password (the stores' own errors are rewritten through redact() before they
// become one of these, and the original is not kept as a cause).

export const REASONS = ['bad_url', 'bad_name', 'bad_argument', 'bad_dimensions', 'no_collection', 'mismatch', 'unreachable', 'failed'] as const;
export type DatastoreReason = typeof REASONS[number];

/**
 * The reason for a Postgres error's `code`: a SQLSTATE of class 08 (connection), 28 (authorisation), 3D (no such
 * database) or 57P (server shutting down), or no SQLSTATE at all (a socket error such as ECONNREFUSED, a timeout),
 * means the store cannot be used: 'unreachable'. 42P01 (no such table) is a collection gone. Any other is 'failed'.
 */
export function pgReason(code: unknown): DatastoreReason {
  // An OS errno (EPIPE, EPERM, EBUSY: E and letters) is a socket's trouble even when it is five characters long.
  if (typeof code !== 'string' || !/^[0-9A-Z]{5}$/.test(code) || /^E[A-Z]+$/.test(code)) return 'unreachable';
  if (code === '42P01') return 'no_collection';
  return /^(08|28|3D|57P)/.test(code) ? 'unreachable' : 'failed';
}

export class DatastoreError extends Error {
  readonly reason: DatastoreReason;
  constructor(reason: DatastoreReason, message: string) {
    super(message);
    this.name = 'DatastoreError';
    this.reason = reason;
  }
}

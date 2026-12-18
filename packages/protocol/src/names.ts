// Names the owner gives (ADR-009): a vault secret's and a browser profile's. Zod-free: the browser bundle uses it.

/** A letter, then letters, digits, `_`, `.` or `-`; at most 64 characters. */
export const VAULT_NAME = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;

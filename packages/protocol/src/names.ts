// Names the owner gives (ADR-009): a vault secret's and a browser profile's. Zod-free: the browser bundle uses it.

/**
 * A letter, then letters, digits, `_`, `.` or `-`; at most 64 characters. A profile name becomes a folder on the node,
 * so Windows' reserved device names (CON, NUL, COM1, …, with or without an extension) and a trailing dot (which Windows
 * drops) are refused everywhere.
 */
export const VAULT_NAME = /^(?!(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$))(?!.*\.$)[A-Za-z][A-Za-z0-9_.-]{0,63}$/i;

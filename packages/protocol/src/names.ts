// Names the owner gives (ADR-010): a vault secret's and a browser profile's; and the words a note from Fleet itself
// begins with. Zod-free: the browser bundle uses it.

/**
 * How a prompt the hub itself writes to Lysica begins (a release that went live, or was taken back). Her charter tells her
 * what it means, and her page shows such a prompt as a note, never as the owner's words.
 */
export const NOTE_FROM_FLEET = '[Fleet] ';

/**
 * A letter, then letters, digits, `_`, `.` or `-`; at most 64 characters. A profile name becomes a folder on the node,
 * so Windows' reserved device names (CON, NUL, COM1, …, with or without an extension) and a trailing dot (which Windows
 * drops) are refused everywhere.
 */
export const VAULT_NAME = /^(?!(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$))(?!.*\.$)[A-Za-z][A-Za-z0-9_.-]{0,63}$/i;

/** What Fleet keeps in the vault for a plugin (ADR-017): a connection's own secret, and the key its data is sealed with. */
export const pluginSecretName = (connection: string, field: string): string => `plugin.${connection}.${field}`;
export const pluginKeyName = (connection: string): string => `plugin-key.${connection}`;
/** Those are changed in Plugins, and given to no session and not to Lysica: whoever holds one reads past what the owner allowed there. */
export const isPluginSecret = (name: string): boolean => /^plugin(-key)?\./i.test(name);

/**
 * A browser profile's key (ADR-010): the folder its name opens on the node (`<node data>/browser-profiles/<key>`) and
 * the hub's record of it. Windows and macOS file systems ignore case, and Windows drops a trailing dot, so `Gmail`,
 * `gmail` and `gmail.` are one profile, one folder and one record on every system. The one home of this rule: the hub
 * and the node both use it.
 */
export function profileKey(name: string): string {
  return name.toLowerCase().replace(/\.+$/, '');
}
/** How long the name of a connection can be, where the owner writes it and where it is kept. */
export const CONNECTION_TITLE_MAX = 60;

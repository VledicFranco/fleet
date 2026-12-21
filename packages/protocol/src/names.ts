// Names the owner gives (ADR-010): a vault secret's and a browser profile's; and the words a note from Fleet itself
// begins with. Zod-free: the browser bundle uses it.

/**
 * How a prompt the hub itself writes into a session begins: to Lysica, a release that went live or was taken back; to the
 * session that asked by a decision card, how the owner answered it. Her charter tells her what it means, and the page shows
 * such a prompt as a note of Fleet's, never as somebody's words.
 */
export const NOTE_FROM_FLEET = '[Fleet] ';
/** How every note of Fleet's opens, mark included: found behind keys the owner typed in front of a note as it went in. */
export const NOTE_OPENING = `${NOTE_FROM_FLEET}This is Fleet itself`;
/**
 * Fleet's own words in a prompt, after the mark, for showing it as a note of Fleet's whatever it is about and whichever
 * session took it; null when it is not one. A note begins with the mark, or holds its opening behind keys typed in front of
 * it as it went in; the owner's own words that merely name [Fleet] stay theirs. Trust is stricter: a prompt holding the mark
 * anywhere is untrusted (hub rules/supervisor-gate.ts).
 */
export function fleetNote(prompt: string): string | null {
  const at = prompt.startsWith(NOTE_FROM_FLEET) ? 0 : prompt.indexOf(NOTE_OPENING);
  return at < 0 ? null : prompt.slice(at + NOTE_FROM_FLEET.length);
}

/**
 * Somebody's words as a note of Fleet's quotes them (a commit's subject, a decision card's question): an `@` that starts a
 * word would make Claude Code attach the file it names, so it goes as `\@`. Every note quotes through this one rule.
 */
export const quotedInNote = (text: string): string => text.replace(/(^|\s)@(?=\S)/g, '$1\\@');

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

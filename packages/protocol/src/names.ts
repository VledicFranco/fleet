// Names the owner gives (ADR-010): a vault secret's and a browser profile's; the name a node gives a session's own branch;
// and the words a note from Fleet itself begins with. Zod-free: the browser bundle uses it.

/**
 * How a prompt the hub itself writes into a session begins: to Lysica, a release that went live or was taken back, that
 * outside events wait, that workers stand still, or that tasks she started ended; to the session that asked by a decision card, how the owner answered it; to one whose work a restart of its
 * computer cut, to go on. Her charter tells her what it means. Anyone can type it,
 * so it makes nobody's words Fleet's: the page shows a prompt as Fleet's only by the hub's record of who sent it (`sentBy`),
 * and the hub counts a prompt holding the mark anywhere as untrusted (hub rules/supervisor-gate.ts).
 */
export const NOTE_FROM_FLEET = '[Fleet] ';
/** How every note of Fleet's opens, mark included. Her charter names it, as keys typed in front of a note as it went in may stand before it. */
export const NOTE_OPENING = `${NOTE_FROM_FLEET}This is Fleet itself`;
/**
 * The first and the last words of the note that outside events wait (E-12, hub events/words.ts). Nobody asked for her answer
 * to it, so the page neither reads that out nor lays it over the canvas (web lysica/chat.ts `unasked`): it knows the note by
 * these words where the hub's record says Fleet sent it. With a message of the owner's behind it, a prompt does not end so.
 */
export const EVENTS_NOTE = {
  begins: `${NOTE_OPENING}, not the owner: something happened outside Fleet and waits for you.`,
  ends: 'Then end with one short sentence: what came of it, or that nothing waited any more.',
} as const;
/**
 * The first and the last words of the note that workers of hers stand still (ADR-038, hub idle/words.ts). As for the one about outside
 * events, nobody asked for her answer to it.
 */
export const IDLE_NOTE = {
  begins: `${NOTE_OPENING}, not the owner: workers stand still.`,
  ends: 'Then end with one short sentence: what you decided, or that none needed anything.',
} as const;
/**
 * The first and the last words of the note that tasks she started ended (A-25, ADR-041, hub tasks/words.ts). The owner is to hear her answer to it,
 * unlike the one to the two notes above: the page says it as any other of hers.
 */
export const TASKS_NOTE = {
  begins: `${NOTE_OPENING}, not the owner: tasks you started ended.`,
  ends: 'Leave out what they know already.',
} as const;
/**
 * The first and the last words of the note that has a session go on whose work a restart of its computer cut (ADR-035, hub cuts/words.ts).
 * It asks for nothing new: her answer after it is to whatever she was at before, which the page therefore looks up (`unasked`).
 */
export const RESTART_NOTE = {
  begins: `${NOTE_OPENING}, not the owner: your computer restarted,`,
  ends: 'What you still need an answer or a permission for, ask again: this note is neither.',
} as const;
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
/**
 * The form a node gives a session's own branch (N-7): `fleet/` and a slug of its name and id. The node removes only a worktree on such a
 * branch (node workdirs/worktree.ts), and a states-only answer shows a branch only in this form.
 */
export const WORKTREE_BRANCH = /^fleet\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** How long the name of a connection can be, where the owner writes it and where it is kept. */
export const CONNECTION_TITLE_MAX = 60;
/** How long what the owner wrote an account is for can be: one line. */
export const CONNECTION_PURPOSE_MAX = 160;
/** What kind of account it is (E-5). A list that only grows: a reader shows one it does not know as `other`. */
export const CONNECTION_KINDS = ['mail', 'calendar', 'chat', 'code', 'files', 'bank', 'shop', 'utility', 'other'] as const;
export type ConnectionKind = (typeof CONNECTION_KINDS)[number];

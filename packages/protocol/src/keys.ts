// Named keys -> terminal byte sequences (what xterm/Claude Code expect). Shared by web key bar,
// hub API (/keys) and the supervisor's fleet_keys tool.
export const KEYS = {
  enter: '\r',
  esc: '\x1b',
  tab: '\t',
  'shift-tab': '\x1b[Z',
  up: '\x1b[A',
  down: '\x1b[B',
  right: '\x1b[C',
  left: '\x1b[D',
  backspace: '\x7f',
  'ctrl-c': '\x03',
  'ctrl-d': '\x04',
  'ctrl-l': '\x0c',
  space: ' ',
} as const;
export type KeyName = keyof typeof KEYS;

const named = (k: string): k is KeyName => Object.hasOwn(KEYS, k);

export function keysToData(keys: string[]): string {
  return keys.map((k) => (named(k) ? KEYS[k] : k)).join('');
}
/** The same for the audit log: text that was typed can be a secret, so only the names of keys are written down. */
export const keysWrittenDown = (keys: string[]): string[] => keys.map((k) => (named(k) ? k : '[text]'));

/**
 * What xterm sends by itself, no key: focus coming and going, the mouse (Claude Code turns on its reports: `?1003h` with `?1006h`, and
 * `?1004h`), and its answers to the program's questions (position, size, modes, colours).
 */
const REPORTS = /\u001b\[(?:[IO]|<[\d;]+[Mm]|[?>]?[\d;]*(?:[cnRt]|\$y))|\u001b[\]P][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;

/** What of a terminal's input somebody typed: all of it but what xterm sends by itself (REPORTS). Empty: no key at all. */
export const typedKeys = (data: string): string => data.replace(REPORTS, '');

/** Whether what was typed can have answered a menu: it holds an Enter, a digit or shift-tab, or ends with Esc. */
export const keysCanAnswer = (data: string): boolean => /[\r\d]|\x1b(?:\[Z|$)/.test(data);

/**
 * What a paste carries of a text, and so what Claude Code takes of it: its escape characters taken out, as one that spells
 * the end marker would end the paste early, and what follows it would be typed as keys.
 */
export const pasteable = (text: string): string => text.replace(/[\x1b\x9b]/g, '');

/** Bracketed paste wrapper: multi-line text is inserted as one paste (`pasteable`), not submitted line by line. */
export function bracketedPaste(text: string): string {
  return `\x1b[200~${pasteable(text)}\x1b[201~`;
}

/**
 * Splits terminal input into pieces of at most `max` UTF-16 units without cutting a surrogate pair. A big
 * paste sent as one WebSocket message would exceed the hub's 1 MiB browser frame limit and be dropped.
 */
export function chunkInput(data: string, max = 32 * 1024): string[] {
  if (data.length <= max) return [data];
  const out: string[] = [];
  for (let i = 0; i < data.length;) {
    let end = Math.min(i + max, data.length);
    const last = data.charCodeAt(end - 1);
    if (end < data.length && last >= 0xd800 && last <= 0xdbff) end--;
    out.push(data.slice(i, end));
    i = end;
  }
  return out;
}

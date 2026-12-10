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

export function keysToData(keys: string[]): string {
  return keys.map((k) => (k in KEYS ? KEYS[k as KeyName] : k)).join('');
}

/** Bracketed paste wrapper: multi-line text is inserted as one paste, not submitted line by line. */
export function bracketedPaste(text: string): string {
  return `\x1b[200~${text}\x1b[201~`;
}

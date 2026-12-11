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

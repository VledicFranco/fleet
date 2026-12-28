// What a session took as a prompt, read as words: Claude Code drops what prints as nothing and marks a long paste, so
// who sent a prompt (the hub, fleet/prompts.ts) and which of the owner's messages a session took (the page, lysica/chat.ts)
// are both matched by this one rule. Also the characters that print as nothing, which memory and the hub drop before they
// keep a text. And for how long the mark of one is remembered. Zod-free: the browser bundle uses it.

/** For how long the hub and the node remember what became of a message with a mark (`MessageMark`); a page asks for none older. */
export const MARK_KEPT_MS = 7 * 86_400_000;
/** One that has not gone in this long after it was first sent goes in no more: what the owner wants may be another thing by then. */
export const MARK_LATE_MS = 600_000;

/**
 * Characters that print as nothing (soft hyphen, zero-width, bidi marks and isolates, the tag characters that can spell a
 * hidden sentence): dropped before anything is stored or matched.
 */
export const visible = (s: string): string => s.replace(/[\u00ad\u034f\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e0fff}]/gu, '');

/**
 * The line Claude Code puts before and after a long paste, exactly as it writes it (the program's own pattern, 2.1.353). Any
 * other tag is words: what it holds was read too.
 */
const MARK = /<\/?pasted_content id="[0-9a-f]{4}">/g;
/** What a mark holds before its id. */
const MARK_OPENS = 'pasted_content id="';

/**
 * A prompt's words alone, one space between each: Claude Code drops what prints as nothing, and marks a long paste. What a
 * session took is matched by these, never by its characters.
 */
export const promptWords = (raw: string): string => visible(raw.replace(MARK, ' ')).split(/\s+/).filter(Boolean).join(' ');

/** A prompt cut short with the beginning of a mark at its end (`<pasted_con`) loses it: it is no word anybody sent. */
function withoutMarkBegun(prompt: string): string {
  const at = prompt.lastIndexOf('<');
  if (at < 0) return prompt;
  const after = prompt.slice(at).replace(/^<\/?/, '');
  const begun = MARK_OPENS.startsWith(after) || (after.startsWith(MARK_OPENS) && /^[0-9a-f]{0,4}"?$/.test(after.slice(MARK_OPENS.length)));
  return begun ? prompt.slice(0, at) : prompt;
}

/**
 * Which of `sent` a prompt a session took is, one after another, each once: prompts that waited for its turn to end go in
 * as one, one per line. Null when some of its words are none of them. Each is matched by its words (`wordsOf`, its
 * `promptWords`), the longest first, so that one is not taken for two shorter ones; of the same length, `before` puts
 * one first (the hub: the least trusted sender's). `cut`: the prompt is only its beginning (a node passes on its first
 * 2,000 characters), so the last of them may be cut too, in a paste's mark as well.
 */
export function promptMadeOf<T>(prompt: string, sent: readonly T[], wordsOf: (x: T) => string, how: { before?: (a: T, b: T) => number; cut?: boolean } = {}): T[] | null {
  const seen = promptWords(how.cut ? withoutMarkBegun(prompt) : prompt);
  const left = sent.map((x) => ({ x, words: wordsOf(x) })).sort((a, b) => b.words.length - a.words.length || (how.before?.(a.x, b.x) ?? 0));
  const took: T[] = [];
  for (let o = 0; o < seen.length;) {
    const rest = seen.slice(o);
    const i = left.findIndex(({ words }) => `${rest} `.startsWith(`${words} `) || (how.cut === true && words.startsWith(rest)));
    if (i < 0) return null;
    took.push(left[i].x);
    o += left[i].words.length + 1;
    left.splice(i, 1);
  }
  return took;
}

/**
 * What Claude Code puts around the words of a turn it begins by itself, whose prompt nobody typed: what an agent in the background hands back (seen with 2.1.358), a task there that ended, and
 * another session's message. (A scheduled task's prompt comes too: how, nobody has seen.) Anyone can type the same, so it says how a prompt looks, and nothing rests on it.
 */
const WRAPPERS = { 'agent-message': 'agent', 'task-notification': 'task', 'cross-session-message': 'session' } as const;
export type Reported = (typeof WRAPPERS)[keyof typeof WRAPPERS];
const OPENS = `<(${Object.keys(WRAPPERS).join('|')})(?: [\\w-]+="[^"<>\\n]{0,200}")*>`;

/** The words of a prompt that is one report, whole, though these hold tags of its own wrapper, as one that is quoted there: from its first opening to its last closing. Null: it is none, or somebody's words can stand between two reports. */
function oneReport(prompt: string): { kind: keyof typeof WRAPPERS; words: string } | null {
  const m = new RegExp(`^${OPENS}\\n?([\\s\\S]*)</\\1>\\s*$`).exec(prompt);
  if (!m) return null;
  let open = 1;
  for (const tag of m[2].matchAll(new RegExp(`</${m[1]}>|${OPENS}`, 'g'))) {
    if (tag[1]) { if (open < 1) return null; if (tag[1] === m[1]) open++; } else open--;
  }
  return open > 1 ? null : { kind: m[1] as keyof typeof WRAPPERS, words: m[2] };
}
/** What reported in a prompt, each kind once, or null: it has a word outside of such wrappers, or is none. */
export function reportedIn(prompt: string): Reported[] | null {
  const whole = new RegExp(`${OPENS}[\\s\\S]*?</\\1>\\s*`, 'y'), out = new Set<Reported>();
  let at = 0;
  for (let m; at < prompt.length && (m = whole.exec(prompt)); at = whole.lastIndex) out.add(WRAPPERS[m[1] as keyof typeof WRAPPERS]);
  if (at === prompt.length && out.size) return [...out];
  const one = oneReport(prompt);
  return one && [WRAPPERS[one.kind]];
}
/** A wrapper and its words, also where only their beginning is there. */
const PART = new RegExp(`${OPENS}\\n?([\\s\\S]*?)(?:</\\1>\\s*|(?:</?[a-z-]*)?$)`, 'g');
/** The words of such a prompt without its wrappers', also where only its beginning is there. */
export const reportText = (prompt: string): string =>
  ((prompt.replace(PART, '') && oneReport(prompt)?.words) || prompt.replace(PART, (_, _tag, words: string) => `${words.trimEnd()}\n\n`)).trimEnd();

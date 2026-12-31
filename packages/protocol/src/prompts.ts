// What a session took as a prompt, read as words: Claude Code drops what prints as nothing and marks a long paste, so
// who sent a prompt (the hub, fleet/prompts.ts) and which of the owner's messages a session took (the page, lysica/chat.ts)
// are both matched by this one rule. Also the characters that print as nothing, which memory and the hub drop before they
// keep a text. And for how long the mark of one is remembered. Zod-free: the browser bundle uses it.

/** For how long the hub and the node remember what became of a message with a mark (`MessageMark`); a page asks for none older. */
export const MARK_KEPT_MS = 7 * 86_400_000;
/** One that has not gone in this long after it was first sent goes in no more: what the owner wants may be another thing by then. */
export const MARK_LATE_MS = 600_000;
/** Why the hub sent a message or an image nowhere yet (504): it will go as that computer is back, which a hub that just started waits for. The page sends it again, and counts no try. */
export const NOT_BACK_YET = 'not sent yet: Fleet has just started, and its computer is not back';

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
/** `by`: who sent it, as its wrapper says; null: that says nobody. */
export interface Report { from: Reported; by: string | null; text: string }

/** A name in a tag: plain ASCII, as of nothing else it is sure that it is seen, and the «…» that Claude Code ends a long one with. */
const NAME = '"([!#-;=?-~…][ !#-;=?-~…]{0,99})"';
/**
 * How each opens, to the letter: with anything else in its tag it is a prompt. Another session's is as Claude Code itself reads it (its own pattern, 2.1.358), where each of the six can be
 * missing: an older sender's has `from` alone.
 */
const OPENS = new RegExp(`^<(?=([a-z-]+))(?:task-notification|agent-message from=${NAME}|cross-session-message(?: from=${NAME})?(?: from-session="([\\w-]{1,80})")?`
  + `(?: hop-chain="[0-9a-f]{24}(?:,[0-9a-f]{24}){0,31}")?(?: from-name=${NAME})?(?: from-mode="(?:bypass|prompting)")?(?: from-plugin=${NAME})?)>\\n?`);
/**
 * The report that a prompt is, or null: it is a prompt, and shown whole. So is all that is not one such wrapper from its first character to its last, with no end of it among its words:
 * then somebody's words can stand beside a report. Where its tag holds more than who sent it, the text begins with that tag, as it came. `begun`: it is only the beginning of one.
 */
export function reportIn(prompt: string, begun = false): Report | null {
  const m = OPENS.exec(prompt);
  if (!m) return null;
  // Another session's by the name that it gives itself, else by its address, else by its id.
  const [opens, tag, agent, address, id, name] = m, by = agent ?? name ?? address ?? id ?? null, rest = prompt.slice(opens.length), end = `</${tag}>`, at = rest.indexOf(end);
  if ((by === null && tag !== 'task-notification') || (at < 0 ? !begun : rest.slice(at + end.length).trim())) return null;
  const shown = opens.trimEnd() === `<${tag}${by === null ? '' : ` from="${by}"`}>` ? '' : `${opens.trimEnd()}\n`;
  return { from: WRAPPERS[tag as keyof typeof WRAPPERS], by, text: (shown + (at < 0 ? rest.replace(/<\/?[a-z-]*$/, '') : rest.slice(0, at))).trimEnd() };
}
/** The same of the event of a prompt, which has the beginning of a long one: its computer had all of it, and says (`reported`) that it is one. */
export const reportOf = (d: { prompt?: unknown; reported?: unknown }): Report | null => (typeof d.prompt === 'string' && typeof d.reported === 'string' ? reportIn(d.prompt, true) : null);

const TAG = new RegExp(`</?(?:${Object.keys(WRAPPERS).join('|')})`);
/** A control character that ends no line and is no tab: words can go with it, as Claude Code takes whole control strings out of a paste (`STRINGS`, hers.ts). */
const TAKES_WORDS = /[^\P{Cc}\t\n\r]/u;
/**
 * Whether a tag of such a wrapper is in these words, or could be in what a session takes of them: once all that is not plain ASCII is dropped (which characters Claude Code takes for
 * unseen is its own list, and longer than `visible`), or, where a `<` stands with a control character, whatever goes with that. Fleet types none by itself: who asked it to wrote it (node session/typing.ts).
 */
export const holdsReportTag = (words: string): boolean => TAG.test(words.replace(/[^!-~]/g, '')) || (words.includes('<') && TAKES_WORDS.test(words));

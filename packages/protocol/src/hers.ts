// What of the supervisor's (Lysica's) words and keys may be typed into a session, by what the session shows (A-23, ADR-029): one table, which the
// hub reads with what it was told the session shows, and the node with the screen as it is that moment. What no row names is refused to her, with
// why. The owner's are held to none of it. Zod-free.
import { promptRefusal, type Asked } from './asks.ts';
import { KEYS } from './keys.ts';

/**
 * What a session shows. `box`: its prompt box; `words`: that box with words in it that are not hers, and `shell`: that box in shell mode, which only the node sees.
 * `menu`: a menu no hook told of and Fleet cannot name; `unknown`: neither a prompt box nor anything else Fleet knows. In both a question can stand there.
 */
export type Showing = 'box' | 'words' | 'shell' | 'permission' | 'setup' | 'trust' | 'starting' | 'ended' | 'menu' | 'unknown';

/**
 * Why no prompt that is no note is pasted, whoever's it is, while its prompt box is in shell mode: it would run, behind whatever command stands there. (Asked before a paste
 * alone, never before an Enter: a prompt of the owner's that starts with ! is a shell command of theirs.)
 */
export const SHELL_MODE = 'It is in shell mode, with a «!» in its prompt box, where whatever is sent runs as a shell command: what stands there has to be sent or cleared first, in its terminal';

/** (`words` and `shell` are read by the owner too, who accepts a suggestion of hers: they say what stands there and what to do, to whoever reads it.) */
const ELSEWHERE = {
  words: 'It has words in its prompt box that are not part of this, as where the owner is still writing there, and sent now both would go in as one: what stands there has to be sent or cleared first, in its terminal',
  shell: SHELL_MODE,
  trust: 'It asks whether to trust a folder, which only the owner answers; esc, the no, is still taken',
  setup: 'It is at a setup screen, a login or the text style: no prompt goes there, and a login is the owner\'s',
  starting: 'It is still starting and may ask next whether to trust its folder: wait until its state is idle (a prompt given with fleet_spawn waits by itself). If it stays so, its screen asks something only the owner answers, in its terminal',
  ended: 'It has exited: hand it off, or start another',
  menu: 'It shows a menu or a question of its own in the place of its prompt box, which only the owner answers, in its terminal; esc closes most of them',
  unknown: 'It shows no prompt box that Fleet can see, so a question may stand there: only the owner types there, in its terminal; esc closes most screens of its own. If every session says this, Fleet does not know this Claude Code yet: tell the owner that once, not session by session',
} as const;
const ONE_ANSWER = 'It asks to choose: send only up or down, then at most one enter or digit, as the last key; what follows would go to whatever it asks next';
const ENTER_LAST = 'It is at its prompt: send text and named keys, with enter only as the last key, as what follows it would go to whatever it opens; send several lines with fleet_send_prompt';
const ENTER_ALONE = 'It is at its prompt, where an enter goes only with text of yours before it in the same call: alone it sends what somebody else left there, or answers what opens there in that moment';
const NO_SHELL = 'It is at its prompt, where no key of yours is a !: first in the prompt box it makes Claude Code run what follows as a shell command, with nobody asked. Words with a ! in them go with fleet_send_prompt';
const BROUGHT_BACK = 'It is at its prompt, where up and down bring back what was sent there before, a shell command or a message of the owner\'s that waits too, and so are no keys of yours: send what you mean with fleet_send_prompt';
const STOPS_ALONE = 'It is at its prompt, where a ctrl-c goes alone: it can stop a turn and bring back a message that waits there, and what follows it in the call would go in with that. Send it alone, look at its screen, then send the next';
const SHELL = 'It is no prompt: Claude Code runs words that start with ! as a shell command, with nobody asked, also behind lines that only name an image. Ask the session to run it instead';

/** Up and down, then at most one enter or digit. */
const ONE = /^(?:\x1b\[[AB])*[\r\d]?$/;
/** Text and the named keys (keys.ts) but esc and enter; of those up, down and what stands beside a ctrl-c are refused below, with why. An enter in another encoding is no named key. */
const TYPED = /^(?:[^\p{Cc}]|[\t\x7f\x03\x04\x0c]|\x1b\[[ABCDZ])*$/u, NO_TEXT = /\x1b\[[ABCDZ]|[\p{Cc}\s]/gu, BRINGS_BACK = /\x1b\[[AB]/;

/** Why these keys of hers are not typed where it shows this, or null. Esc alone, the no, is always taken. */
export function supervisorKeysRefusal(shows: Showing, data: string): string | null {
  if (data === KEYS.esc) return null;
  if (shows === 'setup' || shows === 'permission') return ONE.test(data) ? null : ONE_ANSWER;
  if (shows !== 'box') return ELSEWHERE[shows];
  const enters = data.endsWith(KEYS.enter), typed = enters ? data.slice(0, -1) : data;
  if (!TYPED.test(typed)) return ENTER_LAST;
  // Wherever it stands in the call: moves and deletions, in this one or the next, can put it first in the box.
  if (typed.includes('!')) return NO_SHELL;
  if (enters && typed.replace(NO_TEXT, '') === '') return ENTER_ALONE;
  // (What either brings back nobody knows for hers (F12, the node's hers.ts), and she could then neither send it nor take it away.)
  if (BRINGS_BACK.test(typed)) return BROUGHT_BACK;
  return typed.includes(KEYS['ctrl-c']) && data !== KEYS['ctrl-c'] ? STOPS_ALONE : null;
}

/** What shows nothing: spaces, control characters (the paste leaves some out, and the Windows terminal NUL and U+0080 to U+009F) and those that print as nothing. */
const UNSEEN = /[\s\p{Cc}\p{Cf}]+/gu;
/** The control strings that Claude Code takes out of a paste, with Bun's `stripANSI` (1.5.0, measured): each whole, one without its end to the end of the text. Those that begin with ESC are none once pasted (`pasteable`). */
const STRINGS = /\x9d[^\x07\x9c]*(?:[\x07\x9c]|$)|[\x90\x98\x9e\x9f][^\x9c]*(?:\x9c|$)/g;
/** How an image's path ends, its quotes and backslashes taken out. Claude Code attaches such an image and pastes the other lines alone. */
const IMAGE = /\.(?:png|jpe?g|gif|webp)$/i;
/** Whether the first line that shows something, those that end as an image's path left out, starts with a !. (A carriage return can end a line, or stand in one.) */
const startsWithMark = (text: string): boolean => [/\n/, /[\r\n]/].some((end) => {
  const lines = text.split(end).map((l) => l.replace(UNSEEN, '')).filter(Boolean);
  return lines.find((l) => l.startsWith('!') || !IMAGE.test(l.replace(/["'\\]/g, '')))?.startsWith('!') === true;
});
/**
 * Why words of hers are no prompt, whatever a session shows, or null: pasted into an empty box, they would run as a command (Claude Code's shell mode). It looks for the !
 * where a terminal and Claude Code can have taken out what stood before it. What else either may do to them only the box shows, which the node looks at before their Enter.
 */
export const supervisorWordsRefusal = (text: string): string | null => (startsWithMark(text) || startsWithMark(text.replace(STRINGS, '')) ? SHELL : null);

/** Why no prompt of hers is typed where it shows this, or null: only into its prompt box. At a permission, the owner's own refusal: `asked`, which one, as far as it is known. */
export const supervisorPromptRefusal = (shows: Showing, asked?: Asked | null): string | null =>
  (shows === 'box' ? null : shows === 'permission' ? promptRefusal({ state: 'awaiting-permission', pendingPermission: asked ?? null }) : ELSEWHERE[shows]);

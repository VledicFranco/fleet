// Whether the prompt box is empty, read off the screen as Claude Code drew it: a prompt of Fleet's own may go only into an
// empty box, or it is pasted behind somebody's words and goes in with them, in their name. classify.ts finds the box, by its own
// rules, which this takes from it; this says what stands in it. What a run of Claude Code 2.1.353 drew, recorded raw on Windows
// (docs/spikes/tui-web/results/2026-12-20-box-windows): it hides the terminal's cursor and draws its own caret, an inverse cell (a
// blank at the end of what is typed, or the letter it stands on); an empty box holds that blank alone, or nothing where the terminal
// lost focus; its hint (the agent view's «describe a task for a new session») has its first letter inverse under the caret and the
// rest in a grey of its own (a 24-bit colour, not SGR 2), all of it grey where the terminal lost focus; what is typed or pasted (a
// word, two lines, a [Pasted text #1] chip) is drawn in the terminal's own colour, never dim. 2.1.112's code drew its hint dim. So
// it goes by how the cells are drawn: the hint is cells all drawn alike in a style no typed word has, dim or a colour of its own,
// and counts as the hint only with Claude Code's caret on its first letter, at the box's start, as no content of a box has it unless
// the owner moved it there, and only where its words are a hint Claude Code is known to draw, as a theme may draw what is typed in a
// colour of its own and the caret over it in the terminal's; a terminal's cursor that is hidden says nothing of where it stands, and
// one shown at the box's start allows nothing in it. A hint begins with a letter, a digit or a quote, caret or none: grey text that begins
// with a sign (`/compact`, `@src/a.ts`) is a command, a file or an image that somebody typed.
import { column, MARK, RULE, TOP, type ScreenClass } from './classify.ts';

/** One cell as drawn: its character ('' where nothing was written), whether it is dim or inverse, its colour ('' for the terminal's own). */
export interface DrawnCell { ch: string; dim: boolean; inverse: boolean; fg: string }
/** The visible screen cell by cell and the terminal's cursor, as @fleet/terminal's mirror gives it (`drawn()`). */
export interface Drawn { rows: DrawnCell[][]; cursor: { row: number; col: number; visible: boolean }; drawing: boolean }

const blank = (c: DrawnCell): boolean => c.ch.trim() === '';
/** Drawn as no typed word is: dim, or in a colour of its own. */
const greyed = (c: DrawnCell): boolean => c.dim || c.fg !== '';
const style = (c: DrawnCell): string => `${c.dim}${c.fg}`;

export const BOX_NOT_DRAWN = 'its prompt box is not drawn';
export const BOX_HAS_WORDS = 'words stand in its prompt box';
export const BOX_DRAWING = 'its screen is being drawn';
export const BOX_UNSURE = 'something greyed stands in its prompt box: no hint Fleet knows, or no caret before it';
/** Its box is empty but for Claude Code's hint that a message waits in its queue: a prompt would go in after that one. */
export const BOX_QUEUED = 'a message waits in its queue';
/** Hints of an empty box that say a prompt would go elsewhere than into this conversation, or after something else. */
const ELSEWHERE: ReadonlyArray<readonly [RegExp, string]> = [
  [/^describe a task for a new session/i, 'its agent view is open: a prompt would start a new agent'],
  [/^Message @/, 'it shows one of its agents: a prompt would go to that agent'],
  [/^Press up to edit queued/i, BOX_QUEUED],
];
/** The hints of an empty box that Claude Code is known to draw where a prompt goes into this conversation: 2.1.112's code drew `Try "…"`. */
const HINTS: readonly RegExp[] = [/^Try "[^"]+"$/];

/** What a hint begins with: what completes a command, a file or an image follows a sign that was typed. */
const BEGINS = /^[\p{L}\p{N}"'“]/u;

/**
 * Why nothing may be pasted into its prompt box now, or null where the box is empty. Empty is a box of one line, the mark (`❯` and a space)
 * at its start, that holds nothing but the caret, or a hint Claude Code is known to draw (HINTS): its first letter, a letter or a quote,
 * under Claude Code's caret (inverse) and drawn apart from the rest, the rest all drawn in one style that no typed word has (dim, or a
 * colour of its own). No caret may stand anywhere else in the box, neither the terminal's cursor nor an inverse cell. A hint that a narrow
 * terminal broke into lines, each set in as far as the first and all drawn alike, reads as it would on one line, but never as empty. Anything else reads
 * as words, or as unsure: a wrong «empty» would send them in the owner's name, a wrong «not empty» only holds a note back until the box changes.
 */
export function boxRefusal(c: Pick<ScreenClass, 'box'>, s: Drawn): string | null {
  if (s.drawing) return BOX_DRAWING;
  if (!c.box) return BOX_NOT_DRAWN;
  const text = s.rows.map((r) => r.map((x) => x.ch || ' ').join(''));
  // The box's first line as classify.ts finds it: the last one above the closing rule that is set in no further than that rule. The lines
  // of a draft are set in further, so one that looks like a rule and a mark of its own is never taken for the box's.
  const end = text.findLastIndex((l) => RULE.test(l)), edge = column(text[end] ?? '');
  const at = text.findLastIndex((l, i) => i < end && l.trim() !== '' && column(l) <= edge), row = s.rows[at] ?? [];
  // A draft taller than the box: words.
  if (at < 0 || !MARK.test(text[at]!) || !TOP.test(text[at - 1] ?? '')) return BOX_HAS_WORDS;
  const mark = row.findIndex((x) => x.ch === '❯'), start = mark + 2;
  if (!blank(row[mark + 1] ?? { ch: '', dim: false, inverse: false, fg: '' }) || row[mark + 1]?.inverse) return BOX_HAS_WORDS;
  if (s.cursor.visible && s.cursor.row >= at && s.cursor.row < end && !(s.cursor.row === at && s.cursor.col === start)) return BOX_HAS_WORDS;
  const cells = row.slice(start).map((x, i) => ({ ...x, i })), seen = cells.filter((x) => !blank(x));
  // The lines under it: a wrapped hint's stand right under its first letter, and none is empty. A caret in one of them stands in words.
  const under = s.rows.slice(at + 1, end), more = under.flatMap((r) => r.filter((x) => !blank(x)));
  if (under.some((r) => r.some((x) => x.inverse) || r.findIndex((x) => !blank(x)) !== start)) return BOX_HAS_WORDS;
  if (cells.some((x) => x.inverse && x.i > 0)) return BOX_HAS_WORDS;
  // A caret at the box's start (an inverse cell, or the terminal's cursor shown there: shown anywhere else on the line, it was refused
  // above) stands on nothing with nothing behind it, or on a hint's first letter. On a sign, on a space before words or on a letter alone, it
  // is on words; and with no caret drawn, as where the terminal lost focus, a sign or a space first is somebody's all the same.
  const caret = cells[0]?.inverse === true || (s.cursor.visible && s.cursor.row === at);
  const onFirst = caret && seen.length > 0;
  if ((seen.length || more.length) && !(seen[0]?.i === 0 && BEGINS.test(seen[0].ch) && (!caret || seen.length > 1))) return BOX_HAS_WORDS;
  const hint = [...(onFirst ? seen.slice(1) : seen), ...more];
  if (!hint.every((x) => greyed(x) && style(x) === style(hint[0]!))) return BOX_HAS_WORDS;
  // The hint's letter under the caret is drawn apart from the rest of it, inverse (2.1.353: in the terminal's colour, the rest grey; 2.1.112's
  // code: not dim, the rest dim). Drawn as the rest (a word in a colour that a theme gives what is typed may keep it under the caret: Home),
  // or under the terminal's cursor alone, it is a letter of words.
  if (onFirst && !(seen[0]!.inverse && style(seen[0]!) !== style(hint[0]!))) return BOX_HAS_WORDS;
  const words = [cells, ...under].map((r) => r.map((x) => x.ch || ' ').join('').trim()).join(' ');
  const elsewhere = ELSEWHERE.find(([r]) => r.test(words))?.[1];
  if (elsewhere) return elsewhere;
  // Greyed cells are the hint only where a caret stands before them, at the box's start (what stands in a box has the caret behind it),
  // and only as words Claude Code is known to draw there: a theme may draw typed words in one colour, and the caret over them in the
  // terminal's (2.1.353 does so over its grey hint). One that is wrapped was never recorded in this box: a note waits.
  if (seen.length && !(caret && !under.length && HINTS.some((r) => r.test(words)))) return BOX_UNSURE;
  return null;
}

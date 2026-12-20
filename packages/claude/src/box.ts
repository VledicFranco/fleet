// Whether the prompt box is empty, read off the screen as Claude Code drew it: a prompt of Fleet's own may go only into an
// empty box, or it is pasted behind somebody's words and goes in with them, in their name. classify.ts finds the box, by its own
// rules, which this takes from it; this says what stands in it. What a run of Claude Code 2.1.353 drew, recorded raw on Windows
// (docs/spikes/tui-web/results/2026-12-20-box-windows): it hides the terminal's cursor and draws its own caret, an inverse cell (a
// blank at the end of what is typed, or the letter it stands on); an empty box holds that blank alone, or nothing where the terminal
// lost focus; its hint (the agent view's «describe a task for a new session») has its first letter inverse under the caret and the
// rest in a grey of its own (a 24-bit colour, not SGR 2), all of it grey where the terminal lost focus; what is typed or pasted (a
// word, two lines, a [Pasted text #1] chip) is drawn in the terminal's own colour, never dim. 2.1.112's code drew its hint dim. So
// it goes by how the cells are drawn: the hint is cells all drawn alike in a style no typed word has, dim or a colour of its own,
// and counts as the hint only with a caret at the box's start, before it, as no content of a box has it unless the owner moved it
// there; a terminal's cursor that is hidden says nothing of where it stands.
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
export const BOX_UNSURE = 'something greyed stands in its prompt box, and no caret shows that it is only a hint';
/** Hints of an empty box that say a prompt would go elsewhere than into this conversation, or after something else. */
const ELSEWHERE: ReadonlyArray<readonly [RegExp, string]> = [
  [/^describe a task for a new session/i, 'its agent view is open: a prompt would start a new agent'],
  [/^Message @/, 'it shows one of its agents: a prompt would go to that agent'],
  [/^Press up to edit queued/i, 'a message waits in its queue'],
];

/**
 * Why nothing may be pasted into its prompt box now, or null where the box is empty. Empty is a box of one line, the mark (`❯` and a space)
 * at its start, that holds nothing but the caret, or a hint: cells all drawn in one style that no typed word has (dim, or a colour of their
 * own), the first of which may be inverse and drawn apart from the rest (the caret on the hint's first letter, a letter or a quote), with a caret at the box's start: that inverse cell, or the
 * terminal's cursor shown there. No caret may stand anywhere else on that line, neither the cursor nor an inverse cell. Anything else reads as
 * words, or as unsure: a wrong «empty» would send them in the owner's name, a wrong «not empty» only holds a note back until the box changes.
 */
export function boxRefusal(c: Pick<ScreenClass, 'box'>, s: Drawn): string | null {
  if (s.drawing) return BOX_DRAWING;
  if (!c.box) return BOX_NOT_DRAWN;
  const text = s.rows.map((r) => r.map((x) => x.ch || ' ').join(''));
  // The box's first line as classify.ts finds it: the last one above the closing rule that is set in no further than that rule. The lines
  // of a draft are set in further, so one that looks like a rule and a mark of its own is never taken for the box's.
  const end = text.findLastIndex((l) => RULE.test(l)), edge = column(text[end] ?? '');
  const at = text.findLastIndex((l, i) => i < end && l.trim() !== '' && column(l) <= edge), row = s.rows[at] ?? [];
  // A second line, a draft taller than the box: words.
  if (at !== end - 1 || !MARK.test(text[at] ?? '') || !TOP.test(text[at - 1] ?? '')) return BOX_HAS_WORDS;
  const mark = row.findIndex((x) => x.ch === '❯'), start = mark + 2;
  if (!blank(row[mark + 1] ?? { ch: '', dim: false, inverse: false, fg: '' }) || row[mark + 1]?.inverse) return BOX_HAS_WORDS;
  if (s.cursor.visible && s.cursor.row === at && s.cursor.col !== start) return BOX_HAS_WORDS;
  const cells = row.slice(start).map((x, i) => ({ ...x, i })), seen = cells.filter((x) => !blank(x));
  if (cells.some((x) => x.inverse && x.i > 0)) return BOX_HAS_WORDS;
  // A caret drawn at the box's start stands on nothing with nothing behind it, or on a hint's first letter: a hint begins with a letter or a
  // quote (what completes a command follows a sign that was typed). On a sign, on a space before words or on a letter alone, it is on words.
  const onFirst = cells[0]?.inverse === true && seen[0]?.i === 0;
  if (cells[0]?.inverse && seen.length && !(onFirst && seen.length > 1 && /^[\p{L}\p{N}"'“]/u.test(seen[0]!.ch))) return BOX_HAS_WORDS;
  const hint = onFirst ? seen.slice(1) : seen;
  if (!hint.every((x) => greyed(x) && style(x) === style(hint[0]!))) return BOX_HAS_WORDS;
  // The hint's letter under the caret is drawn apart from the rest of it (2.1.353: in the terminal's colour, the rest grey; 2.1.112's
  // code: not dim, the rest dim); a word in a colour that a theme gives what is typed keeps that colour under the caret (Home).
  if (onFirst && style(seen[0]!) === style(hint[0]!)) return BOX_HAS_WORDS;
  const words = cells.map((x) => x.ch || ' ').join('').trim();
  const elsewhere = ELSEWHERE.find(([r]) => r.test(words))?.[1];
  if (elsewhere) return elsewhere;
  // Greyed cells are the hint only where a caret stands before them, at the box's start: what stands in a box has the caret behind it.
  if (seen.length && !cells[0]?.inverse && !(s.cursor.visible && s.cursor.row === at)) return BOX_UNSURE;
  return null;
}

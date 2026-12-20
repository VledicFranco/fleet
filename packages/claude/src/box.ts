// Whether the prompt box is empty, read off the screen as Claude Code drew it: a prompt of Fleet's own may go only into an
// empty box, or it is pasted behind somebody's words and goes in with them, in their name. classify.ts says that the box is
// drawn; this says what stands in it. Claude Code draws the hint of an empty box («Try "…"», the suggestion after a turn)
// dim, its first letter in inverse where the caret stands on it (2.1.112's code; dim in the pictures of 2.1.341 and of the
// documentation), and what is typed never dim. So it goes by how the cells are drawn, and the caret only ever speaks against
// «empty»: a terminal's cursor that is hidden, as a Windows console hides it, says nothing of where it stands.
import type { ScreenClass } from './classify.ts';

/** One cell as drawn: its character ('' where nothing was written), and whether it is dim or inverse. */
export interface DrawnCell { ch: string; dim: boolean; inverse: boolean }
/** The visible screen cell by cell and the terminal's cursor, as @fleet/terminal's mirror gives it (`drawn()`). */
export interface Drawn { rows: DrawnCell[][]; cursor: { row: number; col: number; visible: boolean }; drawing: boolean }

/** The rules of the box, as classify.ts reads them: the one that closes it, and the one above (the session's name can stand in it). */
const RULE = /^\s*[─━]{10,}/;
const TOP = /^\s*[─━]/;
const blank = (c: DrawnCell): boolean => c.ch.trim() === '';

export const BOX_NOT_DRAWN = 'its prompt box is not drawn';
export const BOX_HAS_WORDS = 'words stand in its prompt box';
export const BOX_DRAWING = 'its screen is being drawn';
/** Hints of an empty box that say a prompt would go elsewhere than into this conversation, or after something else. */
const ELSEWHERE: ReadonlyArray<readonly [RegExp, string]> = [
  [/^describe a task for a new session/i, 'its agent view is open: a prompt would start a new agent'],
  [/^Message @/, 'it shows one of its agents: a prompt would go to that agent'],
  [/^Press up to edit queued/i, 'a message waits in its queue'],
];

/**
 * Why nothing may be pasted into its prompt box now, or null where the box is empty. Empty is one line under the mark (`❯` and a space)
 * that holds nothing, or only dim cells, the first of which may be inverse (the caret on the hint), and at the end a `…` where the hint
 * is cut; and no caret anywhere else on that line, neither the terminal's cursor where it is shown nor an inverse cell. Anything else
 * reads as words: a wrong «empty» would send them in the owner's name, a wrong «not empty» only holds a note back until the box changes.
 */
export function boxRefusal(c: Pick<ScreenClass, 'box'>, s: Drawn): string | null {
  if (s.drawing) return BOX_DRAWING;
  if (!c.box) return BOX_NOT_DRAWN;
  const text = s.rows.map((r) => r.map((x) => x.ch || ' ').join(''));
  const end = text.findLastIndex((l) => RULE.test(l)), at = end - 1, row = s.rows[at] ?? [];
  const mark = row.findIndex((x) => x.ch === '❯');
  // A second line, a draft taller than the box, a mark that is not the line's first sign: words, or something Fleet does not know.
  if (mark < 0 || !TOP.test(text[at - 1] ?? '') || !row.slice(0, mark).every((x) => blank(x) || x.ch === '│')) return BOX_HAS_WORDS;
  const start = mark + 2;
  if (!blank(row[mark + 1] ?? { ch: '', dim: false, inverse: false }) || row[mark + 1]?.inverse) return BOX_HAS_WORDS;
  if (s.cursor.visible && s.cursor.row === at && s.cursor.col !== start) return BOX_HAS_WORDS;
  const cells = row.slice(start).map((x, i) => ({ ...x, i })), seen = cells.filter((x) => !blank(x));
  if (cells.some((x) => x.inverse && x.i > 0)) return BOX_HAS_WORDS;
  const last = seen.at(-1);
  // (A hint begins with a letter or a quote: what completes a command, dim behind it, follows a sign that was typed.)
  const caret = (x: DrawnCell & { i: number }) => x.inverse && x.i === 0 && /^[\p{L}\p{N}"'“]/u.test(x.ch) && seen[1]?.dim;
  const hint = seen.filter((x, n) => x.dim || (n === 0 && caret(x)) || (x === last && x.ch === '…' && n > 0));
  if (hint.length !== seen.length) return BOX_HAS_WORDS;
  const words = cells.map((x) => x.ch || ' ').join('').trim();
  return ELSEWHERE.find(([r]) => r.test(words))?.[1] ?? null;
}

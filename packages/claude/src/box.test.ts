// Whether the prompt box is empty, by how its cells are drawn. Written as `‹dim›` and `«inverse»`; the node's tests read the
// same screens through the real mirror (packages/node, session/note.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOX_DRAWING, BOX_HAS_WORDS, BOX_NOT_DRAWN, BOX_UNSURE, boxRefusal, classifyScreen, type Drawn, type DrawnCell } from './index.ts';

const RULE = '─'.repeat(40);
/** A screen of these lines, the caret (`^` in the box's line, taken out) where the terminal shows it, or hidden. */
function screen(lines: string[], cursor: 'shown' | 'hidden' = 'shown'): { text: string; drawn: Drawn } {
  let caret = { row: 0, col: 0 };
  const rows = lines.map((l, row) => {
    const cells: DrawnCell[] = [];
    let dim = false, inverse = false;
    for (const ch of l) {
      if (ch === '‹' || ch === '›') dim = ch === '‹';
      else if (ch === '«' || ch === '»') inverse = ch === '«';
      else if (ch === '^') caret = { row, col: cells.length };
      else cells.push({ ch, dim, inverse });
    }
    while (cells.length < 40) cells.push({ ch: '', dim: false, inverse: false });
    return cells;
  });
  return { text: rows.map((r) => r.map((c) => c.ch).join('').trimEnd()).join('\n'), drawn: { rows, cursor: { ...caret, visible: cursor === 'shown' }, drawing: false } };
}
const box = (line: string, cursor?: 'shown' | 'hidden', top = RULE) => screen(['⏺ Done.', top, line, RULE, '  ? for shortcuts'], cursor);
const read = ({ text, drawn }: ReturnType<typeof screen>) => boxRefusal(classifyScreen(text), drawn);

test('an empty box: nothing in it, the hint before the first prompt, a suggestion after a turn, a hint cut short, the session\'s name in the rule', () => {
  assert.equal(read(box('❯ ^')), null);
  assert.equal(read(box('❯ ^«T»‹ry "fix lint errors"›')), null);
  assert.equal(read(box('❯ ^‹run the tests›')), null, 'the terminal unfocused: no caret drawn on it');
  assert.equal(read(box('❯ ^«r»‹un the tests and commit›')), null);
  assert.equal(read(box('❯ ^«T»‹ry "write a test for›…')), null, 'a narrow terminal cuts the hint, and the sign of the cut is not dim');
  assert.equal(read(box('❯ ^«T»‹ry "fix lint errors"›', 'shown', `── fleet-lysica ${'─'.repeat(20)}`)), null);
  assert.equal(read(box('❯ «T»‹ry "fix lint errors"›', 'hidden')), null, 'a hidden cursor stands anywhere: it says nothing');
  assert.equal(read(box('❯ «^ »')), null, 'a caret of its own, on the first cell');
});

test('words: typed, with the caret anywhere, behind a ghost of the rest, pasted or attached, longer than a line', () => {
  for (const line of ['❯ fix the build^', '❯ «f»ix the build^', '❯ x^', '❯ ^«x»', '❯ fix‹ the build›^', '❯ [Pasted text #1 +20 lines]^', '❯ [Image #1]^', '❯ ‹hello there›«^ »', '❯ ^«/»‹help›', '❯ ^«@»‹src/›']) {
    assert.equal(read(box(line)), BOX_HAS_WORDS, line);
  }
  assert.equal(read(box('❯ ‹hello there›^')), BOX_HAS_WORDS, 'dim words that the caret stands behind: dictation not yet done');
  assert.equal(read(box('❯ «^ »  ', 'shown')), null);
  assert.equal(read(box('❯    ^', 'shown')), BOX_HAS_WORDS, 'spaces alone, and the caret behind them');
  const two = screen(['⏺ Done.', RULE, '❯ first line', '  second line^', RULE, '  ? for shortcuts']);
  assert.equal(read(two), BOX_HAS_WORDS);
  const blankLines = screen(['⏺ Done.', RULE, '❯ ', '  ^', RULE, '  ? for shortcuts']);
  assert.equal(read(blankLines), BOX_HAS_WORDS, 'an empty line under the mark is a line break somebody typed, or a draft scrolled up');
  const marked = screen(['⏺ Done.', RULE, '❯ hello', '  ❯ ^', RULE, '  ? for shortcuts']);
  assert.equal(read(marked), BOX_HAS_WORDS, 'a mark typed as the last line of a draft');
  // The tail of a screen pasted into the box: its last lines look like a box's upper rule and an empty box, but are set in as a draft's are.
  for (const cursor of ['shown', 'hidden'] as const) {
    const ruled = screen(['⏺ Done.', RULE, '❯ what does this mean?', `  ${'─'.repeat(20)}`, '  ❯ ^', RULE, '  ? for shortcuts'], cursor);
    assert.equal(classifyScreen(ruled.text).box, true);
    assert.equal(read(ruled), BOX_HAS_WORDS, `a draft that ends in a rule and a mark, the cursor ${cursor}`);
  }
  assert.equal(read(screen(['⏺ Done.', RULE, '❯ x', '  ━ todo', '  ❯ ^', RULE, '  ? for shortcuts'])), BOX_HAS_WORDS, 'a short line of a draft that begins with a rule\'s sign');
  assert.equal(read(box('❯ ‹hello there›« »', 'hidden')), BOX_HAS_WORDS, 'dim words and the caret drawn behind them, the cursor hidden');
});

test('dim cells with no caret at the box\'s start to say they are the hint: an image, a collapsed paste or dictation might be drawn so', () => {
  assert.equal(read(box('❯ ‹run the tests›', 'hidden')), BOX_UNSURE, 'the cursor hidden, and no caret drawn');
  assert.equal(read(screen(['⏺ Done.', RULE, '❯ ‹run the tests›', RULE, '  ? for shortcuts^'])), BOX_UNSURE, 'the cursor shown, on another line');
  assert.equal(read(box('❯ ', 'hidden')), null, 'nothing drawn at all needs no caret');
});

test('a hint that says a prompt would go elsewhere: the agent view, an agent on view, a queued message', () => {
  assert.match(read(box('❯ ^«d»‹escribe a task for a new session›'))!, /agent view is open: a prompt would start a new agent/);
  assert.match(read(box('❯ ^«M»‹essage @reviewer…›'))!, /a prompt would go to that agent/);
  assert.match(read(box('❯ ^«P»‹ress up to edit queued messages›'))!, /a message waits in its queue/);
});

test('no box that Fleet knows: shell mode, a question, a frame half drawn', () => {
  assert.equal(read(box('! ^')), BOX_NOT_DRAWN, 'shell mode draws «!» where the mark was');
  assert.equal(read(screen([RULE, ' Bash command', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No'])), BOX_NOT_DRAWN);
  const half = box('❯ ^');
  assert.equal(boxRefusal(classifyScreen(half.text), { ...half.drawn, drawing: true }), BOX_DRAWING);
});

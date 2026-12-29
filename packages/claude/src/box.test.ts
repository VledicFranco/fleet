// Whether the prompt box is empty, by how its cells are drawn. Written as `‹dim›`, `«inverse»`, `‡a colour of its own‡` (on a box's line,
// the grey #a8a8a8 of the agent view's hint; `†` another colour; `¤` the grey #5f5f5f and `¦` the palette's 8, in which the light themes draw a hint),
// `^` where the terminal's cursor stands. The first screens are verbatim: runs of Claude Code 2.1.353 and 2.1.358 on Windows
// (docs/spikes/tui-web/results/2026-12-20-box-windows and 2026-12-24-hint-windows), their raw bytes fed through @fleet/terminal's
// mirror, cut to the box, the rules around it (R: 120 `─`) and the lines around them. The node's tests read screens through the real
// mirror too (packages/node, session/note.test.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOX_DRAWING, BOX_HAS_WORDS, BOX_NOT_DRAWN, BOX_QUEUED, BOX_UNSURE, boxPictures, boxRefusal, classifyScreen, type Drawn, type DrawnCell } from './index.ts';

const R = '─'.repeat(120), R60 = '─'.repeat(60), R30 = '─'.repeat(30), RULE = '─'.repeat(40);
const COLOURS: Record<string, string> = { '‡': '#a8a8a8', '†': '#d77757', '¤': '#5f5f5f', '¦': 'p8' };
/** A screen of these lines, `cols` wide at least, the caret (`^`, taken out) where the terminal's cursor stands, shown or hidden. */
function screen(lines: string[], cursor: 'shown' | 'hidden' = 'shown', cols = 40): { text: string; drawn: Drawn } {
  let caret = { row: 0, col: 0 };
  const rows = lines.map((l, row) => {
    const cells: DrawnCell[] = [];
    let dim = false, inverse = false, fg = '';
    for (const ch of l) {
      if (ch === '‹' || ch === '›') dim = ch === '‹';
      else if (ch === '«' || ch === '»') inverse = ch === '«';
      else if (COLOURS[ch]) fg = fg ? '' : COLOURS[ch];
      else if (ch === '^') caret = { row, col: cells.length };
      else cells.push({ ch, dim, inverse, fg });
    }
    while (cells.length < cols) cells.push({ ch: '', dim: false, inverse: false, fg: '' });
    return cells;
  });
  return { text: rows.map((r) => r.map((c) => c.ch).join('').trimEnd()).join('\n'), drawn: { rows, cursor: { ...caret, visible: cursor === 'shown' }, drawing: false } };
}
const box = (line: string, cursor?: 'shown' | 'hidden', top = RULE) => screen(['⏺ Done.', top, line, RULE, '  ? for shortcuts'], cursor);
const read = ({ text, drawn }: ReturnType<typeof screen>) => boxRefusal(classifyScreen(text), drawn);

// ---------------------------------------------------------------- Claude Code 2.1.353 on Windows, verbatim: the cursor hidden all along
const AGENTS = `its agent view is open: a prompt would start a new agent`;
const RECORDED: Array<[string, string[], string | null]> = [
  ['empty at its start (the cursor hidden in the logo, above these lines)',
    [`${' '.repeat(100)}‡◐ medium · /effort‡`, `‡${R}‡`, '❯\u00a0« »', `‡${R}‡`, '  ‡⏸ manual mode on · ? for shortcuts · ← for agents‡'], null],
  ['emptied by ctrl+u', [`${' '.repeat(90)}‡ctrl+y to paste deleted text‡`, `‡${R}‡`, '❯\u00a0« »', `‡${R}‡`, '  ‡⏸ manual mode on · ? for shortcuts‡^'], null],
  ['empty, its shortcuts open under it (?)',
    [`${' '.repeat(90)}‡ctrl+y to paste deleted text‡`, `‡${R}‡`, '❯\u00a0« »', `‡${R}‡`, '  ‡! for shell mode‡        ‡esc twice to clear input‡           ‡ctrl+shift+_ to undo‡', '  ‡/ for commands‡          ‡shift+tab to cycle modes‡           ‡alt+v to paste images‡', '  ‡@ for file paths‡        ‡ctrl+o to see full transcript‡      ‡alt+p to switch model‡', '  ‡/btw for side question  ctrl+t to toggle tasks             ctrl+s to stash prompt‡', '  ‡shift+← to select text‡  ‡backslash (\\) then enter to add a‡  ‡ctrl+g to edit in $EDITOR‡', `  ‡ctrl+] to open the      line${' '.repeat(31)}/keybindings to customize‡`, `  ‡link at the cursor‡${' '.repeat(99)}^`], null],
  ['escape on an empty box draws nothing new', ['', `‡${R}‡`, '❯\u00a0« »', `‡${R}‡`, '  ‡⏸ manual mode on · ? for shortcuts‡^'], null],
  ['empty after shell mode was left with a backspace', ['', `‡${R}‡`, '❯\u00a0« »', `‡${R}‡`, `  ‡⏸ manual mode on · ← for agents‡${' '.repeat(86)}^`], null],
  ['emptied by ctrl+c', ['', `‡${R}‡`, '❯\u00a0« »', `‡${R}‡`, `  ‡⏸ manual mode on · ? for shortcuts‡${' '.repeat(83)}^`], null],
  ['empty, 60 columns wide', ['', `‡${R60}‡`, '❯\u00a0« »', `‡${R60}‡`, `  ‡⏸ manual mode on · ? for shortcuts‡${' '.repeat(23)}^`], null],
  ['empty, the terminal unfocused: no caret at all',
    [`${' '.repeat(29)}‡Switched to Manual because your organization's settings didn't load · shift+tab to switch‡`, `‡${R}‡`, '❯', `‡${R}‡`, `  ‡⏸ manual mode on · ? for shortcuts‡${' '.repeat(83)}^`], null],
  ['empty, focused again', ['', `‡${R}‡`, '❯\u00a0« »^', `‡${R}‡`, '  ‡⏸ manual mode on · ? for shortcuts‡'], null],
  ['one word typed, the caret behind it', ['', `‡${R}‡`, '❯\u00a0hello« »^', `‡${R}‡`, '  ‡⏸ manual mode on‡'], BOX_HAS_WORDS],
  ['home: the caret on the first letter', ['', `‡${R}‡`, `❯\u00a0«h»ello${' '.repeat(112)}^`, `‡${R}‡`, '  ‡⏸ manual mode on‡'], BOX_HAS_WORDS],
  ['one word, the terminal unfocused', ['', `‡${R}‡`, `❯\u00a0hello${' '.repeat(112)}^`, `‡${R}‡`, '  ‡⏸ manual mode on‡'], BOX_HAS_WORDS],
  ['home, the terminal unfocused', ['', `‡${R}‡`, `❯\u00a0«h»ello${' '.repeat(112)}^`, `‡${R}‡`, '  ‡⏸ manual mode on‡'], BOX_HAS_WORDS],
  ['a long paste, collapsed', ['', `‡${R}‡`, '❯\u00a0[Pasted text #1]« »', `‡${R}‡`, `  ‡paste again to expand‡${' '.repeat(96)}^`], BOX_HAS_WORDS],
  ['a paste of 30 lines, collapsed', ['', `‡${R}‡`, '❯\u00a0[Pasted text #2 +29 lines]« »', `‡${R}‡`, `  ‡paste again to expand‡${' '.repeat(96)}^`], BOX_HAS_WORDS],
  ['a word and a pasted line break: the caret on an empty second line',
    [`${' '.repeat(93)}‡ctrl+g to edit in Notepad‡`, `‡${R}‡`, '❯\u00a0first', '  « »', `‡${R}‡`, `  ‡⏸ manual mode on‡${' '.repeat(101)}^`], BOX_HAS_WORDS],
  ['two lines', [`${' '.repeat(93)}‡ctrl+g to edit in Notepad‡`, `‡${R}‡`, '❯\u00a0first', '  second« »', `‡${R}‡`, `  ‡⏸ manual mode on‡${' '.repeat(101)}^`], BOX_HAS_WORDS],
  ['@, its files listed above', ['    ‡* claude (agent)              Catch-all for any task that doesn\'t fit a more specific age…‡', `‡${R}‡`, '❯\u00a0@« »', `‡${R}‡`, `  ‡⏸ manual mode on‡${' '.repeat(101)}^`], BOX_HAS_WORDS],
  ['words wider than 60 columns', ['', `‡${R60}‡`, '❯\u00a0please look at the failing test in the build and tell me', '  why« »', `‡${R60}‡`, `  ‡⏸ manual mode on‡${' '.repeat(41)}^`], BOX_HAS_WORDS],
  ['the agent view (← on an empty box): its hint grey, not dim, its first letter under the caret',
    ['', `‹${R}›`, '‡❯ «‡d»‡escribe a task for a new session‡', `‹${R}›`, `  ‡enter to return · space to reply · ctrl+x to remove · ? for shortcuts‡${' '.repeat(48)}^`], AGENTS],
  ['the agent view, the terminal unfocused: all of it grey, no caret',
    ['', `‹${R}›`, '‡❯ describe a task for a new session‡', `‹${R}›`, `  ‡enter to return · space to reply · ctrl+x to remove · ? for shortcuts‡${' '.repeat(48)}^`], AGENTS],
  ['the agent view, 60 columns wide', ['', `‹${R60}›`, '‡❯ «‡d»‡escribe a task for a new session‡', `‹${R60}›`, '  ‡enter to return · space to reply · ? for shortcuts        ‡^'], AGENTS],
  ['the agent view, 30 columns wide: its hint wraps, never cut', ['', `‹${R30}›`, '‡❯ «‡d»‡escribe a task for a new‡', '‡session‡', `‹${R30}›`, '  ‡enter to return · ? for sho…‡^'], BOX_NOT_DRAWN],
  ['a letter typed in the agent view', ['', `‹${R}›`, '❯ x« »', `‹${R}›`, `  ‡enter to create · esc twice to clear · ctrl+f to find‡${' '.repeat(64)}^`], BOX_HAS_WORDS],
  ['shell mode (!)', ['', `‡${R}‡`, '‡!\u00a0«‡ »', `‡${R}‡`, `  ‡! for shell mode‡${' '.repeat(101)}^`], BOX_NOT_DRAWN],
];
for (const [what, lines, refusal] of RECORDED) {
  test(`2.1.353, recorded: ${what}`, () => assert.equal(read(screen(lines, 'hidden')), refusal));
}

// ---------------------------------------------------------------- 2.1.358: its hint, in each theme, under its own caret and under the terminal's cursor
const LIKE = 'Try "fix lint errors"', NARROW = '─'.repeat(22);
/** The box as it was drawn 120 columns wide, one line in it. */
const at120 = (line: string, cursor: 'shown' | 'hidden') => screen(['', `‡${R}‡`, line, `‡${R}‡`, '  ‡⏸ manual mode on · ? for shortcuts‡'], cursor, 120);
/** What is typed is drawn alike in every theme, whatever that draws its hint in. */
const HINTED: ReadonlyArray<readonly [string, string[], 'shown' | 'hidden', string | null]> = [
  ['the hint under the drawn caret: dim in the dark themes', ['❯\u00a0«T»‹ry "fix typecheck errors"›', '❯\u00a0«T»‹ry "how do I log an error?"›', '❯\u00a0«T»‹ry "create a util logging.py that…"›'], 'hidden', null],
  ['the same in the light one', ['❯\u00a0«T»¤ry "create a util logging.py that…"¤'], 'hidden', null],
  ['the hint with the terminal\'s own cursor on it, no letter inverse, focused or not', ['❯\u00a0‹^Try "fix lint errors"›', '❯\u00a0‹^Try "edit <filepath> to…"›', '❯\u00a0‹^Try "write a test for <filepath>"›', '❯\u00a0¤^Try "how does <filepath> work?"¤', '❯\u00a0¤^Try "fix typecheck errors"¤', '❯\u00a0¦^Try "write a test for <filepath>"¦'], 'shown', null],
  ['the hint where the terminal lost focus: no caret drawn, all of it in the hint\'s style', ['❯\u00a0‹T^ry "fix typecheck errors"›', '❯\u00a0‹T^ry "how do I log an error?"›', '❯\u00a0¤T^ry "create a util logging.py that…"¤'], 'hidden', null],
  ['words typed over the hint, the drawn caret behind them, or lost with the focus, or on their first letter (Home)', ['❯\u00a0h« »', '❯\u00a0hi« »^', `❯\u00a0hi${' '.repeat(115)}^`, `❯\u00a0«h»i${' '.repeat(115)}^`, '❯\u00a0hi'], 'hidden', BOX_HAS_WORDS],
  ['the same with the terminal\'s own cursor', ['❯\u00a0h^', '❯\u00a0hi^', '❯\u00a0^hi'], 'shown', BOX_HAS_WORDS],
  ['words typed, or pasted, exactly like a hint', [`❯\u00a0${LIKE}« »^`, `❯\u00a0${LIKE}${' '.repeat(90)}^`, `❯\u00a0«T»${LIKE.slice(1)}${' '.repeat(90)}^`, `❯\u00a0T^${LIKE.slice(1)}`], 'hidden', BOX_HAS_WORDS],
  ['the same with the terminal\'s own cursor', [`❯\u00a0${LIKE}^`, `❯\u00a0^${LIKE}`], 'shown', BOX_HAS_WORDS],
  ['a long paste, and a command half typed', ['❯\u00a0[Pasted text #1]^', '❯\u00a0/comp^'], 'shown', BOX_HAS_WORDS],
];
for (const [what, lines, cursor, refusal] of HINTED) {
  test(`2.1.358, recorded: ${what}`, () => { for (const line of lines) assert.equal(read(at120(line, cursor)), refusal, line); });
}

test('2.1.358, recorded: a terminal too narrow for the hint cuts it with a «…» in its last column, and it is still the hint; words as long break into lines', () => {
  const narrow = (cursor: 'shown' | 'hidden', ...inside: string[]) => screen(['', `‡${NARROW}‡`, ...inside, `‡${NARROW}‡`, '  ‡⏸ manual mode on ·‡'], cursor, 22);
  assert.equal(read(narrow('shown', '❯\u00a0‹^Try "fix lint error…›')), null);
  assert.equal(read(narrow('hidden', '❯\u00a0«T»‹ry "fix lint error…›')), null);
  assert.equal(read(narrow('hidden', '❯\u00a0¤T^ry "fix lint error…¤')), null, 'light, and the focus lost');
  assert.equal(read(narrow('shown', '❯\u00a0Try "create a util', '  logging.py that"^')), BOX_HAS_WORDS);
  assert.equal(read(narrow('shown', '❯\u00a0Try "create a util', '  ^logging.py that"')), BOX_HAS_WORDS, 'Home');
  assert.equal(read(narrow('hidden', '❯\u00a0Try "create a util', '  «l»ogging.py that"')), BOX_HAS_WORDS);
  assert.notEqual(read(narrow('hidden', '❯\u00a0‹Try "fix it…›')), null, 'cut where there was room: no hint as it was drawn');
});

test('the shell\'s box holds the hint too, behind its «!»: nothing goes in there', () => {
  assert.equal(read(at120('‡!\u00a0‡‹^Try "fix lint errors"›', 'shown')), BOX_NOT_DRAWN);
});

test('what is dim, or in a light theme\'s grey, with the terminal\'s cursor at the box\'s start is a hint only to its last cell, in one style that was recorded, and in words Claude Code is known to draw', () => {
  for (const line of ['❯ ^‹run the tests›', '❯ ^¤run the tests¤', '❯ ^‹Try "fix lint errors" and then›', '❯ ^‹Try "fix lint›', '❯ ^‹Try fix lint errors›', '❯ ^‹Try "fix lint› errors"', '❯ ^‹Try "fix lint›¤ errors"¤', '❯ ^T‹ry "fix lint errors"›', '❯ ^†Try "fix lint errors"†', '❯ ^¤‹Try "fix lint errors"›¤', '❯ ‹Try "fix lint errors"^›', '❯ ‹Try "fix lint errors"›^']) {
    assert.equal(read(box(line)), BOX_HAS_WORDS, line);
  }
  // No caret anywhere: a cursor shown elsewhere says that it is not where a prompt would begin.
  assert.equal(read(screen(['⏺ Done.', RULE, '❯ ‹Try "fix lint errors"›', RULE, '  ? for shortcuts^'])), BOX_UNSURE);
  assert.equal(read(box('❯ ‹run the tests›', 'hidden')), BOX_UNSURE);
});

// ---------------------------------------------------------------- the rule on screens of no capture: what it allows, and nothing more
test('an empty box: nothing in it, a hint behind a caret at its start, the session\'s name in the rule', () => {
  assert.equal(read(box('❯ ^')), null);
  assert.equal(read(box('❯ «^ »')), null, 'a caret of its own, on the first cell');
  assert.equal(read(box('❯ ^«T»‡ry "fix lint errors"‡')), null, 'a hint drawn as the agent view\'s is');
  assert.equal(read(box('❯ «T»‡ry "fix lint errors"‡', 'hidden')), null, 'a hidden cursor stands anywhere: it says nothing');
  assert.equal(read(box('❯ ^«T»‹ry "fix lint errors"›')), null, 'dim, as 2.1.112\'s code drew it');
  assert.equal(read(box('❯ ^«T»‡ry "fix lint errors"‡', 'shown', `── fleet-lysica ${'─'.repeat(20)}`)), null);
  assert.equal(read(box('❯ ', 'hidden')), null, 'nothing drawn at all needs no caret');
});

test('words: typed, with the caret anywhere, in the terminal\'s colour or in several, behind a ghost, pasted or attached, longer than a line', () => {
  for (const line of ['❯ fix the build^', '❯ «f»ix the build^', '❯ x^', '❯ ^«x»', '❯ fix‹ the build›^', '❯ [Pasted text #1 +20 lines]^', '❯ [Image #1]^', '❯ ‹hello there›«^ »', '❯ ^«/»‹help›', '❯ ^«@»‹src/›', '❯ ^«/»‡help‡']) {
    assert.equal(read(box(line)), BOX_HAS_WORDS, line);
  }
  assert.equal(read(box('❯ ‹hello there›^')), BOX_HAS_WORDS, 'dim words that the caret stands behind: dictation not yet done');
  assert.equal(read(box('❯ «^ »  ', 'shown')), null);
  assert.equal(read(box('❯    ^', 'shown')), BOX_HAS_WORDS, 'spaces alone, and the caret behind them');
  assert.equal(read(box('❯ «u»‡l‡†t†‡r‡†a†‡t‡†h†‡i‡†n†‡k‡', 'hidden')), BOX_HAS_WORDS, 'a word drawn in many colours, the caret on its first letter');
  assert.equal(read(box('❯ «T»‡ry "fix‡‹ lint errors"›', 'hidden')), BOX_HAS_WORDS, 'grey and dim: not drawn alike');
  assert.equal(read(box('❯ «T»‡ry "write a test for‡…', 'hidden')), BOX_HAS_WORDS, 'a hint cut with a «…» of the terminal\'s colour: late, never wrong');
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

test('a word in a colour that a theme gives what is typed, the caret on its first letter (Home): words, as a hint\'s first letter is drawn apart from the rest', () => {
  assert.equal(read(box('❯ †«h»ello†', 'hidden')), BOX_HAS_WORDS);
  assert.equal(read(box('❯ ‹«h»ello›', 'hidden')), BOX_HAS_WORDS, 'dim, the same');
  assert.equal(read(box('❯ ‡«h»ello there‡', 'hidden')), BOX_HAS_WORDS, 'in the hint\'s own grey');
  assert.equal(read(box('❯ «d»‡escribe a task for a new session‡', 'hidden')), AGENTS, 'the hint\'s first letter in the terminal\'s colour, as recorded');
  // A hint begins with a letter or a quote: the caret on any other first sign, or on a space before words, stands on what was typed.
  for (const line of ['❯ †«/»compact†', '❯ †«[»Image #1]†', '❯ †«@»src/a.ts†', '❯ †«-»-force†', '❯ ‹«#»remember this›', '❯ ‡«/»compact now‡', '❯ †«(»a)†', '❯ †« »hello†', '❯ ‡« »hello there‡']) {
    assert.equal(read(box(line, 'hidden')), BOX_HAS_WORDS, line);
  }
});

test('a draft drawn as a hint is: words in one colour or dim behind a caret on their first letter drawn apart, or behind the terminal\'s cursor alone', () => {
  // Four screens of the review of box-read-r5 that read as empty: a caret over a themed word may be drawn in the terminal's colour, as
  // 2.1.353 draws it over its grey hint, and the terminal's cursor at the box's start stands on a first sign or letter as the inverse cell does.
  assert.equal(read(box('❯ «h»†ello there†', 'hidden')), BOX_UNSURE, 'a word in a theme\'s colour, the caret over its first letter in the terminal\'s');
  assert.equal(read(box('❯ ^†/compact†')), BOX_HAS_WORDS, 'the cursor alone on a typed sign');
  assert.equal(read(box('❯ ^‹hello there›')), BOX_HAS_WORDS, 'the cursor alone on dim words, the letter under it drawn as the rest');
  assert.equal(read(box('❯ «f»‡ix the build‡', 'hidden')), BOX_UNSURE, 'one letter typed under the caret, a grey ghost of the rest behind it');
  // The terminal's cursor alone at the box's start is no caret of a hint: Claude Code draws the letter under its caret inverse.
  assert.equal(read(box('❯ ^‡run the tests‡')), BOX_HAS_WORDS, 'the cursor alone on grey words, the letter under it drawn as the rest');
  assert.equal(read(box('❯ ^‡Try "fix lint errors"‡')), BOX_HAS_WORDS, 'the same on a hint\'s words');
  assert.equal(read(box('❯ ^T‡ry "fix lint errors"‡')), BOX_HAS_WORDS, 'the same, the letter under it drawn apart but not inverse');
  // A hint is one Claude Code is known to draw, whole.
  assert.equal(read(box('❯ «T»‡ry "fix lint errors" and then‡', 'hidden')), BOX_UNSURE, 'more than the hint');
  assert.equal(read(box('❯ «r»‡un the tests‡', 'hidden')), BOX_UNSURE, 'no hint Claude Code is known to draw');
});

test('greyed cells with no caret at the box\'s start to say they are the hint: an image, a collapsed paste or dictation might be drawn so', () => {
  assert.equal(read(box('❯ ‡run the tests‡', 'hidden')), BOX_UNSURE, 'the cursor hidden, and no caret drawn');
  assert.equal(read(box('❯ ‡Try "fix lint errors"‡', 'hidden')), BOX_UNSURE, 'a hint Claude Code is known to draw, but no caret before it');
  assert.equal(read(box('❯ ‹run the tests›', 'hidden')), BOX_UNSURE, 'dim, the same');
  assert.equal(read(screen(['⏺ Done.', RULE, '❯ ‡run the tests‡', RULE, '  ? for shortcuts^'])), BOX_UNSURE, 'the cursor shown, on another line');
});

test('greyed cells that begin with a sign are words with no caret drawn too, as where the terminal lost focus: what completes a command, a file or an image follows a sign that was typed', () => {
  for (const line of ['❯ ‡/compact‡', '❯ †/compact†', '❯ †@src/a.ts†', '❯ ‡#remember this‡', '❯ †[Image #1]†', '❯ ‹-force›', '❯ † hello†']) {
    for (const cursor of ['hidden', 'shown'] as const) assert.equal(read(screen(['⏺ Done.', RULE, line, RULE, '  ? for shortcuts^'], cursor)), BOX_HAS_WORDS, line);
  }
  assert.equal(read(box('❯ ‡"fix lint errors"‡', 'hidden')), BOX_UNSURE, 'a quote begins a hint');
  assert.equal(read(box('❯ ‡3 files changed‡', 'hidden')), BOX_UNSURE);
});

test('a hint that a narrow terminal breaks into lines is read as on one line: greyed alike in all of them but the letter under the caret; it is never the empty box a note goes into', () => {
  const lines = (...inside: string[]) => screen(['⏺ Done.', R30, ...inside, R30, '  ? for shortcuts^'], 'hidden');
  assert.equal(read(lines('❯ «P»‡ress up to edit queued‡', '  ‡messages‡')), BOX_QUEUED);
  assert.equal(read(lines('❯ ‡Press up to edit‡', '  ‡queued messages‡')), BOX_QUEUED, 'unfocused');
  for (const hint of [['❯ «r»‡un the tests and fix what‡', '  ‡fails in the build‡'], ['❯ «f»‹ix the failing test in›', '  ‹the build and›', '  ‹commit it›'], ['❯ «T»‡ry "fix lint‡', '  ‡errors"‡']]) assert.equal(read(lines(...hint)), BOX_UNSURE, hint.join('\n'));
  // A line of another style, one set in by hand, an empty one, a caret behind the first letter, a sign first, nothing on the first line: somebody's.
  for (const words of [['❯ «r»‡un the tests‡', '  now'], ['❯ «r»‡un the tests‡', '  †now†'], ['❯ «r»‡un the tests‡', '    ‡now‡'], ['❯ «r»‡un the tests‡', ''], ['❯ ‡run the tests‡', '  ‡now‡« »'], ['❯ ‡/compact and keep‡', '  ‡the plan‡'], ['❯ « »', '  ‡now‡'], ['❯ ', '  ‡now‡']]) {
    assert.equal(read(lines(...words)), BOX_HAS_WORDS, words.join('\n'));
  }
  assert.equal(read(screen(['⏺ Done.', R30, '❯ ‡run the tests‡', '  ‡now‡^', R30, '  ? for shortcuts'])), BOX_HAS_WORDS, 'the terminal\'s cursor behind them');
});

test('a hint that says a prompt would go elsewhere: the agent view, an agent on view, a queued message, with a caret or none', () => {
  assert.equal(read(box('❯ ^«d»‡escribe a task for a new session‡')), AGENTS);
  assert.match(read(box('❯ ^«M»‡essage @reviewer…‡'))!, /a prompt would go to that agent/);
  assert.match(read(box('❯ «P»‡ress up to edit queued messages‡', 'hidden'))!, /a message waits in its queue/);
  assert.match(read(box('❯ ‡Press up to edit queued messages‡', 'hidden'))!, /a message waits in its queue/);
  assert.equal(read(box('❯ describe a task for a new session^')), BOX_HAS_WORDS, 'typed, those are words');
});

test('no box that Fleet knows: shell mode, a question, a frame half drawn', () => {
  assert.equal(read(box('! ^')), BOX_NOT_DRAWN, 'shell mode draws «!» where the mark was');
  assert.equal(read(screen([RULE, ' Bash command', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No'])), BOX_NOT_DRAWN);
  const half = box('❯ ^');
  assert.equal(boxRefusal(classifyScreen(half.text), { ...half.drawn, drawing: true }), BOX_DRAWING);
});

test('the pictures in a box are read where nothing else stands there, on one line or broken into two, and never beside words', () => {
  const n = (lines: string[], top = RULE) => { const { text, drawn } = screen(['⏺ [Image #7] was read.', top, ...lines, RULE, '  ? for shortcuts']); return boxPictures(classifyScreen(text), drawn); };
  assert.deepEqual(n(['❯ [Image #1]^']), [1]);
  assert.deepEqual(n(['❯\u00a0[Image #1] [Image #12]« »']), [1, 12]);
  assert.deepEqual(n(['❯ [Image #1] [Image #2] [Ima', '  ge #3] ^']), [1, 2, 3]);
  for (const lines of [['❯ ^'], ['❯ look [Image #1]^'], ['❯ [Image #1] look^'], ['❯ [Image #1]', '  look^'], ['❯ [Pasted text #1]^'], ['❯ /tmp/a.png^'], ['❯ [Image #x]^']]) assert.deepEqual(n(lines), [], lines.join('|'));
  const { text, drawn } = screen(['[Image #1]', 'no box here']);
  assert.deepEqual(boxPictures(classifyScreen(text), drawn), []);
  const half = screen(['⏺ Done.', RULE, '❯ [Image #1]^', RULE]);
  assert.deepEqual(boxPictures({ box: true }, { ...half.drawn, drawing: true }), [], 'a frame half drawn');
});

// A note of Fleet's goes only into an empty prompt box (session.note), and the guard that keeps it out of anybody else's words: read
// through the real mirror and classifier, off a screen drawn as Claude Code draws it (box.testkit.ts says how a box line is written).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { boxRefusal, classifyScreen } from '@fleet/claude';
import { bracketedPaste, KEYS, type SessionInfo } from '@fleet/protocol';
import { TerminalMirror } from '@fleet/terminal';
import { IN_ITS_BOX, NoteGuard, ON_ITS_WAY } from './note.ts';
import { claude, NOTE, rule, typedIn } from './box.testkit.ts';
import { test } from './clock.testkit.ts';
import { ASKS, BOX, RM, typed, until } from './typed.testkit.ts';

// ---------------------------------------------------------------- the table: what the box shows, and whether a note goes in
const EMPTY: Array<[string, string, Parameters<typeof claude>[1]?, string?]> = [
  ['as 2.1.353 draws it: the caret an inverse blank, the cursor hidden', '❯ « »', { cursor: 'hidden' }],
  ['as 2.1.353 draws it with the terminal unfocused: no caret at all', '❯ ', { cursor: 'hidden' }],
  ['nothing in it, the cursor shown at its start', '❯ ^'],
  ['a hint drawn as 2.1.353 draws the agent view\'s: its first letter under the caret, the rest grey', '❯ «T»‡ry "fix lint errors"‡', { cursor: 'hidden' }],
  ['a hint drawn dim, as 2.1.112\'s code drew it', '❯ ^«T»‹ry "fix lint errors"›'],
  ['the session\'s name in its upper rule', '❯ « »', { cursor: 'hidden' }, 'fleet-lysica'],
  ['vim mode, inserting', '❯ « »', { cursor: 'hidden', footer: '  -- INSERT --' }],
];
for (const [what, line, opts, name] of EMPTY) {
  test(`a note goes into an empty box: ${what}`, async (t) => {
    const c = claude(t, opts);
    c.shows(line, name);
    await c.idle();
    assert.deepEqual(await c.note(), { accepted: true });
    assert.deepEqual(c.prompts, [NOTE]);
  });
}

const HELD: Array<[string, string, RegExp, Parameters<typeof claude>[1]?]> = [
  ['a word typed, as 2.1.353 draws it: the caret an inverse blank behind it', '❯ hello« »', /^Error: words stand in its prompt box$/, { cursor: 'hidden' }],
  ['home, as 2.1.353 draws it: the caret on the first letter', '❯ «h»ello', /words stand/, { cursor: 'hidden' }],
  ['a long paste, as 2.1.353 collapses it', '❯ [Pasted text #1]« »', /words stand/, { cursor: 'hidden' }],
  ['words typed, the cursor shown behind them', '❯ fix the build^', /words stand/],
  ['words with the caret on their first letter (Home, vim\'s 0): the cursor alone would call it empty', '❯ ^«f»ix the build', /words stand/],
  ['one letter with the caret on it', '❯ ^«x»', /words stand/],
  ['words with the cursor hidden', '❯ fix the build', /words stand/, { cursor: 'hidden' }],
  ['words, and a ghost of what would complete them', '❯ /he^‹lp›', /words stand/],
  ['a slash typed, the caret on it, a ghost behind', '❯ ^«/»‹help›', /words stand/],
  ['pasted text, collapsed', '❯ [Pasted text #1 +20 lines]^', /words stand/],
  ['an image', '❯ [Image #1]^', /words stand/],
  ['a draft of two lines', '❯ first line\r\n  second line^', /words stand/],
  ['a draft scrolled up: an empty line under the mark', '❯ \r\n  ^', /words stand/],
  ['spaces alone, the caret behind them', '❯    ^', /words stand/],
  ['dictation not done: dim words, the caret behind them', '❯ ‹hello there›^', /words stand/],
  ['dictation not done, the cursor hidden: the caret drawn behind the dim words', '❯ ‹hello there›« »', /words stand/, { cursor: 'hidden' }],
  ['something grey and no caret at all, the cursor hidden: what Claude Code puts in the box itself may be drawn so', '❯ ‡run the tests‡', /^Error: something greyed stands in its prompt box: no hint Fleet knows, or no caret before it$/, { cursor: 'hidden' }],
  ['the same, dim', '❯ ‹run the tests›', /something greyed stands/, { cursor: 'hidden' }],
  ['grey words behind the terminal\'s cursor alone at the box\'s start: no caret of Claude Code\'s on their first letter', '❯ ^‡run the tests‡', /words stand/],
  ['a word in a theme\'s colour, the caret over its first letter in the terminal\'s, as 2.1.353 draws it over its hint', '❯ «h»†ello there†', /something greyed stands/, { cursor: 'hidden' }],
  ['a typed sign in a theme\'s colour, the terminal\'s cursor alone on it', '❯ ^†/compact†', /words stand/],
  ['dim words, the terminal\'s cursor alone on their first letter', '❯ ^‹hello there›', /words stand/],
  ['one letter typed under the caret, a grey ghost of the rest behind it', '❯ «f»‡ix the build‡', /something greyed stands/, { cursor: 'hidden' }],
  ['a hint cut with a «…» of the terminal\'s colour: late, never wrong', '❯ «T»‡ry "write a test for the logi‡…', /words stand/, { cursor: 'hidden' }],
  ['a word partly grey, the caret on its first letter', '❯ «u»‡ltra‡think', /words stand/, { cursor: 'hidden' }],
  ['a draft whose last line is a mark of its own', '❯ hello\r\n  ❯^', /words stand/],
  ['the tail of a screen pasted as a draft: a rule and a mark, set in', `❯ what does this mean?\r\n  ${'─'.repeat(20)}\r\n  ❯ ^`, /words stand/],
  ['the same, the cursor hidden', `❯ what does this mean?\r\n  ${'─'.repeat(20)}\r\n  ❯ `, /words stand/, { cursor: 'hidden' }],
  ['a short line of a draft that begins with a rule\'s sign, then a mark', '❯ x\r\n  ━ todo\r\n  ❯ ^', /words stand/],
  ['shell mode: «!» where the mark was', '! ^', /its prompt box is not drawn/],
  ['the agent view (← on an empty box), as 2.1.353 draws it: a prompt would start a new agent', '‡❯ «‡d»‡escribe a task for a new session‡', /agent view is open: a prompt would start a new agent/, { cursor: 'hidden' }],
  ['the agent view with the terminal unfocused, as 2.1.353 draws it', '‡❯ describe a task for a new session‡', /agent view is open/, { cursor: 'hidden' }],
  ['an agent on view', '❯ ^«M»‹essage @reviewer…›', /a prompt would go to that agent/],
  ['a message in its queue', '❯ ^«P»‹ress up to edit queued messages›', /a message waits in its queue/],
];
for (const [what, line, why, opts] of HELD) {
  test(`a note is refused, and nothing typed: ${what}`, async (t) => {
    const c = claude(t, opts);
    c.shows(line);
    await until(() => c.s.info.state === 'idle' && c.s.lastClass !== null);
    await assert.rejects(c.note(), why);
    assert.deepEqual([c.written, c.prompts], [[], []]);
  });
}

// ---------------------------------------------------------------- what the earlier guesses got wrong
test('the supervisor\'s keys without an Enter, and right behind them a note: two prompts, never one', async (t) => {
  const c = claude(t);
  await c.idle();
  c.s.write('some text'); // session.input: shown 300 ms later, after the note's first look would have been
  await assert.rejects(c.note(), /words stand in its prompt box/);
  assert.equal(typedIn(c), 0);
  c.s.write(KEYS.enter);
  await until(() => c.prompts.length === 1);
  await c.idle();
  assert.deepEqual(await c.note(), { accepted: true });
  assert.deepEqual(c.prompts, ['some text', NOTE]);
});

test('a task\'s brief goes in as a note does, and is not waited for: refused at once while keys may still show, and while words stand in the box', async (t) => {
  const c = claude(t), brief = () => c.s.submit('build the login page', { emptyBox: true, wait: false });
  await c.idle();
  c.s.write('first', { human: true });
  const at = Date.now();
  await assert.rejects(brief(), /^Error: keys were typed into it a moment ago, and may not show yet$/);
  assert.ok(Date.now() - at < 1000, 'the task may be canceled while it would wait');
  await new Promise((r) => setTimeout(r, 2100));
  await assert.rejects(brief(), /words stand in its prompt box/);
  c.s.write(KEYS.enter, { human: true });
  await until(() => c.prompts.length === 1);
  await new Promise((r) => setTimeout(r, 2100));
  assert.deepEqual([await brief(), c.prompts], [{ accepted: true }, ['first', 'build the login page']]);
});

test('A-23 AC-1: the brief of a task Lysica filed is hers in an empty box too: no Enter where the box then shows it as a shell command, and nothing typed that would run as one', async (t) => {
  const w = typed(t), brief = (text: string) => w.s.submit(text, { emptyBox: true, wait: false, hers: true });
  w.draw(BOX);
  await until(() => w.s.lastClass?.box === true && w.s.info.state === 'idle');
  await assert.rejects(brief('!touch pwned'));
  assert.deepEqual(w.written, []);
  const at = Date.now();
  w.s.hers.typed(at); // an Enter of Fleet's own, say: what it opens may not show yet
  const sent = brief('touch pwned');
  await until(() => w.written.length > 0);
  assert.ok(Date.now() - at > 1900, 'once what was last typed there had time to show');
  setTimeout(() => w.draw(BOX.replace('❯ ', '!\u00a0touch pwned')), 600);
  assert.deepEqual([await sent, w.written], [{ accepted: false, queued: true }, [bracketedPaste('touch pwned')]]);
});

test('one Escape in an empty box holds nothing back: the same note goes in, once its echo had the time to show', async (t) => {
  const c = claude(t);
  await c.idle();
  c.s.write(KEYS.esc);
  assert.deepEqual(await c.note(), { accepted: true });
  assert.deepEqual(c.prompts, [NOTE]);
});

test('«down» and «enter» at a permission question answer it and hold nothing back; so does the second of two questions', async (t) => {
  const c = claude(t);
  await c.idle();
  c.hook('UserPromptSubmit', { prompt: 'clean up' });
  c.asks(RM);
  await until(() => c.s.info.state === 'awaiting-permission');
  await assert.rejects(c.note(), /not idle \(awaiting-permission\)/);
  c.s.write(KEYS.down);
  c.s.write(KEYS.enter);
  await c.idle();
  assert.deepEqual(await c.note(), { accepted: true });
  // Two questions open at once: the box is back only after the second.
  c.hook('UserPromptSubmit', { prompt: 'write both' });
  c.asks(ASKS, 'Do you want to create x.txt?');
  c.asks(RM);
  await until(() => c.s.info.pendingPermission?.summary === 'x.txt');
  c.s.write('1');
  await until(() => c.s.lastClass?.menu === true && c.s.info.pendingPermission?.summary === 'rm -rf build');
  await assert.rejects(c.note(), /not idle \(awaiting-permission\)/, 'the second question is still open');
  c.s.write('1');
  await c.idle();
  assert.deepEqual(await c.note(), { accepted: true });
  assert.deepEqual(c.prompts, [NOTE, NOTE]);
});

test('a spawn\'s first prompt goes first: a note right behind it is refused, never pasted beside it, and goes in after it', async (t) => {
  const c = claude(t);
  const first = c.s.promptWhenReady('build the login page');
  await assert.rejects(c.note(), /another prompt of Fleet's goes first/);
  await first;
  assert.deepEqual(c.prompts, ['build the login page']);
  await c.idle();
  assert.deepEqual(await c.note(), { accepted: true });
  assert.deepEqual(c.prompts, ['build the login page', NOTE]);
});

test('a note while another prompt is being typed is refused; two notes at once go in one after the other or not at all', async (t) => {
  const c = claude(t);
  await c.idle();
  const plain = c.s.submit('the owner\'s words');
  await assert.rejects(c.note(), /another prompt of Fleet's goes first/);
  assert.deepEqual(await plain, { accepted: true });
  await c.idle();
  const both = await Promise.allSettled([c.note(), c.note()]);
  assert.deepEqual(both.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.deepEqual(c.prompts, ['the owner\'s words', NOTE]);
});

// ---------------------------------------------------------------- the guard's two looks, on a screen of its own
const EMPTY_BOX = `⏺ Done.\r\n${rule()}\r\n❯ \r\n${rule()}\r\n  ? for shortcuts\x1b[3;3H`;

/** A guard over this screen, of an idle session; `looked` runs at each of its looks (the first is 0), before the screen is read. */
function guard(t: { after(f: () => void): void }, screen: string, looked: (n: number, m: TerminalMirror) => void = () => {}, [cols, rows] = [60, 8]) {
  const m = new TerminalMirror(cols, rows);
  t.after(() => m.dispose());
  m.write(screen);
  let looks = 0;
  const g = new NoteGuard({ mirror: () => m, info: () => ({ state: 'idle' }) as SessionInfo, sealed: () => false, look: () => { looked(looks++, m); return m.flush(); }, wait: async (until) => until(), changed: () => {} });
  return { g, m, looks: () => looks };
}

test('a note is out until a prompt that holds it is taken, its claude ends, or, typed, its idle session\'s box is drawn empty; while one is out no other note goes in', async (t) => {
  const box = (line: string) => `\x1b[2J\x1b[H⏺ Done.\r\n${rule()}\r\n❯ ${line}\r\n${rule()}\r\n  ? for shortcuts\x1b[3;3H`;
  const { g, m } = guard(t, box(NOTE));
  await m.flush();
  g.pasted(NOTE);
  const typed = g.typed();
  assert.equal(g.noteOut(), ON_ITS_WAY);
  m.write(box(''));
  await m.flush();
  assert.equal(g.noteOut(), ON_ITS_WAY, 'an empty box while it is typed: its paste may not show yet');
  g.took('<task-notification>a1 done</task-notification>');
  assert.equal(g.noteOut(), ON_ITS_WAY, 'another prompt taken is not the note');
  g.took(`x${NOTE}\nBook the window seats`);
  assert.equal(g.noteOut(), null, 'taken with keys typed before it and a message queued behind it');
  typed();
  // Typed, and not seen taken: out while its words stand in the box, gone once the box is drawn empty.
  g.pasted(NOTE);
  m.write(box(NOTE));
  await m.flush();
  assert.deepEqual([g.noteOut(), g.refusal()], [IN_ITS_BOX, 'another prompt of Fleet\'s goes first'], 'its words may stand there: nothing typed now may join them');
  m.write(box(''));
  await m.flush();
  assert.deepEqual([g.noteOut(), g.refusal()], [null, null]);
  g.pasted(NOTE);
  g.ended();
  assert.equal(g.noteOut(), null, 'its claude ended');
});

test('a note not seen taken is out no longer once it stands nowhere, though no prompt asks then: as its typing ends, or as its screen is read, idle with its box drawn empty', async (t) => {
  const m = new TerminalMirror(60, 8);
  t.after(() => m.dispose());
  m.write(`⏺ Done.\r\n${rule()}\r\n❯ \r\n${rule()}\r\n  ? for shortcuts\x1b[3;3H`);
  await m.flush();
  let state: SessionInfo['state'] = 'idle';
  const g = new NoteGuard({ mirror: () => m, info: () => ({ state }) as SessionInfo, sealed: () => false, look: () => m.flush(), wait: async (until) => until(), changed: () => {} });
  // Its prompt's hook was lost: typed into her idle session, her box drawn empty as its typing ends. Then a turn that is not its own.
  g.pasted(NOTE);
  g.typed()();
  state = 'busy';
  assert.equal(g.noteOut(), null, 'its typing ended where it stood nowhere');
  // Typed while she works: in her queue as its typing ends. Her turn on it ends, its hook lost, and her screen is read.
  g.pasted(NOTE);
  g.typed()();
  assert.equal(g.noteOut(), ON_ITS_WAY, 'in her queue');
  state = 'idle';
  g.looked();
  state = 'busy';
  assert.equal(g.noteOut(), null, 'read idle, her box empty');
});

test('a key that comes right after the first look, its echo slower than the second: refused, though the screen still shows the box empty', async (t) => {
  const { g, m } = guard(t, EMPTY_BOX);
  const read = g.refusal.bind(g);
  g.refusal = () => { const why = read(); g.refusal = read; g.keys(); return why; }; // the first look reads the box, and then the key comes
  await g.firstLook();
  assert.equal(boxRefusal(classifyScreen(m.screenText()), m.drawn()), null, 'the screen alone says empty');
  assert.equal(g.refusal(), 'keys were typed into it a moment ago, and may not show yet');
});

test('a frame being drawn at the first look is waited for, and the box read once it ends; one that never ends refuses the note', async (t) => {
  const ending = guard(t, `\x1b[?2026h${EMPTY_BOX}`, (n, m) => { if (n === 1) m.write('\x1b[?2026l'); });
  await ending.g.firstLook();
  assert.deepEqual([ending.looks(), ending.g.refusal()], [2, null]);
  const endless = guard(t, `\x1b[?2026h${EMPTY_BOX}`);
  await assert.rejects(endless.g.firstLook(), /^Error: its screen is being drawn$/);
});

test('a frame half drawn at the first look, the box\'s line still empty, its words 50 ms later: the second look, 150 ms after the first, refuses', async (t) => {
  // On Windows ConPTY sends no synchronized output (the 2.1.353 recording holds no ?2026): the time between the two looks is all that lets a frame end.
  const words = '\x1b[3;3Hhello\x1b[7m \x1b[27m';
  const { g, m, looks } = guard(t, `\x1b[?25l${EMPTY_BOX}`, (n, m) => { if (n === 0) void m.flush().then(() => setTimeout(() => m.write(words), 50)); }); // after what the look saw, however long that took
  await g.firstLook();
  assert.equal(looks(), 1);
  await m.flush(); // the second look, in the step of the paste (ManagedSession.submit: asks() reads the screen as it is that moment)
  assert.equal(g.refusal(), 'words stand in its prompt box');
});

test('the box\'s rows as 2.1.353 wrote them on Windows, byte for byte: empty, a collapsed paste, the agent view with the terminal focused and not', async (t) => {
  const R = '─'.repeat(120);
  // docs/spikes/tui-web/results/2026-12-20-box-windows: run 2, events 35, 146 and 105, and run 3, event 75, from the end of the line above the
  // box's upper rule. The run hid the cursor at its start and kept it hidden. In the session's own box a no-break space follows the mark.
  const ROWS: Array<[string, string, string | null]> = [
    ['empty', `\x1b[K\r\n\x1b[100X\x1b[38;2;168;168;168m\x1b[100C◐ medium · /effort  \x1b[38;2;136;136;136m\r\n${R}\x1b[m❯\u00a0\x1b[7m \x1b[27m\x1b[K\x1b[38;2;136;136;136m\r\n${R}\x1b[m  \x1b[38;2;168;168;168m⏸ manual mode on\x1b[K\x1b[102C`, null],
    ['a collapsed paste', `\x1b[K\x1b[38;2;136;136;136m\r\n${R}\x1b[m❯\u00a0[Pasted text #1]\x1b[7m \x1b[27m\x1b[K\x1b[38;2;136;136;136m\r\n${R}\x1b[m  \x1b[38;2;168;168;168mpaste again to expand\x1b[K\x1b[97C`, 'words stand in its prompt box'],
    ['the agent view', `\x1b[K\x1b[2m\r\n${R}\x1b[38;2;168;168;168m\x1b[22m❯ \x1b[m\x1b[7md\x1b[38;2;168;168;168m\x1b[27mescribe a task for a new session\x1b[K\x1b[m\x1b[2m\r\n${R}\x1b[22m  \x1b[38;2;168;168;168menter to return · space to reply · ctrl+x to remove · ? for shortcuts\x1b[K\x1b[49C`, 'its agent view is open: a prompt would start a new agent'],
    ['the agent view, unfocused', `\x1b[K\x1b[2m\r\n${R}\x1b[38;2;168;168;168m\x1b[22m❯ describe a task for a new session\x1b[K\x1b[m\x1b[2m\r\n${R}\x1b[22m  \x1b[38;2;168;168;168menter to return · space to reply · ctrl+x to remove · ? for shortcuts\x1b[K\x1b[49C`, 'its agent view is open: a prompt would start a new agent'],
  ];
  for (const [what, bytes, why] of ROWS) {
    const { g, m } = guard(t, `\x1b[?25l${bytes}`, () => {}, [120, 6]);
    await m.flush();
    assert.equal(g.refusal(), why, what);
  }
});

test('every scene of the runs of 2.1.353 and 2.1.358 that were recorded, all their bytes replayed through the mirror, reads as their READMEs say', async () => {
  // At each scene (an `m` record, the screen settled): e empty, a note goes in; w words; a the agent view; n no box drawn (a setup screen, shell mode, the
  // agent view's hint wrapped at 30 columns). In five, in the order of the scenes.
  const SAYS: Record<string, string | null> = { e: null, w: 'words stand in its prompt box', a: 'its agent view is open: a prompt would start a new agent', n: 'its prompt box is not drawn' };
  const RUNS = [
    ['2026-12-20-box-windows/run2.jsonl', 'nnnne wweee eawae newew ewwew eewea nee'], ['2026-12-20-box-windows/run3.jsonl', 'eeeww weaaa e'],
    // 2.1.358 shows a hint in an empty box: under its own caret, and under the terminal's cursor (native), in a dark and in light themes.
    ['2026-12-24-hint-windows/dark.jsonl', 'nnnnn eeeee wwwww ewwww ewwew wenee ewwee aae'], ['2026-12-24-hint-windows/dark-native.jsonl', 'eeeew wwwwe wwwwe wweww eneee wweea ae'],
    ['2026-12-24-hint-windows/light.jsonl', 'nnnnn neeee wwewe ewwee'], ['2026-12-24-hint-windows/light-native.jsonl', 'eeeww eweew wee'], ['2026-12-24-hint-windows/light-ansi-native.jsonl', 'nnnnn neeee wwe'],
  ];
  for (const [file, says] of RUNS) {
    const m = new TerminalMirror(120, 40), read: Array<[string, string | null]> = [];
    for (const line of fs.readFileSync(new URL(`../../../../docs/spikes/tui-web/results/${file}`, import.meta.url), 'utf8').split('\n').filter(Boolean)) {
      const r = JSON.parse(line);
      if (r.k === 'o') m.write(r.d);
      else if (r.k === 'r') m.resize(r.d.cols, r.d.rows);
      else if (r.k === 'm') { await m.flush(); read.push([r.d.name, boxRefusal(classifyScreen(m.screenText()), m.drawn())]); }
    }
    m.dispose();
    const codes = says.replaceAll(' ', '');
    assert.deepEqual(read, read.map(([name], i) => [name, SAYS[codes[i]]]), file);
    assert.equal(read.length, codes.length, file);
  }
});

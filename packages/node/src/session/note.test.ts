// A note of Fleet's goes only into an empty prompt box (session.note): read through the real mirror and classifier, off a screen
// drawn as Claude Code draws it. The box is written `‹dim›`, `«inverse»`, `‡grey, not dim‡` (the colour 2.1.353 draws its hint in), `^`
// where the cursor stands. As 2.1.353 drew it on Windows (docs/spikes/tui-web/results/2026-12-20-box-windows): the cursor hidden, the caret
// an inverse cell, an empty box nothing but that caret.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { boxRefusal, classifyScreen } from '@fleet/claude';
import { bracketedPaste, KEYS, type SessionInfo } from '@fleet/protocol';
import { TerminalMirror } from '@fleet/terminal';
import { ManagedSession } from './managed-session.ts';
import { NoteGuard } from './note.ts';
import { ASKS, dialog, host, info, RM, until } from './typed.testkit.ts';

const NOTE = '[Fleet] Release b0b0 is live.';
const rule = (name = '') => (name ? `── ${name} ${'─'.repeat(50)}` : '─'.repeat(60));

/** A box's lines in markup as the terminal gets them, and where its caret stands, from the box's first line (null: they have none). */
function ansi(line: string): { data: string; caret: { row: number; col: number } | null } {
  let data = '', row = 0, col = 0, caret: { row: number; col: number } | null = null, grey = false;
  const codes: Record<string, string> = { '‹': '\x1b[2m', '›': '\x1b[22m', '«': '\x1b[7m', '»': '\x1b[27m' };
  for (const ch of line) {
    if (codes[ch]) data += codes[ch];
    else if (ch === '‡') data += (grey = !grey) ? '\x1b[38;2;168;168;168m' : '\x1b[39m';
    else if (ch === '^') caret = { row, col };
    else { data += ch; if (ch === '\n') row++; else col = ch === '\r' ? 0 : col + 1; }
  }
  return { data, caret };
}

/**
 * Claude Code as far as the box goes, on a PTY that is none: it reads its terminal when its loop is free, here 20 ms after the first key
 * waits, and all that came meanwhile in one chunk, as a PTY hands it over; keys show `echoMs` after they come, as a loaded machine shows
 * them; a paste goes into the box; an Enter read alone sends what stands there (UserPromptSubmit, then Stop) or answers the open question,
 * and one read with other keys is a new line among them, as Claude Code takes a chunk of text for a paste (docs/spikes/tui-web: "text\r"
 * in one chunk). Each prompt it took is in `prompts`, so two that went in as one are seen. Unless told what to show, it draws the box as
 * 2.1.353 did: the cursor hidden, the caret an inverse blank behind what stands in it.
 */
function claude(t: { after(f: () => void): void }, opts: { echoMs?: number; cursor?: 'shown' | 'hidden'; footer?: string } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-note-'));
  const written: string[] = [], prompts: string[] = [], events: Array<{ kind: string; data: object }> = [];
  let print = (_: string) => {}, box = '', fixed: string | null = null, top = rule(), pasted: (() => void) | null = null, answered: (() => void) | null = null, step = '';
  /** The questions open, the first one's dialog on the screen. */
  const asked: Array<{ call: object; screen: string }> = [];
  const show = (line: string, hidden = opts.cursor === 'hidden') => {
    const { data, caret } = ansi(line);
    const cursor = hidden ? '\x1b[?25l' : `\x1b[?25h${caret === null ? '\x1b[6;1H' : `\x1b[${3 + caret.row};${caret.col + 1}H`}`;
    print(`\x1b[2J\x1b[H⏺ Done.\r\n${top}\r\n${data}\r\n${rule()}\r\n${opts.footer ?? '  ? for shortcuts'}${cursor}`);
  };
  const draw = () => { if (asked.length) print(`\x1b[2J\x1b[H${asked[0].screen}`); else if (fixed !== null) show(fixed); else show(`❯ ${box.replaceAll('\n', '\r\n  ')}« »`, true); };
  const later = () => setTimeout(draw, opts.echoMs ?? 300);
  const hook = (name: string, more: object = {}) => s.handleHook({ hook_event_name: name, ...more });
  /** One key, a paste, or a run of text read at once. */
  const key = (d: string) => {
    fixed = null;
    if (asked.length) {
      if (d !== KEYS.enter && !/^\d$/.test(d)) return;
      const { call } = asked.shift()!;
      draw();
      hook('PostToolUse', call);
      if (!asked.length) hook('Stop', { last_assistant_message: 'done' });
      const then = answered;
      answered = null;
      then?.();
      return;
    }
    if (d.startsWith('\x1b[200~')) { box += d.slice(6, -6); later(); const then = pasted; pasted = null; then?.(); return; }
    if (d === KEYS.enter) {
      if (box.trim()) { prompts.push(box); hook('UserPromptSubmit', { prompt: box }); box = ''; setTimeout(() => hook('Stop', { last_assistant_message: 'done' }), 50); }
      later();
      return;
    }
    if (d.startsWith('\x1b')) { later(); return; } // an Esc, an arrow: nothing written
    box += d.replaceAll('\r', '\n');
    later();
  };
  const read = (chunk: string) => { for (const [d] of chunk.matchAll(/\x1b\[200~[^]*?\x1b\[201~|\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b|[^\x1b]+/g)) key(d); };
  const spawner = () => ({
    pid: 2 ** 30, exit: null, resize: () => {}, kill: () => {}, onExit: () => () => {},
    onData: (f: typeof print) => { print = f; },
    write: (d: string) => {
      written.push(d);
      if (!step) setTimeout(() => { const chunk = step; step = ''; read(chunk); }, 20);
      step += d;
    },
  });
  const s = new ManagedSession({ ...host(dir, process.execPath, []), spawner: spawner as never, event: (_, kind, data) => { events.push({ kind, data }); } }, info(dir));
  s.start(false);
  t.after(() => { s.dispose(); fs.rmSync(dir, { recursive: true, force: true }); });
  hook('SessionStart');
  draw();
  return {
    s, written, prompts, events, hook,
    /** Claude Code draws this box line, whatever stands in its model, until the next key. */
    shows: (line: string, name = '') => { fixed = line; top = rule(name); draw(); },
    /** It asks for a permission, in the place of the box (behind the question open, if one is). */
    asks: (call: object, question = 'Do you want to proceed?') => { asked.push({ call, screen: dialog(question) }); hook('PermissionRequest', call); draw(); },
    note: () => s.submit(NOTE, { emptyBox: true }),
    /** Runs `f` once a paste has come, in the same step. */
    whenPasted: (f: () => void) => { pasted = f; },
    /** Runs `f` once a key answered a question, in the same step: its dialog gone, its hooks sent. */
    whenAnswered: (f: () => void) => { answered = f; },
    idle: () => until(() => s.info.state === 'idle' && s.lastClass?.box === true),
  };
}

const typedIn = (c: { written: string[] }) => c.written.filter((w) => w === bracketedPaste(NOTE)).length;

// ---------------------------------------------------------------- the table: what the box shows, and whether a note goes in
const EMPTY: Array<[string, string, Parameters<typeof claude>[1]?, string?]> = [
  ['as 2.1.353 draws it: the caret an inverse blank, the cursor hidden', '❯ « »', { cursor: 'hidden' }],
  ['as 2.1.353 draws it with the terminal unfocused: no caret at all', '❯ ', { cursor: 'hidden' }],
  ['nothing in it, the cursor shown at its start', '❯ ^'],
  ['a hint drawn as 2.1.353 draws the agent view\'s: its first letter under the caret, the rest grey', '❯ «T»‡ry "fix lint errors"‡', { cursor: 'hidden' }],
  ['a grey hint with no caret drawn, the cursor shown at the box\'s start', '❯ ^‡run the tests‡'],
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
  ['something grey and no caret at all, the cursor hidden: what Claude Code puts in the box itself may be drawn so', '❯ ‡run the tests‡', /^Error: something greyed stands in its prompt box, and no caret shows that it is only a hint$/, { cursor: 'hidden' }],
  ['the same, dim', '❯ ‹run the tests›', /something greyed stands/, { cursor: 'hidden' }],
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
    await c.idle().catch(() => undefined);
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

test('keys of the owner\'s that come between a note\'s paste and its Enter go in once the note was taken, never in the read of its Enter: never inside the note, read as Fleet\'s', async (t) => {
  const c = claude(t);
  await c.idle();
  c.whenPasted(() => c.s.write('rm the old branch', { human: true }));
  assert.deepEqual(await c.note(), { accepted: true });
  await until(() => c.written.length === 3);
  assert.deepEqual(c.prompts, [NOTE]);
  assert.deepEqual(c.written, [bracketedPaste(NOTE), KEYS.enter, 'rm the old branch'], 'theirs stand in the box, unsent');
});

test('keys of the owner\'s held while a note goes in are written as they came, an Enter alone: never read with the keys before it, as a new line', async (t) => {
  const c = claude(t);
  await c.idle();
  c.whenPasted(() => {
    c.s.write('h', { human: true });
    setTimeout(() => c.s.write('i', { human: true }), 60);
    setTimeout(() => c.s.write(KEYS.enter, { human: true }), 120);
  });
  assert.deepEqual(await c.note(), { accepted: true });
  await until(() => c.prompts.length === 2);
  assert.deepEqual(c.prompts, [NOTE, 'hi'], 'theirs sent as they typed it, in their name');
});

test('keys of the owner\'s held for one prompt of Fleet\'s stay held while the next one goes in: never written at its look, in the step of its paste', async (t) => {
  const c = claude(t);
  await c.idle();
  c.whenPasted(() => { c.s.write('h', { human: true }); c.s.write('i', { human: true }); });
  assert.deepEqual(await c.s.submit('first words'), { accepted: true });
  assert.deepEqual(await c.s.submit('second words'), { accepted: true });
  await until(() => c.written.length === 6);
  assert.deepEqual(c.prompts, ['first words', 'second words']);
  assert.deepEqual(c.written, [bracketedPaste('first words'), KEYS.enter, bracketedPaste('second words'), KEYS.enter, 'h', 'i'], 'theirs stand in the box, unsent');
});

test('a key of the owner\'s typed as a question opens under a note never answers it: it waits for the note, and a key typed at the drawn dialog answers it', async (t) => {
  const c = claude(t);
  await c.idle();
  // The question's hook and dialog come right behind the paste, the owner's key just before them: meant for the box, it would choose «2» there.
  c.whenPasted(() => { c.s.write('2', { human: true }); c.asks(RM); });
  assert.deepEqual(await c.note(), { accepted: false, queued: true });
  await until(() => c.s.lastClass?.menu === true);
  assert.deepEqual(c.written, [bracketedPaste(NOTE)], 'nothing answered the dialog');
  c.s.write('1', { human: true });
  await until(() => c.written.length === 4);
  assert.deepEqual(c.written, [bracketedPaste(NOTE), '1', KEYS.enter, '2']);
  assert.deepEqual(c.prompts, [NOTE]);
});

test('keys of the owner\'s typed at a dialog over a note go into it one a look while it stands; one that comes as it closes, before a look saw it gone, goes nowhere: never into the note', async (t) => {
  const c = claude(t);
  await c.idle();
  c.whenPasted(() => c.asks(RM));
  assert.deepEqual(await c.note(), { accepted: false, queued: true });
  await until(() => c.s.lastClass?.menu === true);
  // In the step the dialog reads the Enter and is gone, its hooks sent, the box with the note in it drawn again, comes an «x»: the screen as
  // last read still shows the dialog. Typed into the box, it would go in with the note's Enter, inside Fleet's note.
  c.whenAnswered(() => c.s.write('x', { human: true }));
  c.s.write(KEYS.down, { human: true });
  c.s.write(KEYS.enter, { human: true });
  await until(() => c.prompts.length === 1);
  assert.deepEqual([c.prompts, c.written], [[NOTE], [bracketedPaste(NOTE), KEYS.down, KEYS.enter, KEYS.enter]]);
  assert.deepEqual(c.events.filter((e) => e.kind === 'session.input.dropped').map((e) => e.data), [{ inputs: 1, reason: 'typed at a dialog that is not there any more' }]);
});

// ---------------------------------------------------------------- the guard's two looks, on a screen of its own
const EMPTY_BOX = `⏺ Done.\r\n${rule()}\r\n❯ \r\n${rule()}\r\n  ? for shortcuts\x1b[3;3H`;

/** A guard over this screen, of an idle session; `looked` runs at each of its looks (the first is 0), before the screen is read. */
function guard(t: { after(f: () => void): void }, screen: string, looked: (n: number, m: TerminalMirror) => void = () => {}, [cols, rows] = [60, 8]) {
  const m = new TerminalMirror(cols, rows);
  t.after(() => m.dispose());
  m.write(screen);
  let looks = 0;
  const g = new NoteGuard({ mirror: () => m, info: () => ({ state: 'idle' }) as SessionInfo, sealed: () => false, look: () => { looked(looks++, m); return m.flush(); }, carried: () => {} });
  return { g, m, looks: () => looks };
}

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

test('every scene of the two runs of 2.1.353 that were recorded, all their bytes replayed through the mirror, reads as their README says', async () => {
  // At each scene (an `m` record, the screen settled): e empty, a note goes in; w words; a the agent view; n no box drawn (a setup screen, shell mode, the
  // agent view's hint wrapped at 30 columns). In five, in the order of the scenes.
  const SAYS: Record<string, string | null> = { e: null, w: 'words stand in its prompt box', a: 'its agent view is open: a prompt would start a new agent', n: 'its prompt box is not drawn' };
  const RUNS = [['run2.jsonl', 'nnnne wweee eawae newew ewwew eewea nee'], ['run3.jsonl', 'eeeww weaaa e']];
  for (const [file, says] of RUNS) {
    const m = new TerminalMirror(120, 40), read: Array<[string, string | null]> = [];
    for (const line of fs.readFileSync(new URL(`../../../../docs/spikes/tui-web/results/2026-12-20-box-windows/${file}`, import.meta.url), 'utf8').split('\n').filter(Boolean)) {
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

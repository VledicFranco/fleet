// A note of Fleet's goes only into an empty prompt box (session.note): read through the real mirror and classifier, off a screen
// drawn as Claude Code draws it. The box is written `‹dim›`, `«inverse»`, `‡grey, not dim‡`, `^` where the cursor stands.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bracketedPaste, KEYS } from '@fleet/protocol';
import { ManagedSession } from './managed-session.ts';
import { ASKS, dialog, host, info, RM, until } from './typed.testkit.ts';

const NOTE = '[Fleet] Release b0b0 is live.';
const rule = (name = '') => (name ? `── ${name} ${'─'.repeat(50)}` : '─'.repeat(60));
const HINT = '«T»‹ry "fix lint errors"›', SUGGESTION = '«r»‹un the tests›';

/** A box line in markup as the terminal gets it, and where its caret stands (null: the line has none). */
function ansi(line: string): { data: string; caret: number | null } {
  let data = '', col = 0, caret: number | null = null, grey = false;
  const codes: Record<string, string> = { '‹': '\x1b[2m', '›': '\x1b[22m', '«': '\x1b[7m', '»': '\x1b[27m' };
  for (const ch of line) {
    if (codes[ch]) data += codes[ch];
    else if (ch === '‡') data += (grey = !grey) ? '\x1b[38;5;245m' : '\x1b[39m';
    else if (ch === '^') caret = col;
    else { data += ch; col++; }
  }
  return { data, caret };
}

/**
 * Claude Code as far as the box goes, on a PTY that is none: keys show `echoMs` after they come, as a loaded machine shows them; a paste
 * goes into the box; an Enter sends what stands there (UserPromptSubmit, then Stop) or answers the open question. Each prompt it took is
 * in `prompts`, so two that went in as one are seen.
 */
function claude(t: { after(f: () => void): void }, opts: { echoMs?: number; cursor?: 'shown' | 'hidden'; footer?: string } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-note-'));
  const written: string[] = [], prompts: string[] = [];
  let print = (_: string) => {}, box = '', fixed: string | null = null, top = rule(), turns = 0;
  /** The questions open, the first one's dialog on the screen. */
  const asked: Array<{ call: object; screen: string }> = [];
  const show = (line: string) => {
    const { data, caret } = ansi(line);
    const cursor = opts.cursor === 'hidden' ? '\x1b[?25l' : `\x1b[?25h${caret === null ? '\x1b[6;1H' : `\x1b[3;${caret + 1}H`}`;
    print(`\x1b[2J\x1b[H⏺ Done.\r\n${top}\r\n${data}\r\n${rule()}\r\n${opts.footer ?? '  ? for shortcuts'}${cursor}`);
  };
  const draw = () => { if (asked.length) print(`\x1b[2J\x1b[H${asked[0].screen}`); else show(fixed ?? (box ? `❯ ${box.replaceAll('\n', '\r\n  ')}^` : `❯ ^${turns ? SUGGESTION : HINT}`)); };
  const later = () => setTimeout(draw, opts.echoMs ?? 300);
  const hook = (name: string, more: object = {}) => s.handleHook({ hook_event_name: name, ...more });
  const spawner = () => ({
    pid: 2 ** 30, exit: null, resize: () => {}, kill: () => {}, onExit: () => () => {},
    onData: (f: typeof print) => { print = f; },
    write: (d: string) => {
      written.push(d);
      fixed = null;
      if (asked.length) {
        if (d !== KEYS.enter && !/^\d$/.test(d)) return;
        const { call } = asked.shift()!;
        draw();
        hook('PostToolUse', call);
        if (!asked.length) hook('Stop', { last_assistant_message: 'done' });
        return;
      }
      if (d.startsWith('\x1b[200~')) { box += d.slice(6, -6); later(); return; }
      if (d === KEYS.enter) {
        if (box.trim()) { prompts.push(box); hook('UserPromptSubmit', { prompt: box }); box = ''; turns++; setTimeout(() => hook('Stop', { last_assistant_message: 'done' }), 50); }
        later();
        return;
      }
      if (d === KEYS.esc || d.startsWith('\x1b')) { later(); return; } // an Esc, an arrow: nothing written
      box += d;
      later();
    },
  });
  const s = new ManagedSession({ ...host(dir, process.execPath, []), spawner: spawner as never }, info(dir));
  s.start(false);
  t.after(() => { s.dispose(); fs.rmSync(dir, { recursive: true, force: true }); });
  hook('SessionStart');
  draw();
  return {
    s, written, prompts, hook,
    /** Claude Code draws this box line, whatever stands in its model, until the next key. */
    shows: (line: string, name = '') => { fixed = line; top = rule(name); draw(); },
    /** It asks for a permission, in the place of the box (behind the question open, if one is). */
    asks: (call: object, question = 'Do you want to proceed?') => { asked.push({ call, screen: dialog(question) }); hook('PermissionRequest', call); draw(); },
    note: () => s.submit(NOTE, { emptyBox: true }),
    idle: () => until(() => s.info.state === 'idle' && s.lastClass?.box === true),
  };
}

const typedIn = (c: { written: string[] }) => c.written.filter((w) => w === bracketedPaste(NOTE)).length;

// ---------------------------------------------------------------- the table: what the box shows, and whether a note goes in
const EMPTY: Array<[string, string, Parameters<typeof claude>[1]?, string?]> = [
  ['nothing in it', '❯ ^'],
  ['the hint before the first prompt, its first letter under the caret', `❯ ^${HINT}`],
  ['a suggestion after a turn', `❯ ^${SUGGESTION}`],
  ['a hint with the terminal unfocused: no caret on it', '❯ ^‹run the tests›'],
  ['a hint cut short by a narrow terminal', '❯ ^«T»‹ry "write a test for the logi›…'],
  ['the session\'s name in its upper rule', `❯ ^${HINT}`, {}, 'fleet-lysica'],
  ['the cursor hidden, as a Windows console keeps it where it was', `❯ «T»‹ry "fix lint errors"›`, { cursor: 'hidden' }],
  ['vim mode, inserting', `❯ ^${HINT}`, { footer: '  -- INSERT --' }],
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
  ['words typed, the caret behind them', '❯ fix the build^', /^Error: words stand in its prompt box$/],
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
  ['a draft whose last line is a mark of its own', '❯ hello\r\n  ❯^', /words stand/],
  ['a hint drawn grey but not dim (no colours, another program\'s style): late, never wrong', '❯ ^‡Try "fix lint errors"‡', /words stand/],
  ['shell mode: «!» where the mark was', '! ^', /its prompt box is not drawn/],
  ['the agent view (← on an empty box): a prompt would start a new agent', '❯ ^«d»‹escribe a task for a new session›', /agent view is open: a prompt would start a new agent/],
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

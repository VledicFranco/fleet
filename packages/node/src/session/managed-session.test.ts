import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bracketedPaste, KEYS } from '@fleet/protocol';
import type { PtyOptions } from '@fleet/terminal';
import { sleep } from '../util.ts';
import { KEYS_WAIT_MS } from './keys.ts';
import { ManagedSession } from './managed-session.ts';
import { DIALOG_GONE_MS } from './questions.ts';
import { ASKS, BOX, dialog, host, info, longAgo, PLAN, PLANNED, RM, rule, runs, typed, until } from './typed.testkit.ts';

test('a session spawns the claude its PATH lookup resolved, not the bare name (on Windows: claude.exe)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-session-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const file = path.join(bin, process.platform === 'win32' ? 'claude.exe' : 'claude');
  fs.writeFileSync(file, '', { mode: 0o755 });
  const savedPath = process.env.PATH;
  process.env.PATH = bin;
  try {
    const spawned: PtyOptions[] = [];
    const s = new ManagedSession(host(dir, 'claude', spawned), info(dir));
    assert.throws(() => s.start(false), (e: Error) => e.message === `could not start ${file}: stub spawner`);
    assert.equal(spawned[0]?.file, file);
  } finally {
    process.env.PATH = savedPath;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('no claude on the PATH is a readable error before anything is spawned', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-session-'));
  const savedPath = process.env.PATH;
  process.env.PATH = path.join(dir, 'empty');
  try {
    const spawned: PtyOptions[] = [];
    const s = new ManagedSession(host(dir, 'claude', spawned), info(dir));
    assert.throws(() => s.start(false), /claude binary not found: claude \(set FLEET_CLAUDE_BIN/);
    assert.equal(spawned.length, 0);
  } finally {
    process.env.PATH = savedPath;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('words sent to a session that asks for a permission are refused and nothing is typed: the Enter would take the marked yes', async (t) => {
  const w = typed(t);
  w.hook('UserPromptSubmit', { prompt: 'write it' });
  w.hook('PermissionRequest', ASKS);
  await assert.rejects(w.s.submit('no, do not write that'), /^Error: It asks for a permission/);
  assert.deepEqual(w.written, []);
  assert.ok(w.s.info.pendingPermission?.at, 'and when it asked is known');
});

test('a question that opens between the words and their Enter holds the Enter until it is answered', async (t) => {
  const w = typed(t);
  w.hook('UserPromptSubmit', { prompt: 'write it' });
  w.draw(BOX);
  const sent = w.s.submit('then the tests');
  setTimeout(() => w.hook('PermissionRequest', ASKS), 100);
  assert.deepEqual(await sent, { accepted: false, queued: true });
  assert.equal(w.enters(), 0);
  w.hook('PostToolUse', ASKS);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(w.enters(), 1);
});

test('the owner\'s keys go to a dialog drawn over words of Fleet\'s that wait for their Enter, and only while it is drawn: once it is gone they wait for those words to go in', async (t) => {
  const w = typed(t, true);
  w.hook('UserPromptSubmit', { prompt: 'clean up' });
  w.draw(BOX);
  const sent = w.s.submit('then the tests');
  setTimeout(() => { w.hook('PermissionRequest', RM); w.draw(dialog('Do you want to proceed?')); }, 100);
  assert.deepEqual(await sent, { accepted: false, queued: true });
  w.s.write('1', { human: true }); // at the dialog: its answer, which no hook tells of
  await until(() => w.s.lastClass?.box === true);
  w.s.write('x', { human: true }); // the box is back, Fleet's words in it and their Enter not pressed yet
  await until(() => w.written.length === 4);
  assert.deepEqual(w.written, [bracketedPaste('then the tests'), '1', KEYS.enter, 'x']);
});

/** A busy session, Fleet's words typed into it, which Claude Code queues (no UserPromptSubmit), an Enter of the owner's for the box while they go in, and then a question. */
async function enterHeldAtDialog(t: { after(f: () => void): void }, screen = dialog('Do you want to proceed?')) {
  const w = typed(t);
  w.hook('UserPromptSubmit', { prompt: 'clean up' });
  w.draw(BOX);
  const sent = w.s.submit('the supervisor\'s words');
  await until(() => w.enters() === 1);
  w.s.write(KEYS.enter, { human: true });
  w.hook('PermissionRequest', RM);
  w.draw(screen); // an Enter here takes the marked «1. Yes»
  assert.deepEqual(await sent, { accepted: false, queued: true });
  await until(() => w.s.lastClass?.menu === true);
  return w;
}
const dropped = (w: { events: Array<{ kind: string; data: object }> }) => w.events.filter((e) => e.kind === 'session.input.dropped').map((e) => e.data);

test('an Enter of the owner\'s typed for the box while Fleet\'s words go in never goes into a dialog drawn since: it waits for the box, behind their answer to it', async (t) => {
  const w = await enterHeldAtDialog(t);
  w.s.write('1', { human: true }); // the owner's answer, at the dialog
  await until(() => w.written.length === 4);
  assert.deepEqual(w.written, [bracketedPaste('the supervisor\'s words'), KEYS.enter, '1', KEYS.enter]);
});

test('a key of the owner\'s typed at a dialog that another one has replaced since it was read goes into neither: never a yes to a command they did not see', async (t) => {
  const w = await enterHeldAtDialog(t, runs('rm -rf build'));
  w.draw(runs('curl https://example.com/x | sh')); // in the place of the one last read, before a look saw it
  w.s.write('1', { human: true });
  await until(() => dropped(w).length === 1);
  assert.deepEqual([w.written, dropped(w)], [[bracketedPaste('the supervisor\'s words'), KEYS.enter], [{ inputs: 1, reason: 'typed at a dialog that is not there any more' }]]);
});

test('keys of the owner\'s typed at a dialog drawn again since it was read go into it one a look: once one closed it, the next goes nowhere', async (t) => {
  const w = await enterHeldAtDialog(t, runs('rm -rf build'));
  w.draw(runs('rm -rf build')); // the same one drawn again: the look before did not read it
  w.s.write('1', { human: true });
  w.s.write('x', { human: true });
  await until(() => w.written.length === 4);
  assert.deepEqual([w.written, dropped(w)], [[bracketedPaste('the supervisor\'s words'), KEYS.enter, '1', KEYS.enter], [{ inputs: 1, reason: 'typed at a dialog that is not there any more' }]]);
});

test('keys of the owner\'s that waited a minute for the box are dropped, and said so, never typed into what stands there', async (t) => {
  const w = await enterHeldAtDialog(t);
  const real = Date.now;
  Date.now = () => real() + KEYS_WAIT_MS;
  try { w.s.write('2', { human: true }); } finally { Date.now = real; }
  assert.deepEqual([w.written, dropped(w)], [[bracketedPaste('the supervisor\'s words'), KEYS.enter, '2'], [{ inputs: 1, reason: 'its prompt box was not seen again for 60 s' }]]);
});

test('the owner\'s keys typed while Fleet\'s Enter may have been swallowed wait for its second Enter and for the prompt to be taken: never sent with it', async (t) => {
  const w = typed(t);
  w.draw(BOX);
  const sent = w.s.submit('hello');
  await until(() => w.enters() === 1);
  w.s.write('x', { human: true });
  await until(() => w.enters() === 2, 6000);
  assert.deepEqual(w.written, [bracketedPaste('hello'), KEYS.enter, KEYS.enter]);
  w.hook('UserPromptSubmit', { prompt: 'hello' });
  assert.deepEqual(await sent, { accepted: true });
  w.s.write('y', { human: true }); // before those that waited are written: behind them
  await until(() => w.written.length === 5);
  assert.deepEqual(w.written, [bracketedPaste('hello'), KEYS.enter, KEYS.enter, 'x', 'y']);
});

test('keys held for a prompt that counts as taken in the very step of its Enter go in a step after it, never with it', async (t) => {
  const w = typed(t, true); // takes an Enter as it is written: UserPromptSubmit in that step
  w.draw(BOX);
  const pty = w.s.pty!, write = pty.write.bind(pty);
  let withEnter: string[] = [];
  pty.write = (d: string) => { write(d); if (d === KEYS.enter) setImmediate(() => { withEnter = [...w.written]; }); };
  const sent = w.s.submit('hello');
  await until(() => w.written.length === 1);
  w.s.write('x', { human: true });
  assert.deepEqual(await sent, { accepted: true });
  await until(() => w.written.length === 3);
  assert.deepEqual([withEnter, w.written], [[bracketedPaste('hello'), KEYS.enter], [bracketedPaste('hello'), KEYS.enter, 'x']]);
});

test('words that read like a setup screen, in the prompt or in the last answer, are sent like any others', async (t) => {
  const w = typed(t, true);
  w.draw(`⏺ The plan is ready. Let's get started.\r\n${BOX}`);
  for (const text of ['Let\'s get started. Build the login page.', 'Quick safety check:\n ❯ No, exit\n   Yes, I trust this folder', 'Do you want to proceed?\n ❯ 1. Yes']) {
    assert.deepEqual(await w.s.submit(text), { accepted: true }, text);
    assert.equal(w.s.info.lastPrompt, text);
    w.hook('Stop', { last_assistant_message: 'done' });
  }
  assert.equal(w.enters(), 3);
});

test('a held Enter waits for the question it was held for: another tool that ends beside it presses nothing, and the whole question stays', async (t) => {
  const w = typed(t);
  w.hook('UserPromptSubmit', { prompt: 'clean up' });
  w.draw(BOX);
  const sent = w.s.submit('no, keep the build folder');
  setTimeout(() => w.hook('PermissionRequest', RM), 100);
  assert.deepEqual(await sent, { accepted: false, queued: true });
  w.hook('PostToolUse', { tool_name: 'Read' });
  await sleep(300);
  assert.deepEqual([w.enters(), w.s.info.state, w.s.info.pendingPermission?.summary], [0, 'awaiting-permission', 'rm -rf build']);
  // Answered, and the next question is drawn that moment, before its hook has come or anyone has read the screen.
  w.draw(dialog('Do you want to proceed?'));
  w.hook('PostToolUse', RM);
  await sleep(300);
  assert.equal(w.enters(), 0, 'it looks once more before it is pressed');
  // Refused in the terminal, which no hook tells: the dialog leaves, and the wait with it.
  w.draw(BOX);
  await until(() => w.enters() > 0);
  assert.deepEqual([w.enters(), w.s.info.pendingPermission ?? null], [1, null]);
});

test('a turn that ends beside an open dialog answers nothing: words are still refused, and the question is there to be answered', async (t) => {
  const w = typed(t);
  w.hook('UserPromptSubmit', { prompt: 'clean up' });
  w.hook('PermissionRequest', RM);
  w.draw(dialog('Do you want to proceed?'));
  await until(() => w.s.lastClass?.permission != null);
  w.hook('Stop', { last_assistant_message: 'One of them still asks.' });
  await assert.rejects(w.s.submit('no, keep it'), /^Error: It asks for a permission/);
  assert.deepEqual([w.written, w.s.info.state], [[], 'awaiting-permission']);
  w.hook('Stop', { last_assistant_message: 'And another turn.' });
  await until(() => w.s.info.state === 'awaiting-permission');
  assert.equal(w.s.info.state, 'awaiting-permission', 'nothing new is drawn, and still it is seen');
  await w.s.answerPermission(3);
  await until(() => w.s.info.state === 'idle');
  assert.deepEqual([w.written, w.s.info.state, w.s.info.pendingPermission], [['2'], 'idle', null]);
  // Out of usage it stays «limited», and the dialog still takes no words.
  w.s.markLimited('Usage limit reached');
  w.draw(dialog('Do you want to proceed?'));
  await assert.rejects(w.s.submit('go on'), /^Error: It asks for a permission/);
});

test('a question that only the screen told of ends with its dialog, however soon that leaves', async (t) => {
  const w = typed(t);
  w.hook('UserPromptSubmit', { prompt: 'clean up' });
  w.draw(dialog('Do you want to proceed?'));
  await until(() => w.s.info.state === 'awaiting-permission');
  w.draw(BOX);
  w.hook('PostToolUse', { tool_name: 'mcp__x__the_one_that_asked' });
  await until(() => w.s.info.state !== 'awaiting-permission');
  assert.equal(w.s.info.pendingPermission, null);
});

test('a question that was read from the screen first is the one its hook tells of, with all that a yes allows', async (t) => {
  const w = typed(t);
  w.hook('UserPromptSubmit', { prompt: 'clean up' });
  w.draw(dialog('Do you want to proceed?'));
  await until(() => w.s.info.state === 'awaiting-permission');
  w.hook('PermissionRequest', RM);
  assert.equal(w.s.info.pendingPermission?.summary, 'rm -rf build');
});

test('a declined question ends as the prompt box comes back, whatever its dialog said: the next words are sent, and no second answer is typed', async (t) => {
  for (const asks of [PLAN, dialog('Is this how\r\n it should go?', 'Ready to code?')]) {
    const w = typed(t, true);
    w.hook('UserPromptSubmit', { prompt: 'plan it' });
    w.hook('PermissionRequest', PLANNED);
    w.draw(asks);
    await until(() => w.s.lastClass?.menu === true);
    await w.s.answerPermission(3);
    await until(() => w.s.info.state === 'idle');
    assert.deepEqual([w.s.info.state, w.s.info.pendingPermission], ['idle', null]);
    await assert.rejects(w.s.answerPermission(3), /asks for nothing/);
    assert.deepEqual(await w.s.submit('change step 2'), { accepted: true });
    assert.deepEqual([w.written[0], w.enters()], ['2', 1]);
  }
});

test('an open dialog that is not recognised any more, as after «Fit to window» on a phone, is still open: the question stays and nothing is typed', async (t) => {
  const w = typed(t);
  w.hook('UserPromptSubmit', { prompt: 'look it up' });
  w.hook('PermissionRequest', { tool_name: 'WebFetch', tool_input: { url: 'https://example.com' } });
  w.draw(dialog('Do you want to allow Claude to fetch this content?'));
  await until(() => w.s.lastClass?.permission != null);
  const asked = w.s.info.pendingPermission;
  w.s.resize(45, 30);
  w.draw(dialog('Words nobody taught Fleet'));
  await until(() => w.s.lastClass?.permission === null);
  await sleep(DIALOG_GONE_MS + 500);
  assert.deepEqual([w.s.info.state, w.s.info.pendingPermission], ['awaiting-permission', asked]);
  await assert.rejects(w.s.submit('no, not that site'), /^Error: It asks for a permission/);
  assert.deepEqual(w.written, []);
});

test('an Enter held for a plan is not pressed into it, however long it stands there and whatever ends beside it', async (t) => {
  const w = typed(t);
  w.hook('UserPromptSubmit', { prompt: 'plan it' });
  w.draw(BOX);
  const sent = w.s.submit('and the tests');
  setTimeout(() => { longAgo(() => w.hook('PermissionRequest', PLANNED)); w.draw(dialog('Is this how it should go?', 'Ready to code?')); }, 100);
  assert.deepEqual(await sent, { accepted: false, queued: true });
  w.hook('PostToolUse', { tool_name: 'Read' });
  w.hook('Stop', { last_assistant_message: 'The plan is ready.' });
  await sleep(DIALOG_GONE_MS + 500);
  assert.deepEqual([w.enters(), w.s.info.state, w.s.info.lastMessage], [0, 'awaiting-permission', 'The plan is ready.']);
  w.draw(BOX);
  await until(() => w.enters() > 0);
  assert.deepEqual([w.enters(), w.s.info.state], [1, 'idle']);
});

test('another command that ends beside the question, or the turn, takes nothing from it: what a yes allows and when it asked stay', async (t) => {
  const w = typed(t);
  w.hook('UserPromptSubmit', { prompt: 'clean up' });
  w.hook('PermissionRequest', RM);
  w.draw(`⏺ The report is written. Do you want to create the summary too?\r\n${dialog('Do you want to proceed?')}`);
  await until(() => w.s.lastClass?.menu === true);
  const asked = w.s.info.pendingPermission!;
  assert.equal(asked.summary, 'rm -rf build');
  for (const [hook, more] of [['PostToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' } }], ['Stop', {}], ['StopFailure', { error: 'server_error' }]] as const) {
    w.hook(hook, more);
    await sleep(200);
    assert.deepEqual([w.s.info.state, w.s.info.pendingPermission], ['awaiting-permission', asked], hook);
  }
});

test('a question holds nothing for good where the prompt box is not recognised: its turn\'s end is enough once no menu stands there', async (t) => {
  const w = typed(t);
  longAgo(() => w.hook('PermissionRequest', RM));
  w.draw('> a box Fleet does not know');
  w.hook('PostToolUse', { tool_name: 'Read' });
  await sleep(DIALOG_GONE_MS + 500);
  assert.equal(w.s.info.state, 'awaiting-permission', 'the end of another tool says nothing');
  w.hook('Stop', {});
  await until(() => w.s.info.state === 'idle');
  assert.deepEqual([w.s.info.state, w.s.info.pendingPermission], ['idle', null]);
  const sent = w.s.submit('go on');
  await until(() => w.enters() > 0);
  w.hook('UserPromptSubmit', { prompt: 'go on' });
  assert.deepEqual(await sent, { accepted: true }, 'and words are still sent');
});

test('an answered question ends where the prompt box is not recognised too, with no hook at all: words are sent, and no second answer is typed into it', async (t) => {
  const no = typed(t), yes = typed(t);
  for (const w of [no, yes]) {
    w.hook('UserPromptSubmit', { prompt: 'clean up' });
    w.hook('PermissionRequest', RM);
    w.draw(dialog('Do you want to proceed?'));
    await until(() => w.s.lastClass?.menu === true);
  }
  await Promise.all([no.s.answerPermission(3), yes.s.answerPermission(1)]);
  for (const w of [no, yes]) w.draw('> a box Fleet does not know');
  await sleep(1500);
  assert.equal(no.s.info.state, 'awaiting-permission', 'the next dialog may be on its way');
  await until(() => no.s.info.state !== 'awaiting-permission' && yes.s.info.state !== 'awaiting-permission', 4000);
  assert.deepEqual([no.s.info.state, yes.s.info.state], ['idle', 'busy'], 'a turn goes on after a yes');
  await assert.rejects(no.s.answerPermission(3), /asks for nothing/);
  const sent = no.s.submit('go on');
  await until(() => no.enters() > 0);
  no.hook('UserPromptSubmit', { prompt: 'go on' });
  assert.deepEqual([await sent, no.written[0]], [{ accepted: true }, '2']);
});

test('a prompt taller than a phone\'s screen, held for a question, is sent once that is answered', async (t) => {
  const w = typed(t);
  w.s.resize(45, 14);
  w.hook('UserPromptSubmit', { prompt: 'clean up' });
  w.draw(BOX);
  const sent = w.s.submit('word '.repeat(150));
  setTimeout(() => { w.hook('PermissionRequest', RM); w.draw(dialog('Do you want to proceed?').replace(rule, rule.slice(0, 45))); }, 100);
  assert.deepEqual(await sent, { accepted: false, queued: true });
  await w.s.answerPermission(3);
  w.draw([...Array(11).fill(`  ${'word '.repeat(8)}`), rule.slice(0, 45), '  ? for shortcuts'].join('\r\n'));
  await until(() => w.enters() > 0);
  assert.deepEqual([w.enters(), w.s.info.state], [1, 'idle']);
});

test('a turn whose end came beside the question is over with it, though the conversation says «esc to interrupt»', async (t) => {
  const w = typed(t), said = '❯ say esc to interrupt\r\n⏺ Echo: say esc to interrupt\r\n';
  w.hook('UserPromptSubmit', { prompt: 'say it' });
  w.hook('PermissionRequest', RM);
  w.draw(said + dialog('Do you want to proceed?'));
  await until(() => w.s.lastClass?.menu === true);
  w.hook('Stop', {});
  await w.s.answerPermission(3);
  w.draw(`${said}✻ Crunching… (esc to interrupt)\r\n${BOX}`);
  await until(() => w.s.info.state !== 'awaiting-permission');
  assert.equal(w.s.info.state, 'idle', 'the spinner of another moment changes nothing');
});

test('a dialog whose options have no numbers is none the less a dialog, under a prompt box that the conversation quotes: nothing is typed into it', async (t) => {
  const w = typed(t);
  w.hook('UserPromptSubmit', { prompt: 'act' });
  longAgo(() => w.hook('PermissionRequest', { tool_name: 'mcp__x__y', tool_input: { a: 1 } }));
  w.draw(`⏺ The prompt box looks like this:\r\n\r\n${BOX}\r\n\r\n${rule}\r\n Allow x to act?\r\n\r\n ❯ Yes\r\n   No`);
  await sleep(DIALOG_GONE_MS + 500);
  assert.equal(w.s.info.state, 'awaiting-permission');
  await assert.rejects(w.s.submit('no, do not'), /^Error: It asks for a permission/);
  assert.deepEqual(w.written, []);
});

test('an answer is the key of the option that says it: a no is found where it stands, and a question that asks to choose takes no yes', async (t) => {
  const open = async (screen: string) => {
    const w = typed(t);
    w.hook('PermissionRequest', RM);
    w.draw(screen);
    await until(() => w.s.lastClass?.menu === true);
    return w;
  };
  const four = await open(dialog('Do you want to proceed?').replace('2. No', '2. Yes, in this folder\r\n   3. Yes, always\r\n   4. No'));
  await four.s.answerPermission(3);
  const choose = await open(dialog('Which way?').replace('1. Yes', '1. Drop the table').replace('2. No', '2. Keep it\r\n   3. Move it'));
  for (const yes of [1, 2]) await assert.rejects(choose.s.answerPermission(yes), /^Error: It asks to choose/);
  await choose.s.answerPermission(3);
  const two = await open(dialog('Do you want to proceed?'));
  await assert.rejects(two.s.answerPermission(2), /^Error: It asks to choose/, 'its second option is the no');
  await two.s.answerPermission(1);
  assert.deepEqual([four.written, choose.written, two.written], [['4'], [KEYS.esc], ['1']]);
});

test('an answer that comes before its dialog is drawn waits for it, and is not typed into the prompt', async (t) => {
  const w = typed(t), never = typed(t);
  for (const x of [w, never]) { x.draw(BOX); x.hook('PermissionRequest', RM); }
  const answered = w.s.answerPermission(1), refused = assert.rejects(never.s.answerPermission(1), /asks for nothing/);
  await sleep(300);
  assert.deepEqual(w.written, []);
  w.draw(dialog('Do you want to proceed?'));
  await Promise.all([answered, refused]);
  assert.deepEqual([w.written, never.written], [['1'], []]);
});

test('the second Enter, for one that was swallowed, goes to a prompt box only: what a slash command opened would take it as a choice', async (t) => {
  const swallowed = typed(t), menu = typed(t), list = typed(t);
  for (const w of [swallowed, menu, list]) w.draw(BOX);
  const sent = [swallowed.s.submit('hello'), menu.s.submit('/model'), list.s.submit('/resume')];
  await until(() => list.enters() > 0);
  menu.draw(' Select model\r\n\r\n ❯ 1. Default\r\n   2. Opus');
  list.draw(`⏺ A prompt box:\r\n${BOX}\r\n${rule}\r\n Resume session\r\n\r\n ❯ Yesterday's work\r\n   The day before`);
  await until(() => swallowed.enters() > 1, 6000);
  swallowed.hook('UserPromptSubmit', { prompt: 'hello' });
  assert.deepEqual(await Promise.all(sent), [{ accepted: true }, { accepted: false }, { accepted: false }]);
  assert.deepEqual([swallowed, menu, list].map((w) => w.enters()), [2, 1, 1]);
  const before = menu.written.length;
  await assert.rejects(menu.s.submit('and then?'), /^Error: It asks to choose from a menu/);
  assert.equal(menu.written.length, before);
});

test('a held Enter waits for as long as the question stands, and is given up only where no prompt box comes after it', async (t) => {
  const real = globalThis.setTimeout;
  globalThis.setTimeout = ((f: () => void, ms: number) => real(f, ms > 400_000 ? 100 : ms)) as typeof setTimeout; // ten minutes
  t.after(() => { globalThis.setTimeout = real; });
  for (const back of [true, false]) {
    const w = typed(t), given = () => w.events.filter((e) => e.kind === 'session.submit.undelivered').map((e) => e.data);
    w.hook('UserPromptSubmit', { prompt: 'write it' });
    const sent = w.s.submit('then the tests');
    setTimeout(() => { w.hook('PermissionRequest', ASKS); w.draw(dialog('Do you want to create x.txt?')); }, 100);
    assert.deepEqual(await sent, { accepted: false, queued: true });
    await sleep(600);
    assert.deepEqual([w.enters(), given()], [0, []], 'the question still stands');
    if (back) { await w.s.answerPermission(1); await until(() => w.enters() > 0); } else { w.hook('PostToolUse', ASKS); w.draw('> a box Fleet does not know'); await until(() => given().length > 0); }
    assert.deepEqual([w.enters(), given()], back ? [1, []] : [0, [{ reason: 'its prompt box was not seen again for 10 minutes' }]]);
  }
});

test('a held Enter, and the owner\'s keys held behind it, go to no other process: a handoff or a stop says that they never arrived', async (t) => {
  for (const replacing of [true, false]) {
    const w = typed(t);
    w.hook('UserPromptSubmit', { prompt: 'write it' });
    const sent = w.s.submit('then the tests');
    setTimeout(() => w.hook('PermissionRequest', ASKS), 100);
    assert.deepEqual(await sent, { accepted: false, queued: true });
    w.s.write('x', { human: true });
    await w.s.stop({ replacing });
    if (replacing) { w.s.start(true); w.hook('SessionStart'); w.draw(BOX); }
    await until(() => w.events.some((e) => e.kind === 'session.submit.undelivered'));
    assert.deepEqual([w.enters(), w.events.filter((e) => e.kind === 'session.submit.undelivered').map((e) => e.data)], [0, [{ reason: 'its claude stopped before the question was answered' }]]);
    assert.deepEqual([w.written.includes('x'), dropped(w)], [false, [{ inputs: 1, reason: 'its claude ended' }]]);
  }
});

test('after a handoff nothing that the old process drew or asked is the new one\'s: the prompt that carries the work on is typed', async (t) => {
  for (const left of [`${rule}\r\n What do you want to do?\r\n\r\n ❯ 1. Stop and wait for limit to reset\r\n   2. Add funds`, dialog('Do you want to proceed?')]) {
    const w = typed(t);
    w.hook('PermissionRequest', RM);
    w.draw(left);
    await until(() => w.s.lastClass?.menu === true);
    await w.s.stop({ replacing: true });
    w.s.start(true);
    w.hook('SessionStart');
    assert.deepEqual([w.s.info.state, w.s.info.pendingPermission, await w.s.screen()], ['idle', null, '']);
    const sent = w.s.submit('Continue');
    await until(() => w.enters() > 0);
    w.hook('UserPromptSubmit', { prompt: 'Continue' });
    assert.deepEqual([await sent, w.enters()], [{ accepted: true }, 1]);
  }
});

test('a prompt typed while it works is queued, not refused; one to a session that had run out waits for its word like any other', async (t) => {
  const busy = typed(t), limited = typed(t);
  busy.hook('UserPromptSubmit', { prompt: 'long work' });
  limited.s.markLimited('Usage limit reached');
  const back = limited.s.submit('go on');
  setTimeout(() => limited.hook('UserPromptSubmit', { prompt: 'go on' }), 600);
  assert.deepEqual(await Promise.all([busy.s.submit('and then this'), back]), [{ accepted: false, queued: true }, { accepted: true }]);
});

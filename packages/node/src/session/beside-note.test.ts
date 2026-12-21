// No prompt sent through Fleet goes in as one with a note of Fleet's (session.submit beside session.note), nor with another prompt of Fleet's:
// it waits for its turn, or is refused, and the owner's keys are never held for any. Against Claude Code as far as its prompt box goes (box.testkit.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bracketedPaste, KEYS, NOTE_FROM_FLEET } from '@fleet/protocol';
import { NOTE_OUT, TURN_MS, type NoteGuard } from './note.ts';
import { claude, NOTE } from './box.testkit.ts';
import { RM, until } from './typed.testkit.ts';

// ---------------------------------------------------------------- a prompt sent through Fleet never goes in with a note
test('a prompt sent between a note\'s paste and its Enter waits for the note to be taken, and goes in alone after it: never one prompt with it', async (t) => {
  // The owner's message from her page, while the hub no longer waits for the note: the hub before it was replaced did, or its wait ran out.
  const c = claude(t);
  await c.idle();
  let plain: Promise<unknown> = Promise.resolve();
  c.whenPasted(() => { plain = c.s.submit('Book the window seats'); });
  assert.deepEqual(await c.note(), { accepted: true });
  assert.deepEqual(await plain, { accepted: true });
  assert.deepEqual(c.prompts, [NOTE, 'Book the window seats']);
});

test('two prompts sent at once while a note goes in wait for it, and go in after it one at a time, in the order they came: never one prompt', async (t) => {
  // Two quick sends of the owner's, from her page and the phone: all that waited for the note is free in the same step.
  const c = claude(t);
  await c.idle();
  let both: Promise<unknown[]> = Promise.resolve([]);
  c.whenPasted(() => { both = Promise.all([c.s.submit('Book the window seats'), c.s.submit('and a taxi')]); });
  assert.deepEqual(await c.note(), { accepted: true });
  assert.deepEqual(await both, [{ accepted: true }, { accepted: true }]);
  assert.deepEqual(c.prompts, [NOTE, 'Book the window seats', 'and a taxi']);
});

test('prompts of Fleet\'s go in one at a time: two sent at once go in each alone, the second pasted once the first is in', async (t) => {
  const c = claude(t);
  await c.idle();
  assert.deepEqual(await Promise.all([c.s.submit('Book the window seats'), c.s.submit('and a taxi')]), [{ accepted: true }, { accepted: true }]);
  assert.deepEqual(c.prompts, ['Book the window seats', 'and a taxi']);
});

test('a prompt whose Enter waits for a question is being typed until it goes in: one sent as the question is answered goes in after it, alone', async (t) => {
  const c = claude(t);
  await c.idle();
  c.whenPasted(() => c.asks(RM));
  assert.deepEqual(await c.s.submit('Book the window seats'), { accepted: false, queued: true });
  let plain: Promise<unknown> | null = null;
  c.whenAnswered(() => { c.shows('❯ ^'); void c.s.screen().then(() => { plain = c.s.submit('and a taxi'); }); });
  c.s.write('1', { human: true });
  await until(() => plain !== null);
  assert.deepEqual(await plain, { accepted: true });
  await until(() => c.prompts.length === 2);
  assert.deepEqual(c.prompts, ['Book the window seats', 'and a taxi']);
});

test('a prompt sent while a note waits in Claude Code\'s queue (her turn began as it went in) is refused when its wait runs out, nothing typed; once the note is in, it goes in alone', async (t) => {
  const c = claude(t, { queue: true });
  await c.idle();
  c.whenPasted(() => c.turn('<task-notification>a1 done</task-notification>'));
  const note = c.note();
  await until(() => c.queued().length === 1);
  const from = Date.now();
  await assert.rejects(c.s.submit('Book the window seats'), (e: Error) => e.message === NOTE_OUT);
  assert.ok(Date.now() - from >= 10_000, 'it waited the 10 s docs/spec.md gives it for the note');
  await note;
  assert.deepEqual([c.queued(), c.written.filter((w) => w.includes('window seats'))], [[NOTE], []], 'the note waits in the queue, alone');
  c.endTurn();
  await c.idle();
  assert.deepEqual(await c.s.submit('Book the window seats'), { accepted: true });
  assert.deepEqual(c.prompts, ['<task-notification>a1 done</task-notification>', NOTE, 'Book the window seats']);
});

test('a question that opens while a prompt waits for a note refuses it at once, with the question\'s words, nothing typed', async (t) => {
  const c = claude(t, { queue: true });
  await c.idle();
  c.whenPasted(() => c.turn('<task-notification>a1 done</task-notification>'));
  const note = c.note();
  await until(() => c.queued().length === 1);
  const from = performance.now();
  const plain = c.s.submit('Book the window seats');
  c.asks(RM);
  await assert.rejects(plain, /^Error: It asks for a permission: answer that first$/);
  assert.ok(performance.now() - from < TURN_MS, 'at once, not when its wait for the note ran out');
  assert.deepEqual(c.written.filter((w) => w.includes('window seats')), []);
  await note;
});

test('a note in Claude Code\'s queue when its claude ends went with it: started again and at work at once, a prompt goes into its queue at once', async (t) => {
  const c = claude(t, { queue: true });
  await c.idle();
  c.whenPasted(() => c.turn('<task-notification>a1 done</task-notification>'));
  const note = c.note();
  await until(() => c.queued().length === 1);
  c.exits();
  await note;
  c.s.start(true);
  c.turn('<task-notification>a2 done</task-notification>'); // an agent of its resumed conversation reports as it starts
  assert.deepEqual(await c.s.submit('Book the window seats'), { accepted: false, queued: true });
  c.endTurn();
  await until(() => c.prompts.length === 3);
  assert.deepEqual(c.prompts, ['<task-notification>a1 done</task-notification>', '<task-notification>a2 done</task-notification>', 'Book the window seats']);
});

test('a note not seen taken (its prompt\'s hook lost) is out no longer once her box is drawn empty while she is idle: a prompt in a later turn goes into her queue at once', async (t) => {
  const c = claude(t, { queue: true });
  await c.idle();
  c.whenPasted(() => c.turn('<task-notification>a1 done</task-notification>'));
  await c.note();
  await until(() => c.queued().length === 1);
  assert.deepEqual(c.queued(), [NOTE], 'in her queue, as her turn began as it went in');
  const hook = c.s.handleHook.bind(c.s), stops = () => c.events.filter((e) => e.kind === 'hook.Stop').length, before = stops();
  c.s.handleHook = (p) => { if (p.prompt !== NOTE) hook(p); };
  c.endTurn();
  await until(() => stops() === before + 2); // her turn, then the note's, which nothing said began
  c.s.handleHook = hook;
  assert.deepEqual(c.prompts, ['<task-notification>a1 done</task-notification>', NOTE]);
  // Her screen is read, idle, her box drawn empty, and no prompt asks now.
  await (c.s as unknown as { classify(): Promise<void> }).classify();
  c.turn('<task-notification>a2 done</task-notification>');
  const from = Date.now();
  assert.deepEqual(await c.s.submit('Book the window seats'), { accepted: false, queued: true });
  assert.ok(Date.now() - from < TURN_MS, 'at once: no note stands anywhere');
  c.endTurn();
  await until(() => c.prompts.length === 4);
  assert.deepEqual(c.prompts.slice(2), ['<task-notification>a2 done</task-notification>', 'Book the window seats']);
});

test('a prompt sent through Fleet is on its way from its start: a note whose last look comes after it was sent is refused, and the prompt goes in', async (t) => {
  // The owner's message reaches the node as a note is about to be pasted: the message's own look at the screen is not done yet.
  const c = claude(t);
  await c.idle();
  const g = (c.s as unknown as { notes: NoteGuard }).notes, read = g.refusal.bind(g), looked = g.firstLook.bind(g);
  let plain: Promise<unknown> | null = null, last = false;
  g.firstLook = async () => { await looked(); last = true; };
  g.refusal = () => { if (last && !plain) plain = c.s.submit('Book the window seats'); return read(); };
  await assert.rejects(c.note(), /^Error: another prompt of Fleet's goes first$/);
  assert.deepEqual(await plain, { accepted: true });
  assert.deepEqual(c.prompts, ['Book the window seats']);
});

test('a note whose Enter waits for a question is on its way until it goes in: a prompt sent as the question is answered, the box drawn before its words, goes in after it, alone', async (t) => {
  const c = claude(t);
  await c.idle();
  c.whenPasted(() => c.asks(RM));
  assert.deepEqual(await c.note(), { accepted: false, queued: true });
  let plain: Promise<unknown> | null = null;
  // The box comes back drawn empty and its words a moment later (no synchronized output on Windows), and a prompt comes in that moment;
  // the question's dialog is still the screen as last read.
  c.whenAnswered(() => { c.shows('❯ ^'); void c.s.screen().then(() => { plain = c.s.submit('Book the window seats'); }); });
  c.s.write('1', { human: true });
  await until(() => plain !== null);
  assert.deepEqual(await plain, { accepted: true });
  await until(() => c.prompts.length === 2);
  assert.deepEqual(c.prompts, [NOTE, 'Book the window seats']);
});

// ---------------------------------------------------------------- the owner's keys are never held
test('the owner\'s keys are never held: one typed as a note is pasted goes in at once and joins it, as Fleet\'s; one typed at a dialog drawn over a note goes into that dialog at once', async (t) => {
  // Held, a key typed for the box can be written later into a dialog drawn since, where an Enter approves a call the owner never saw.
  const c = claude(t);
  await c.idle();
  let atOnce: string[] = [];
  c.whenPasted(() => { c.s.write('x', { human: true }); atOnce = [...c.written]; });
  assert.deepEqual(await c.note(), { accepted: true });
  assert.deepEqual([atOnce, c.written], [[bracketedPaste(NOTE), 'x'], [bracketedPaste(NOTE), 'x', KEYS.enter]]);
  assert.deepEqual(c.prompts, [`${NOTE}x`]);
  assert.ok(c.prompts[0].startsWith(NOTE_FROM_FLEET), 'what joined it is read as Fleet\'s note: untrusted, never the owner\'s words');
  // The dialog is drawn and the owner answers it before any look of Fleet's has read it: the key goes to the dialog standing there.
  const d = claude(t);
  await d.idle();
  d.whenPasted(() => { d.asks(RM); d.s.write('1', { human: true }); atOnce = [...d.written]; });
  assert.deepEqual(await d.note(), { accepted: true });
  assert.deepEqual([atOnce, d.written], [[bracketedPaste(NOTE), '1'], [bracketedPaste(NOTE), '1', KEYS.enter]]);
  assert.deepEqual([d.prompts, d.events.filter((e) => e.kind === 'hook.PostToolUse').length], [[NOTE], 1], 'the 1 answered the dialog, never the box');
});

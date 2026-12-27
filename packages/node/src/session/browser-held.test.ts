// A browser tool's question while the owner holds that browser (ADR-040), on a PTY that is none: the hold is asked before
// Claude Code draws a tool's question, so one that stood there as they took over has passed it. No yes is typed to it
// until they hand the browser back, whoever answers; a no goes in, and so does a yes to any other tool.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHOOSE_THERE, KEYS } from '@fleet/protocol';
import { BROWSER_HELD } from './typing.ts';
import { answer, asks, bash, menu, runs, typed, until, uses, whole } from './typed.testkit.ts';

const CLICK = { tool_name: 'mcp__playwright__browser_click', tool_input: { element: 'Sign in', ref: 'e7' } };
const refused = (p: Promise<unknown>, why: string) => assert.rejects(p, (e: Error) => { assert.equal(e.message, why); return true; });

/** A session at the question of a browser tool, drawn. `held`: whether the owner holds its browser, as the daemon says it. */
async function atClick(t: { after(f: () => void): void }, held: { now: boolean }) {
  const w = typed(t, false, {}, undefined, { browserHeld: () => held.now });
  w.hook('UserPromptSubmit', { prompt: 'log in' });
  w.hook('PermissionRequest', CLICK);
  w.draw(uses('playwright - browser_click(element: "Sign in")'));
  await until(() => w.s.info.pendingPermission?.tool === CLICK.tool_name);
  await menu(w);
  assert.equal(w.s.info.pendingPermission!.tool, 'mcp__playwright__browser_click');
  return w;
}

test('ADR-040: a yes to a browser tool\'s question is not typed while the owner holds that browser, by the card or by keys of the supervisor\'s; once they hand it back it is', async (t) => {
  const held = { now: false };
  const w = await atClick(t, held);
  // The owner takes the browser over while the question stands.
  held.now = true;
  const q = w.s.info.pendingPermission!;
  await refused(answer(w, 1), BROWSER_HELD);
  await refused(answer(w, 2), BROWSER_HELD);
  await refused(w.s.answerPermission(1), BROWSER_HELD);
  for (const keys of ['1', KEYS.enter, KEYS.down + KEYS.enter, '2']) await refused(w.s.hers.type(keys, q), BROWSER_HELD);
  assert.deepEqual(w.written, [], 'no key reached the dialog');
  assert.equal(w.s.info.state, 'awaiting-permission', 'and the question stands');
  // Handed back: the yes goes in.
  held.now = false;
  await answer(w, 1);
  assert.deepEqual(w.written, ['1']);
});

test('ADR-040: a no to a browser tool\'s question goes in while the owner holds that browser: the card\'s, and the supervisor\'s Esc', async (t) => {
  const card = await atClick(t, { now: true });
  await answer(card, 3);
  assert.equal(card.written.length, 1, 'the no was typed');
  const hers = await atClick(t, { now: true });
  await hers.s.hers.type(KEYS.esc);
  assert.deepEqual(hers.written, [KEYS.esc]);
});

test('ADR-040: a question whose hook did not come names no tool, so it may be a browser tool\'s: no yes is typed to it either while the owner holds the browser', async (t) => {
  const held = { now: true };
  const w = typed(t, false, {}, undefined, { browserHeld: () => held.now });
  w.hook('UserPromptSubmit', { prompt: 'log in' });
  w.draw(uses('playwright - browser_click(element: "Sign in")'));
  await until(() => w.s.info.pendingPermission?.tool === 'tool');
  await menu(w);
  await refused(answer(w, 1), BROWSER_HELD);
  assert.deepEqual(w.written, [], 'no key reached the dialog');
  await answer(w, 3);
  assert.equal(w.written.length, 1, 'a no goes in');
});

test('ADR-040: a hold stops a yes to no other tool: a command\'s question is answered while the owner holds the browser', async (t) => {
  const w = typed(t, false, {}, undefined, { browserHeld: () => true });
  w.hook('UserPromptSubmit', { prompt: 'list' });
  w.hook('PermissionRequest', bash('ls'));
  w.draw(runs('ls'));
  await asks(w, 'ls');
  await menu(w);
  await answer(w, 1);
  assert.deepEqual(w.written, ['1']);
});

test('ADR-040: a question of Claude\'s own says that it is chosen in its terminal, whether the owner holds the browser or not, and is dismissed meanwhile', async (t) => {
  const w = typed(t, false, {}, undefined, { browserHeld: () => true });
  w.hook('PermissionRequest', { tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'Which login?', header: 'Login', options: [{ label: 'OAuth' }, { label: 'No auth' }] }] } });
  w.draw(whole('☐ Login', '', '', 'Which login?', ['OAuth', 'No auth', 'Type something else']));
  await until(() => w.s.info.pendingPermission?.tool === 'AskUserQuestion');
  await menu(w);
  for (const yes of [1, 2]) await refused(answer(w, yes), CHOOSE_THERE);
  assert.deepEqual(w.written, []);
  await answer(w, 3);
  assert.deepEqual(w.written, [KEYS.esc]);
});

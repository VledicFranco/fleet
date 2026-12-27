// A question of Claude Code's own that stands over the prompt box (packages/claude classify.ts, `over`), drawn as 2.1.358 drew one once a turn had ended, its words made up: while it stands nobody's
// words and no answer go in, what waits goes in once it is gone, and the owner is told of it as of any question that only stands in the terminal. On a PTY that is none.
import assert from 'node:assert/strict';
import { bracketedPaste, KEYS, MENU_OPEN } from '@fleet/protocol';
import { sleep } from '../util.ts';
import { test } from './clock.testkit.ts';
import { answer, ASKS, asks, bash, BOX, dialog, menu, OVER, read, runs, typed, type Typed } from './typed.testkit.ts';

const MINUTE = 60_000, TASK = 'build the login page', IN = [bracketedPaste(TASK), KEYS.enter];
const draws = async (w: Typed, screen: string) => { w.draw(screen); await read(w); };
const told = (w: Typed) => [w.s.info.state, w.s.info.gate ?? null];
const settle = <T>(p: Promise<T>) => p.then((v) => v, (e: Error) => e.message);

test('it is told once it stood a few seconds, as a question in its terminal, and is over as it is gone', async (t) => {
  const w = typed(t);
  await draws(w, BOX);
  await draws(w, OVER);
  assert.deepEqual([w.s.lastClass?.over, w.s.lastClass?.box], [true, false]);
  await sleep(4000);
  assert.deepEqual(told(w), ['idle', null], 'one that is answered at once is told to nobody');
  await sleep(2000);
  assert.deepEqual(told(w), ['gate', 'other']);
  await sleep(10 * MINUTE);
  assert.deepEqual([told(w), w.written], [['gate', 'other'], []], 'Fleet picks none by itself, however long it stands');
  await draws(w, BOX);
  assert.deepEqual(told(w), ['idle', null]);
});

test('nobody\'s words are typed while it stands, told of already or not: the owner\'s, the supervisor\'s, a note of Fleet\'s, nor keys of hers but Esc', async (t) => {
  const w = typed(t);
  await draws(w, BOX);
  await draws(w, OVER);
  for (const seconds of [0, 10]) {
    await sleep(seconds * 1000);
    assert.equal(await settle(w.s.submit('go on')), MENU_OPEN);
    assert.match(String(await settle(w.s.submit('go on', { hers: true, wait: false }))), /^It shows a menu or a question of its own/);
    assert.match(String(await settle(w.s.submit('a note', { emptyBox: true, wait: false }))), /^it is not idle (\(gate\))$|its prompt box is not drawn/);
    for (const key of ['1', KEYS.enter, 'x']) assert.match(String(await settle(w.s.hers.type(key))), /^It shows a menu or a question of its own/, JSON.stringify(key));
  }
  assert.deepEqual(w.written, []);
  await draws(w, BOX);
  const sent = w.s.submit('go on');
  await sleep(1000);
  assert.equal(w.written[0], bracketedPaste('go on'));
  w.hook('UserPromptSubmit', { prompt: 'go on' });
  await sent;
});

test('what waits goes in once it is gone: a first prompt, hers and the owner\'s, and an Enter whose words were pasted as it came', async (t) => {
  for (const hers of [true, false]) {
    const w = typed(t, true), sent = w.s.promptWhenReady(TASK, hers);
    await draws(w, OVER);
    await sleep(6 * MINUTE);
    assert.deepEqual([told(w), w.written], [['gate', 'other'], []]);
    await draws(w, BOX);
    await sent;
    assert.deepEqual(w.written, IN);
  }
  const v = typed(t);
  await draws(v, BOX);
  const sent = v.s.submit(TASK);
  while (!v.written.length) await sleep(10);
  v.draw(OVER);
  assert.deepEqual(await sent, { accepted: false, queued: true });
  await sleep(MINUTE);
  assert.equal(v.enters(), 0, 'an Enter would take the marked one');
  await draws(v, BOX);
  await sleep(1000);
  assert.equal(v.enters(), 1);
});

test('no answer to a permission goes to it: one whose dialog it proves gone is over, and one whose dialog did not come yet types nothing', async (t) => {
  const w = typed(t);
  await draws(w, BOX);
  w.hook('PermissionRequest', bash('ls'));
  w.draw(runs('ls'));
  await asks(w, 'ls');
  await menu(w);
  await draws(w, OVER);
  for (const choice of [1, 2, 3]) assert.equal(typeof await settle(answer(w, choice)), 'string', `${choice}`);
  await sleep(2000);
  assert.equal(w.s.info.pendingPermission ?? null, null, 'as at the prompt box, it is over');
  w.hook('PermissionRequest', ASKS);
  const { questions } = w.s as unknown as { questions: { refusesAnswer(asked: undefined, now: number, no: boolean): string | null } };
  for (const no of [true, false]) assert.notEqual(questions.refusesAnswer(undefined, Date.now(), no), null, 'at once, while its own dialog can still come');
  for (const choice of [1, 2, 3]) assert.equal(typeof await settle(answer(w, choice)), 'string', `${choice}`);
  assert.deepEqual(w.written, []);
  w.draw(dialog('Do you want to create x.txt?'));
  await menu(w);
  await answer(w, 1);
  assert.deepEqual(w.written, ['1'], 'its own dialog takes it');
});

test('at a start it is told over the start, which ends with the box', async (t) => {
  const w = typed(t);
  w.s.set({ state: 'spawning' });
  await draws(w, OVER);
  await sleep(6000);
  assert.deepEqual([told(w), w.s.base.state], [['gate', 'other'], 'spawning']);
  await draws(w, BOX);
  assert.deepEqual(told(w), ['idle', null]);
});

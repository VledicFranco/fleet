// What a stop of the node would cut of a session's work now (cut.ts): the rule, and a session on a stub PTY whose screens and hooks are drawn
// as Claude Code does it. Of an Esc it tells no hook, so there the screen says whether the turn is over.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KEYS } from '@fleet/protocol';
import { cutOf } from './cut.ts';
import { STANDS_MS } from './stands.ts';
import { ASKS, BOX, bash, dialog, runs, typed, until, type Typed } from './typed.testkit.ts';

const WORKS = `✻ Crunching… (3s · esc to interrupt)\r\n\r\n${BOX}`;
const STOPPED = `⏺ Bash(sleep 60)\r\n  ⎿  Interrupted · What should Claude do instead?\r\n\r\n${BOX}`;
const seen = (w: Typed, what: 'busy' | 'box') => until(() => (what === 'busy' ? w.s.lastClass?.busy === true : w.s.lastClass?.box === true && !w.s.lastClass.busy));

test('a turn at work and a question that waits are cut by a stop; a session between turns, starting, at a gate, out of usage or ended has nothing to cut', () => {
  const now = { killed: false, workedAt: 5000, stopKeyAt: 0, spinner: true };
  assert.deepEqual((['busy', 'awaiting-permission', 'idle', 'spawning', 'gate', 'limited', 'exited'] as const).map((state) => cutOf(state, now)), ['turn', 'question', null, null, null, null, null]);
  assert.deepEqual((['busy', 'awaiting-permission'] as const).map((state) => cutOf(state, { ...now, killed: true })), [null, null], 'one that is being stopped for good is not cut: it was to end');
});

test('a turn somebody stopped with a key is over where its screen no longer says that it works, though no hook tells of it', () => {
  const stopped = { killed: false, workedAt: 5000, stopKeyAt: 6000, spinner: false };
  assert.equal(cutOf('busy', stopped), null);
  assert.equal(cutOf('busy', { ...stopped, spinner: true }), 'turn', 'the key closed something else: it still works');
  assert.equal(cutOf('busy', { ...stopped, workedAt: 6500 }), null, 'a hook of the very tool it stopped comes a moment later');
  assert.equal(cutOf('busy', { ...stopped, workedAt: 8000 }), 'turn', 'it went on');
  assert.equal(cutOf('busy', { ...stopped, stopKeyAt: 0 }), 'turn', 'nobody stopped it: a short screen shows no spinner under a long list');
});

test('a session interrupted from the page or by a key in its terminal says it has nothing to cut, a working one its turn, and one that asks its question', async (t) => {
  for (const [how, stop] of [['the page', (w: Typed) => w.s.interrupt()], ['Esc', (w: Typed) => w.s.write(KEYS.esc, { human: true })], ['Ctrl-C', (w: Typed) => w.s.write('\x03', { human: true })]] as const) {
    const w = typed(t);
    assert.equal(w.s.cut, null, 'between turns');
    w.hook('UserPromptSubmit', { prompt: 'build it' });
    w.hook('PreToolUse', bash('sleep 60'));
    w.draw(WORKS);
    await seen(w, 'busy');
    assert.equal(w.s.cut, 'turn');
    stop(w);
    w.draw(STOPPED);
    await seen(w, 'box');
    assert.deepEqual([w.s.info.state, w.s.cut], ['busy', null], how);
    w.hook('UserPromptSubmit', { prompt: 'then this' });
    await new Promise((r) => setTimeout(r, 1100)); // later than a hook that was on its way as the key was pressed
    w.hook('PreToolUse', bash('ls'));
    assert.equal(w.s.cut, 'turn', 'another turn, at work');
  }
  const w = typed(t);
  w.hook('UserPromptSubmit', { prompt: 'write it' });
  w.hook('PermissionRequest', ASKS);
  assert.equal(w.s.cut, 'question');
});

test('a turn at work under a question that only its terminal shows is cut as any other, also once its claude is being ended; a session between turns under one has nothing to cut', async (t) => {
  for (const [works, cut] of [[true, 'turn'], [false, null]] as const) {
    const w = typed(t), real = Date.now;
    if (works) w.hook('UserPromptSubmit', { prompt: 'build it' });
    w.draw(dialog('Which model?', 'Select a model'));
    await until(() => w.s.lastClass?.menu === true);
    Date.now = () => real() + STANDS_MS; // nobody answers it
    try { w.draw(dialog('Which model?', 'Select a model')); await until(() => w.s.info.state === 'gate'); } finally { Date.now = real; }
    assert.deepEqual([w.s.info.state, w.s.info.gate, w.s.base.state, w.s.cut], ['gate', 'other', works ? 'busy' : 'idle', cut]);
    void w.s.stop({ replacing: true });
    assert.equal(w.s.cut, cut);
  }
});

test('what is cut is what was at work as the stop began: what a claude being ended draws or drops changes nothing, a turn that ends after all does', async (t) => {
  const w = typed(t);
  w.hook('UserPromptSubmit', { prompt: 'clean up' });
  w.draw(runs('rm -rf build'));
  w.hook('PermissionRequest', bash('rm -rf build'));
  await until(() => w.s.lastClass?.menu === true);
  void w.s.stop({ replacing: true });
  w.draw(BOX); // it closes its dialog as it goes
  await until(() => w.s.info.state !== 'awaiting-permission');
  assert.deepEqual([w.s.info.state, w.s.cut], ['idle', 'question']);

  const v = typed(t);
  v.hook('UserPromptSubmit', { prompt: 'say hi' });
  void v.s.stop({ replacing: true });
  assert.equal(v.s.cut, 'turn');
  v.hook('Stop', { last_assistant_message: 'hi' });
  assert.equal(v.s.cut, null, 'it had just finished');

  const x = typed(t);
  x.hook('UserPromptSubmit', { prompt: 'say hi' });
  void x.s.stop({ replacing: true });
  void x.s.stop();
  assert.equal(x.s.cut, null, 'stopped for good meanwhile');
});

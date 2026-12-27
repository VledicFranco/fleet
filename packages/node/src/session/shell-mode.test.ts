// Words of the supervisor's that Claude Code's prompt box shows in shell mode after all (A-23, ADR-029, e), on a PTY that is none: the test draws the
// screens. What of a text can end there is judged before it is typed (@fleet/protocol's hers.ts); these are the ways nobody foresaw. As 2.1.353
// draws it (docs/spikes/tui-web, 2026-12-20): «!» stands where the box's mark was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bracketedPaste, KEYS, SHELL_MODE } from '@fleet/protocol';
import { IN_ITS_BOX } from './note.ts';
import { BOX, holds, typed, until, type Typed } from './typed.testkit.ts';

/** Words that Fleet takes for a prompt, and what the box shows of them in these tests. */
const WORDS = 'touch pwned', SHELL = BOX.replace('❯ ', '!\u00a0touch pwned');
const refused = (p: Promise<unknown>, why: RegExp | string) => assert.rejects(p, (e: Error) => { if (typeof why === 'string') assert.equal(e.message, why); else assert.match(e.message, why); return true; });
const box = async (w: Typed) => { w.draw(BOX); await until(() => w.s.lastClass?.box === true); };
/** Her prompt; `ms` after its paste (or its Enter: `key`) is typed, counted from that very step, the box shows it as a shell command. */
const hers = (w: Typed, ms: number, key = bracketedPaste(WORDS)) => {
  const p = w.s.pty!, write = p.write.bind(p);
  p.write = (d: string) => { write(d); if (d === key) { p.write = write; setTimeout(() => w.draw(SHELL), ms); } };
  return w.s.submit(WORDS, { hers: true, wait: false });
};

test('A-23 AC-1: words of hers that the box shows in shell mode get no Enter, however late in the 2 s they have to show; the owner\'s prompt is not typed behind them, and their Enter goes once the prompt box is back with them', async (t) => {
  for (const ms of [30, 600, 1500]) {
    const w = typed(t);
    await box(w);
    assert.deepEqual(await hers(w, ms), { accepted: false, queued: true });
    assert.equal(w.enters(), 0, `shown ${ms} ms after their paste`);
    await refused(w.s.submit('please go on', { wait: false }), IN_ITS_BOX);
    await refused(w.s.submit('go on', { hers: true, wait: false }), SHELL_MODE);
    assert.deepEqual(w.written, [bracketedPaste(WORDS)]);
    if (ms === 600) { // somebody cleared all of it there
      await box(w);
      await until(() => w.events.some((e) => e.kind === 'session.submit.undelivered'));
      assert.deepEqual(w.written, [bracketedPaste(WORDS)]);
      continue;
    }
    w.draw(holds(WORDS));
    await until(() => w.enters() > 0);
    assert.deepEqual(w.written, [bracketedPaste(WORDS), KEYS.enter]);
  }
});

test('F12: once somebody typed into that box, in shell mode too, her Enter is not pressed as it is a prompt box again: what stands there may be theirs by then, and the timeline says so', async (t) => {
  const w = typed(t);
  await box(w);
  assert.deepEqual(await hers(w, 30), { accepted: false, queued: true });
  await until(() => w.s.lastClass?.shell === true);
  w.s.write(` and the notes${KEYS.left}${KEYS.backspace}`, { human: true });
  w.draw(BOX.replace('❯ ', '❯ touch pwned and the notes'));
  await until(() => w.events.some((e) => e.kind === 'session.submit.undelivered'));
  assert.equal(w.enters(), 0);
  assert.match(String(w.events.find((e) => e.kind === 'session.submit.undelivered')?.data.reason), /^somebody typed into its prompt box before/);
});

test('A-23 AC-1: nor is anybody\'s prompt typed into a box in shell mode where they show later than that, as behind an image that is slow to read: it would run with them', async (t) => {
  const w = typed(t);
  await box(w);
  assert.deepEqual(await hers(w, 600, KEYS.enter), { accepted: false }); // the 2 s are over, and Claude Code took no Enter meanwhile
  const typedIn = [...w.written];
  await until(() => w.s.lastClass?.shell === true);
  for (const only of [{}, { wait: false }]) await refused(w.s.submit('please go on', only), SHELL_MODE);
  assert.deepEqual(w.written, typedIn);
  await box(w);
  w.hook('UserPromptSubmit', { prompt: 'x' });
  void w.s.submit('please go on');
  await until(() => w.written.length > typedIn.length);
  assert.equal(w.written.at(-1), bracketedPaste('please go on'), 'and into the prompt box it goes again');
});

test('A-23 changes none of the owner\'s shell commands: a prompt of theirs that starts with ! is typed into the prompt box and gets its Enter, though the box then shows shell mode', async (t) => {
  const w = typed(t);
  await box(w);
  const sent = w.s.submit('!ls');
  await until(() => w.written.length > 0);
  w.draw(BOX.replace('❯ ', '!\u00a0ls'));
  await until(() => w.enters() > 0, 1800);
  assert.equal(w.enters(), 1, 'at once: only hers waits (2 s) until the prompt box shows it');
  assert.deepEqual(w.written, [bracketedPaste('!ls'), KEYS.enter]);
  w.hook('UserPromptSubmit', { prompt: '!ls' });
  assert.deepEqual(await sent, { accepted: true });
});

// A limit is told once, however the terminal is sized while its notice stands on the screen: through the real mirror and classifier, off a
// screen drawn as Claude Code draws it (packages/claude/src/limit.test.ts reads one at every width). A second limit is told all the same.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { BOX, typed } from './typed.testkit.ts';

/** The notice of a limit that ends at `hour`, broken as on a terminal of so many columns, with what Claude Code offers under it. */
const notice = (hour: string, cols: number) => `❯ do some work\r\n  ⎿ \u00a0${(cols >= 53 ? [`You've hit your session limit · resets ${hour} (UTC)`]
  : cols >= 47 ? [`You've hit your session limit · resets ${hour}`, ' (UTC)'] : cols >= 44 ? ["You've hit your session limit · resets ", `${hour} (UTC)`] : ["You've hit your session ", `limit · resets ${hour} `, '(UTC)'])
  .concat('/upgrade to increase your usage limit.').join('\r\n     ')}`;
const words = (hour: string) => `You've hit your session limit · resets ${hour} (UTC)`;
const WIDTHS = [120, 60, 47, 45, 30, 100, 47, 120];

function session(t: TestContext) {
  const w = typed(t), told: string[] = [];
  (w.s as unknown as { host: { limit(_: unknown, message: string): void } }).host.limit = (_, message) => { told.push(message); };
  /** Its screen is read now, not when its timer says so. */
  const look = () => (w.s as unknown as { classify(): Promise<void> }).classify();
  /** Its terminal takes that size, and is looked at before Claude Code has drawn anything for it, then after. */
  const at = async (cols: number, ...hours: string[]) => {
    w.s.resize(cols, 30);
    await look();
    w.draw(`${hours.map((h) => notice(h, cols)).join('\r\n\r\n⏺ Done.\r\n\r\n')}\r\n\r\n${BOX}`);
    await look();
  };
  const is = () => [w.s.info.state, w.s.info.limitHit?.message ?? null, told];
  const goOn = () => w.hook('UserPromptSubmit', { prompt: 'go on' });
  return { ...w, at, is, goOn };
}

test('a session that went on after a limit works on, and its account is not told to be used up again, whatever size its terminal takes while the old notice stands there', async (t) => {
  for (const from of [120, 47, 30]) {
    const w = session(t);
    await w.at(from, '3am');
    assert.deepEqual(w.is(), ['limited', words('3am'), [words('3am')]], `all of the notice is read at ${from}`);
    w.goOn();
    for (const cols of WIDTHS) {
      await w.at(cols, '3am');
      assert.deepEqual(w.is(), ['busy', null, [words('3am')]], `from ${from} to ${cols}`);
    }
  }
});

test('a session that is still limited keeps the time of its limit at every width', async (t) => {
  const w = session(t);
  await w.at(120, '3am');
  const { at } = w.s.info.limitHit!;
  for (const cols of WIDTHS) {
    await w.at(cols, '3am');
    assert.deepEqual([w.is(), w.s.info.limitHit!.at], [['limited', words('3am'), [words('3am')]], at], String(cols));
  }
});

test('a second limit is told from the screen alone, at every width, with the old notice above it or not; an older one that the owner scrolls to is not', async (t) => {
  for (const cols of [120, 47, 30]) for (const above of [['3am'], []]) {
    const w = session(t);
    await w.at(120, '3am');
    w.goOn();
    await w.at(cols, '3am');
    await w.at(cols, ...above, '8am');
    assert.deepEqual(w.is(), ['limited', words('8am'), [words('3am'), words('8am')]], String(cols));
    await w.at(cols, '3am');
    assert.deepEqual(w.is(), ['limited', words('8am'), [words('3am'), words('8am')]], 'scrolled up while it is limited');
    w.goOn();
    for (const hours of [['3am'], ['3am', '8am'], ['8am']]) await w.at(cols, ...hours);
    assert.deepEqual(w.is(), ['busy', null, [words('3am'), words('8am')]], 'scrolled up while it works');
  }
});

test('the hook tells a limit in the words that the screen shows, so one limit is told once; one whose words Fleet does not know is still told', async (t) => {
  const w = session(t), broke = (last_assistant_message?: string) => w.hook('StopFailure', { error: 'rate_limit', error_details: '429', last_assistant_message });
  await w.at(47, '3am');
  broke(words('3am'));
  await w.at(47, '3am');
  assert.deepEqual(w.is(), ['limited', words('3am'), [words('3am')]]);
  w.goOn();
  broke(words('3am'));
  assert.deepEqual(w.is(), ['limited', words('3am'), [words('3am'), words('3am')]], 'the same hour, a day later: only the hook can tell');
  w.goOn();
  broke('API Error: Rate limit reached');
  assert.deepEqual(w.is(), ['limited', 'Usage limit reached', [words('3am'), words('3am'), 'Usage limit reached']]);
});

test('a session that a late hook called at work is limited again by the notice that still stands there, no prompt having gone past it', async (t) => {
  const w = session(t);
  await w.at(120, '3am');
  w.hook('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' } });
  assert.equal(w.s.info.state, 'busy');
  await w.at(45, '3am');
  assert.deepEqual([w.s.info.state, w.s.info.limitHit?.message], ['limited', words('3am')]);
});

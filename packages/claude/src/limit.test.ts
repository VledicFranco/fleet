// The limit notice at every width from the narrowest a terminal can have (20 columns, protocol `session.resize`) to 160, where all of it has room: one notice, one reading.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyScreen } from './index.ts';
import { limited } from './screens.testkit.ts';

const read = (screen: string) => classifyScreen(screen).limit;
const WIDTHS = Array.from({ length: 141 }, (_, i) => i + 20);
/** All that is read of it, over every width: more than one is a notice that a new size makes another. */
const readings = (said: string, under?: string) => [...new Set(WIDTHS.map((cols) => read(limited(said, cols, under))))];

test('one limit notice has the same words on a terminal of any width, whatever stands under it', () => {
  // As 2.1.112 writes the time: without a day within 24 hours, with the year where that is another one, the zone behind it.
  for (const when of ['3am (UTC)', '3:30pm (Etc/A_Long-Name/Of_A_Zone)', 'Dec 16 at 10pm', 'Dec 16, 10pm (Etc/UTC)', 'Jan 2, 2027, 3am (Etc/Port-of-Call)', 'Jan 2, 2027 at 3:05am (+05:30)']) {
    for (const limit of ["You've hit your session limit", "You've hit your Opus 5.5 weekly limit", 'Claude usage limit reached', '5-hour limit reached']) {
      for (const under of ['', '/upgrade to increase your usage limit.', '/usage-credits to finish what you’re working on.', 'Opening your options…']) {
        assert.deepEqual(readings(`${limit} · resets ${when}`, under), [`${limit} · resets ${when}`], under);
      }
    }
  }
  assert.deepEqual(readings("You've hit your weekly limit"), ["You've hit your weekly limit"], 'one that tells no time');
});

test('of a notice that goes on in words Fleet does not know only the start is read, which is the same at every width', () => {
  // (2.1.357's strings have such a one: it is broken on every screen.)
  assert.deepEqual(readings("You've hit your monthly spend limit. See Usage in Settings or switch models to continue this chat."), ["You've hit your monthly spend limit."]);
  assert.deepEqual(readings("You've hit your session limit · resets in some hours"), ["You've hit your session limit"]);
  assert.deepEqual(readings("You've hit your session limit · resets 3am (UTC) · /upgrade for more"), ["You've hit your session limit · resets 3am (UTC)"]);
});

test('a limit without a name is read where its time stands behind it, and is anybody\'s sentence where none does', () => {
  // As 2.1.112 has it where usage beyond the plan was refused.
  assert.deepEqual(readings("You've hit your limit · resets 3am (UTC)"), ["You've hit your limit · resets 3am (UTC)"]);
  for (const said of ["You've hit your limit", "You've hit your limit.", "You've hit your limit · ask for more"]) assert.deepEqual(readings(said), [null], said);
});

test('of several notices the last one counts: the one above it is older', () => {
  for (const cols of [120, 47, 30]) assert.equal(read(`${limited("You've hit your session limit · resets 3am (UTC)", cols)}\n\n⏺ Done.\n\n${limited("You've hit your weekly limit · resets Dec 16 at 10pm (UTC)", cols)}`), "You've hit your weekly limit · resets Dec 16 at 10pm (UTC)", String(cols));
});

test('whether the last notice stands under the last prompt of the conversation, so is of the turn that one began, or above it; what stands in the prompt box is no prompt yet, nor is the mark of a menu', () => {
  const said = limited("You've hit your session limit · resets 3am (UTC)", 47), rule = '─'.repeat(47), box = (typed = '') => `\n\n${rule}\n❯ ${typed}\n${rule}\n  ? for shortcuts`;
  const under = (screen: string) => [classifyScreen(screen).limit !== null, classifyScreen(screen).limitUnderPrompt];
  for (const screen of [said, said + box(), said + box('go on'), `${said}\n\n❯ go on\n\n${said}${box()}`, `  ⎿ \u00a0You've hit your session limit${box()}`, `${said}\n\n${rule}\n Select a model\n ❯ 1. Opus\n   2. Haiku\n\n esc to cancel`]) assert.deepEqual(under(screen), [true, true], screen);
  assert.deepEqual(under(`${said}\n\n❯ go on${box()}`), [true, false]);
  assert.deepEqual(under(`❯ go on${box()}`), [false, false]);
});

test('words of the conversation that a narrow terminal breaks where a notice would begin are none', () => {
  for (const said of ['⏺ It then says:\n  You\'ve hit your\n  weekly limit\n  and stops', '⏺ That is the\n  session limit\n  reached\n  today', '❯ weekly limit\n  reached', '  5-hour limit\n\n  reached', '  ⎿  You\'ve hit your\n\n     weekly limit']) assert.equal(read(said), null, said);
});

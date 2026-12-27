// A question of Claude Code's own that stands over the prompt box, which is drawn with it: known by its shape and by nothing it says, and never taken for one where an answer, a prompt or
// what a tool printed holds the same lines. Laid out as 2.1.358 drew one; its words are made up (screens.testkit.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyScreen } from './index.ts';
import { CONNECTS, MENUS, offered } from './screens.testkit.ts';

const seen = (screen: string) => { const c = classifyScreen(screen); return [c.over, c.offer, c.box, c.menu]; };
const OVER = [true, true, false, false], BOX = [false, false, true, false];

test('a question over the prompt box is one that waits, and the box is not free: at every width, in the shape Fleet knows, whichever option is marked or none, and with words left in the box', () => {
  for (const wide of [200, 120, 80, 45, 30]) assert.deepEqual(seen(offered({ wide })), OVER, `${wide} columns`);
  for (const mark of [1, 2, -1]) assert.deepEqual(seen(offered({ mark })), OVER, `option ${mark + 1} marked`);
  for (const other of [
    { title: 'Try the new theme?', says: 'It is easier to read in daylight.', options: ['Turn it on', 'Later'] },
    { title: 'What is new', says: '1. Faster starts\n  2. A new theme\n  Shall it show you around?', options: ['Yes, show me', 'No', 'Remind me in a week', 'Never'] },
    { typed: 'and then the' }, { over: '' }, { over: '✻ Thinking… (esc to interrupt)\n\n' },
  ]) assert.deepEqual(seen(offered(other)), OVER, JSON.stringify(other));
  const c = classifyScreen(offered());
  assert.deepEqual([c.options, c.permission, c.gate, c.trusts, c.quoted, c.busy, c.limit], [[], null, null, false, false, false, null], 'nothing of it is offered to be picked from Fleet');
  assert.equal(classifyScreen(offered({ over: '✻ Thinking… (esc to interrupt)\n\n' })).busy, true, 'beside a spinner it works on');
});

test('the same lines are nobody\'s question where the conversation holds them: in an answer, a prompt or what a tool printed, right above the box too', () => {
  const lines = offered({ over: '' }).split('\n'), foot = lines.findIndex((l) => l.includes('enter to confirm')), block = lines.slice(0, foot + 1), box = lines.slice(foot + 1);
  const above = (told: string[], ...between: string[]) => [...told, ...between, ...box].join('\n');
  assert.deepEqual(seen(above(block)), OVER, 'as it stands');
  const set = (sign: string, by = '  ') => block.map((l, i) => (i ? by : sign) + l);
  for (const [what, screen] of Object.entries({
    'an answer': above(set('⏺ ')), 'an answer, with the line of how long it took': above(set('⏺ '), '', '✻ Baked for 3s'),
    'an answer that begins above the screen': above(set('  ')), 'one with words before it': above(['⏺ It asked:', '', ...set('  ')]),
    'a prompt': above(set('❯ ')), 'what a tool printed': above(set('  ⎿ ', '     ')),
    'a call that goes on under it': above(block, '', '⏺ Read 1 file'), 'a spinner under it': above(block, '', '✻ Thinking… (esc to interrupt)'),
    'a prompt that waits its turn under it': above(block, '', '❯ go on'),
    'its rule narrower than the terminal': above(['─'.repeat(80), ...block.slice(1)]), 'no rule on the screen': above(block.slice(1)),
  })) assert.deepEqual(seen(screen), BOX, what);
});

test('and what lacks a part of its shape is none: no title, a single option, options that do not count from one or are not under each other, a mark on something else, another last line', () => {
  const screen = offered();
  for (const [from, to] of [['  Shorter answers on a small screen?\n\n  Claude can keep what it says short there. Takes about a minute.\n\n', ''], ['\n    2. Not now\n    3. Don\'t show again', ''], ['3. Don', '4. Don'],
    ['    2. Not now', '      2. Not now'], ['  Shorter', '❯ Shorter'], ['    2. Not', '  ❯ 2. Not'], ['  enter to confirm · esc to cancel\n', ''], ['enter to confirm · esc to cancel', 'ctrl+o to expand']] as const) {
    assert.ok(screen.includes(from), from);
    assert.deepEqual(seen(screen.replace(from, to)).slice(0, 2), [false, false], `${from} → ${to}`);
  }
  assert.equal(classifyScreen(offered({ mark: -1, says: '❯ Claude can keep it short' })).over, false, 'the only mark is on no option');
});

test('a dialog in the place of the box is read as before, and stands over none', () => {
  for (const [name, screen] of Object.entries({ ...MENUS, CONNECTS })) assert.deepEqual([classifyScreen(screen).over, classifyScreen(screen).menu], [false, true], name);
});

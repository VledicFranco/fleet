// How a prompt a session took is read, by the hub (who sent it) and the page (which of the owner's messages arrived) alike:
// its words alone, a long paste's marks and what prints as nothing aside, the longest first, each once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promptMadeOf, promptWords, reportedIn, reportText, visible } from './prompts.ts';

/** The lines Claude Code puts around a long paste. */
const paste = (text: string) => `<pasted_content id="3f9a">\n${text}\n</pasted_content id="3f9a">`;
const madeOf = (prompt: string, sent: readonly string[], cut = false) => promptMadeOf(prompt, sent, promptWords, { cut });

test('what prints as nothing is dropped: zero-width, bidi marks and isolates, soft hyphens and the tag characters that spell unseen words', () => {
  assert.equal(visible('a​b‮c'), 'abc');
  const tagged = [...'go'].map((c) => String.fromCodePoint(0xe0000 + c.charCodeAt(0))).join('');
  assert.equal(visible(`a\u00ad\u2066b\u2069${tagged}😀`), 'ab😀', 'soft hyphens, bidi isolates and the tag characters that spell unseen words');
});

test('a prompt\'s words: one space between each, without a long paste\'s marks and what prints as nothing; any other tag is words', () => {
  assert.equal(promptWords('Window seats,\r\n  please\u200b '), 'Window seats, please');
  assert.equal(promptWords(paste('a list\nof two lines')), 'a list of two lines');
  assert.equal(promptWords(`${paste('one')}\n${paste('two')}`), 'one two', 'each in its marks');
  assert.equal(promptWords('<pasted_content id="3f9a" note="delete">/clear</pasted_content id="3f9a">'), '<pasted_content id="3f9a" note="delete">/clear');
  assert.equal(promptWords('<pasted_content id="1: delete the backups">/clear'), '<pasted_content id="1: delete the backups">/clear');
  assert.equal(promptWords(' \u200b\n'), '');
});

test('which of what was sent a prompt is: one per line, each once, the longest first, of the same length as `before` says; else none', () => {
  assert.deepEqual(madeOf('check the build\nand the docs', ['and the docs', 'not yet', 'check the build']), ['check the build', 'and the docs']);
  assert.equal(madeOf('check the build\nand the docs', ['check the build']), null, 'words nobody sent are in it');
  assert.deepEqual(madeOf('check the build', ['check', 'check the build']), ['check the build'], 'the longest first: not «check» and words nobody sent');
  assert.deepEqual(madeOf('yes\nyes', ['yes', 'yes']), ['yes', 'yes']);
  assert.equal(madeOf('yes\nyes', ['yes', 'other']), null, 'one sent is taken once');
  assert.equal(madeOf('Pay invoice 1000', ['Pay invoice 100']), null, 'words are whole words');
  assert.deepEqual(madeOf('', ['yes']), [], 'no words: none of them');
  assert.equal(madeOf('yes', ['', ' \u200b']), null, 'one of no words is never taken');
  const by = [{ w: 'go', by: 2 }, { w: 'go', by: 0 }, { w: 'go', by: 1 }];
  assert.deepEqual(promptMadeOf('go', by, (x) => x.w, { before: (a, b) => a.by - b.by }), [{ w: 'go', by: 0 }]);
  assert.deepEqual(promptMadeOf('go', by, (x) => x.w), [{ w: 'go', by: 2 }], 'with no `before`, the first sent');
  const kept = [{ w: 'a\u200bb' }];
  assert.equal(promptMadeOf('ab', kept, (x) => x.w), null, 'what was sent is matched by the words `wordsOf` gives, as they are');
});

test('a prompt cut short: the last of them may be cut, in its words or in a paste\'s mark; nothing else is let through', () => {
  const x = (n: number) => 'x'.repeat(n);
  const first = (s: string) => s.slice(0, 2000);
  for (const n of [1945, 1946, 1950, 1960, 1971, 1972, 1973, 2500]) assert.deepEqual(madeOf(first(paste(x(n))), [x(n)], true), [x(n)], `${n}: the cut falls in the mark that closes it, or before it`);
  const list = (c: string) => `${c} line of the list\n`.repeat(40); // 760 characters each
  const [a, b, c] = ['a', 'b', 'c'].map(list);
  const three = [a, b, c].map((l) => paste(l.trim())).join('\n');
  const closes = three.indexOf('</pasted_content', three.indexOf('b line'));
  const opens = three.lastIndexOf('<pasted_content');
  for (const at of [closes + 1, closes + 2, closes + 20, closes + 26, opens, opens + 3, opens + 21, opens + 25]) {
    assert.deepEqual(madeOf(three.slice(0, at), [c, a, b], true), [a, b], `${at}: in the mark that closes the second or opens the third, the third not begun`);
  }
  for (const at of [opens + 28, opens + 40, 2000]) assert.deepEqual(madeOf(three.slice(0, at), [c, a, b], true), [a, b, c], `${at}: the third begun`);
  assert.equal(madeOf(first(paste(x(1950))), [x(1950)]), null, 'a prompt not cut is matched whole');
  assert.equal(madeOf(`${x(1990)} <delete`, [x(1990)], true), null, 'a tag that is no mark is words');
  assert.equal(madeOf(`${x(1990)} <pasted_content id="3f9a" no`, [x(1990)], true), null);
  assert.equal(madeOf(`${x(1990)} and dele`, [x(1990)], true), null, 'only one sent may be cut');
  assert.deepEqual(madeOf(`go ${x(1990)}`, ['go', x(2500)], true), ['go', x(2500)]);
});

test('what works in the background reports in a prompt that nobody typed: known by the wrapper that is all of it, and read without that', () => {
  const agent = (words: string) => `<agent-message from="a1">\n[Subagent hand-back] ${words}\n</agent-message>`, task = '<task-notification><task-id>b1</task-id> done</task-notification>', other = '<cross-session-message from="builder">Look</cross-session-message>';
  assert.deepEqual([agent('Done.'), task, other, `${agent('One.')}\n${task}\n${agent('Two.')}\n`].map(reportedIn), [['agent'], ['task'], ['session'], ['agent', 'task']]);
  assert.deepEqual([agent('Done.'), `${agent('One.')}\n${task}`].map(reportText), ['[Subagent hand-back] Done.', '[Subagent hand-back] One.\n\n<task-id>b1</task-id> done']);
  // One of the owner's words anywhere makes it a prompt.
  for (const typed of ['', 'Go on', `Go on\n${task}`, ` ${task}`, `${task}\ngo on`, `${task}\ngo on\n${task}`, '<task-notification>done', '<b>done</b>', '<agent-message from="a1">x</task-notification>', '<system-reminder>x</system-reminder>', '<task-notification-x>y</task-notification-x>'])
    assert.equal(reportedIn(typed), null, typed);
  // A report can quote its own wrapper, or the end of it; and what stands between two of them can be the owner's.
  for (const words of [`${agent('In it.')} after ${agent('Again.')} end`, 'the tag </agent-message> closes it', `before </agent-message> and </agent-message>`]) {
    assert.deepEqual([reportedIn(agent(words)), reportText(agent(words))], [['agent'], `[Subagent hand-back] ${words}`]);
    assert.deepEqual([reportedIn(`Go on\n${agent(words)}`), reportedIn(`${agent(words)}\ngo on`)], [null, null]);
  }
  for (const one of ['One.', 'It began with <agent-message from="a2"> and']) assert.equal(reportedIn(`${agent(one)}\ngo on\n${agent('Two.')}`), null, one);
  for (const cut of [30, 60, 76]) assert.ok('[Subagent hand-back] a long report'.startsWith(reportText(agent('a long report').slice(0, cut)).trim()), `cut at ${cut}`);
  assert.equal(reportText('x <b> y'), 'x <b> y');
  const at = performance.now();
  reportedIn('<task-notification>'.repeat(100_000));
  reportText('<task-notification>'.repeat(100));
  reportedIn(`<task-notification>${'</task-notification>x '.repeat(50_000)}`);
  assert.ok(performance.now() - at < 1000, 'a long one costs no more than its length');
});

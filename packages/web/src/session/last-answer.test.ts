// What stands beside a session's terminal: Claude's answer as words, not as marks, and what it was told, short until asked for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { draw, newPage } from '../page.testkit.ts';
import { LastAnswer } from './LastAnswer.tsx';

test('the answer without its marks; a prompt that two lines cut opens at a tap and says all of itself either way, one they hold is no button', async () => {
  newPage();
  const view = (over: Partial<SessionInfo>) => createElement(LastAnswer, { s: { id: 's', lastMessage: '## Done\n\nThe **shop** is `online`.\n\n- one\n- two', ...over } as SessionInfo });
  const long = `Put the new page online.\n${'Then look at it on a phone. '.repeat(20)}`;
  const p = await draw(view({ lastPrompt: long }));
  assert.equal(p.text('session-last-message'), 'DoneThe shop is online.onetwo');
  assert.equal(p.props('session-last-prompt').onClick, undefined, 'in a column wide enough for it');
  await p.lay('session-last-prompt-words', { clientHeight: 34, scrollHeight: 170 });
  assert.deepEqual([p.props('session-last-prompt')['aria-expanded'], p.text('session-last-prompt')], [false, `Last prompt: ${long}`]);
  await p.tap('session-last-prompt');
  assert.deepEqual([p.props('session-last-prompt')['aria-expanded'], p.text('session-last-prompt')], [true, `Last prompt: ${long}`]);
  await p.tap('session-last-prompt');
  await p.lay('session-last-prompt-words', { clientHeight: 34, scrollHeight: 170 });
  assert.equal(p.props('session-last-prompt')['aria-expanded'], false, 'closed again');
  await p.lay('session-last-prompt-words', { clientHeight: 34, scrollHeight: 34 });
  assert.equal(p.props('session-last-prompt').onClick, undefined, 'the window was made wider');
  await p.show(view({ lastPrompt: 'Go on' }));
  assert.deepEqual([p.text('session-last-prompt'), p.props('session-last-prompt').onClick], ['Last prompt: Go on', undefined]);
  await p.show(view({ lastPrompt: '[Image #1]\nGo on' }));
  assert.equal(p.text('session-last-prompt'), 'Last prompt: 1 image · Go on');
  await p.close();
});

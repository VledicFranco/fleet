// What stands beside a session's terminal: Claude's answer as words, not as marks, and what it was told, short until asked for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { draw, newPage } from '../page.testkit.ts';
import { LastAnswer } from './LastAnswer.tsx';

test('the answer without its marks; a long prompt opens at a tap and says all of itself either way, a short one is no button', async () => {
  newPage();
  const view = (over: Partial<SessionInfo>) => createElement(LastAnswer, { s: { id: 's', lastMessage: '## Done\n\nThe **shop** is `online`.\n\n- one\n- two', ...over } as SessionInfo });
  const long = `Put the new page online.\n${'Then look at it on a phone. '.repeat(20)}`;
  const p = await draw(view({ lastPrompt: long }));
  assert.equal(p.text('session-last-message'), 'DoneThe shop is online.onetwo');
  assert.deepEqual([p.props('session-last-prompt')['aria-expanded'], p.text('session-last-prompt')], [false, `Last prompt: ${long}`]);
  await p.tap('session-last-prompt');
  assert.deepEqual([p.props('session-last-prompt')['aria-expanded'], p.text('session-last-prompt')], [true, `Last prompt: ${long}`]);
  await p.show(view({ lastPrompt: 'Go on' }));
  assert.deepEqual([p.text('session-last-prompt'), p.props('session-last-prompt').onClick], ['Last prompt: Go on', undefined]);
  await p.close();
});

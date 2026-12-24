// A worker that never had its first task, on its page: why, the words, and a button that puts them in the prompt box, where the owner sends them as any others.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { wsManager } from '../data/index.ts';
import { calls, draw, hub, hubSocket, newPage, wait } from '../page.testkit.ts';
import { Composer } from './Composer.tsx';
import { FirstPrompt } from './FirstPrompt.tsx';

beforeEach(async () => { newPage(); hub.set('/api/tasks', () => ({ tasks: [] })); const socket = hubSocket(); await wait(10); wsManager.start(); await socket.opens({}); });
afterEach(() => wsManager.stop());

const HAS_WORDS = 'It has words in its prompt box that are not part of this';
const session = (over: object = {}) => ({ id: 's', name: 'api', role: 'worker', state: 'idle', cwd: '/w', nodeId: 'n', accountId: 'a', createdAt: '2026-01-01T00:00:00Z', firstPrompt: { text: 'build the login page', why: HAS_WORDS }, ...over }) as unknown as SessionInfo;
const view = (s: SessionInfo) => createElement('div', null, createElement(FirstPrompt, { s }), createElement(Composer, { s, asks: null, onGoOn: () => undefined }));

test('its page says that it never had its first task, why, and the task; one tap puts it in the prompt box, before what is written there and once, and nothing is sent until the owner sends it', async () => {
  const p = await draw(view(session()));
  assert.match(p.text('first-prompt')!, /It has not had its first task.*It has words in its prompt box that are not part of this\..*build the login page/s);
  await p.fire('composer', 'onChange', { target: { value: 'and the logout' } });
  await wait(500);
  for (let i = 0; i < 2; i++) { await p.tap('first-prompt-use'); await wait(500); }
  assert.equal(p.props('composer').value, 'build the login page\nand the logout');
  assert.deepEqual(calls.filter((c) => /prompt/.test(c.path)), []);
  await p.show(view(session({ lastPrompt: 'delete the old branch' })));
  assert.notEqual(p.text('first-prompt'), null, 'the owner sent what stood in its box: it has not had its task all the same');
  await p.show(view(session({ firstPrompt: null })));
  assert.equal(p.text('first-prompt'), null, 'it has one now');
  await p.close();
});

test('nothing is said of one that waits to go in, nor of one from an older computer; a task\'s worker is told by Fleet again, so there is nothing to press; one that ended keeps the words', async () => {
  for (const firstPrompt of [{ text: 'build it', why: null }, undefined]) {
    const p = await draw(view(session({ firstPrompt })));
    assert.equal(p.text('first-prompt'), null);
    await p.close();
  }
  for (const [status, itself] of [['working', true], ['suspended', false]] as const) {
    hub.set('/api/tasks', () => ({ tasks: [{ id: 1, sessionId: 's', status }] }));
    const task = await draw(view(session()));
    await wait(100);
    assert.deepEqual([/Fleet gives it the task again by itself/.test(task.text('first-prompt')!), task.text('first-prompt-use') === null], [itself, itself], status);
    await task.close();
  }
  // It may have it: that is not said to be a task it never had, and Fleet sends that one no second time, also not to a task's worker.
  hub.set('/api/tasks', () => ({ tasks: [{ id: 1, sessionId: 's', status: 'working' }] }));
  const unsure = await draw(view(session({ firstPrompt: { text: 'build it', why: 'it was typed there, and nothing said that it was taken: its terminal shows whether it was', unsure: true } })));
  await wait(100);
  assert.match(unsure.text('first-prompt')!, /Nothing says that it has its first task\. It was typed there, and nothing said that it was taken: its terminal shows whether it was\.build it/);
  assert.notEqual(unsure.text('first-prompt-use'), null);
  await unsure.close();
  const ended = await draw(view(session({ state: 'exited', firstPrompt: { text: 'build it', why: 'its session was stopped, or ended, before it went in' } })));
  assert.match(ended.text('first-prompt')!, /Its session was stopped, or ended, before it went in\..*build it/s);
  assert.equal(ended.text('first-prompt-use'), null);
  await ended.close();
});

// While a session's browser stands in its place its conversation is not drawn (browser/browser.css): drawn again, the line that was read stands where it stood, also
// when more came in above it meanwhile. Lysica's, folded to her line: lysica/folded.test.ts.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { draw, newPage, wait } from '../page.testkit.ts';
import { Chat } from './Chat.tsx';
import { session } from './lost.testkit.ts';
import type { Turn } from './turns.ts';

const answer = (id: number): Turn => ({ kind: 'answer', id, at: '', text: `answer ${id}`, cut: false });
const did: Turn = { kind: 'steps', id: 50, at: '', steps: [{ id: 50, tool: 'Read', label: 'Read a file', given: '', detail: '', state: 'over' }], failed: [], denied: [], before: [] };
const view = (more: number[], drawn: boolean) => createElement(Chat, {
  s: session(), online: true, drawn, onAsked: () => undefined,
  talk: { turns: [...[10, 20, 30, 40, 60, 61, 62, ...more].map(answer), did].sort((a, b) => a.id - b.id), load: 'loaded', more: false, again: () => undefined },
});
beforeEach(() => newPage());

test('more comes in above while the browser covers the conversation: uncovered, the line that was read stands where it stood', async () => {
  let top = 0;
  const p = await draw(view([], true));
  await p.lay('chat', { clientHeight: 400, scrollHeight: 5000, scrollTo(this: { scrollTop: number }, o: { top: number }) { top = this.scrollTop = o.top; } } as never);
  await wait(1000);
  top = p.down('chat-steps') - p.down('chat') - 5;
  await p.lay('chat', { scrollTop: top }, false);
  await p.fire('chat', 'onScroll');
  const stands = () => p.down('chat-steps') - p.down('chat') - top;
  assert.equal(stands(), 5);
  await p.show(view([], false));
  await p.show(view([45, 46, 47], false));
  assert.notEqual(stands(), 5, 'nothing is moved while it is not drawn');
  await p.show(view([45, 46, 47], true));
  assert.equal(stands(), 5, 'three answers more above it');
  await p.close();
});

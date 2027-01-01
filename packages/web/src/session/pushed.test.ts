// A picture that grows above what is read in a worker's conversation moves nobody (pushed.testkit.ts says it all).
import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { wsManager } from '../data/index.ts';
import { answered, draw, hub, hubSocket, wait } from '../page.testkit.ts';
import { idOf, pushed } from '../pushed.testkit.ts';
import { Chat, useTalk } from './Chat.tsx';
import { box, event, goes, of, scrolled, scrolls, stands, writing } from './chat.testkit.ts';
import { fleet, session } from './lost.testkit.ts';
import type { Turn } from './turns.ts';

pushed({ box: 'chat', isNew: 'chat-new', view: (lines, error) => of([...lines.map((text): Turn => ({ kind: 'answer', id: idOf(text), at: '', text, cut: false })), ...(error ? [{ kind: 'error', id: 99, at: '', text: 'Its turn stopped' } as const] : [])]) });

afterEach(() => wsManager.stop());

test('a picture above grows while the link is cut, at the first line of a long answer: back, they are at it, and where they read on from there nothing takes them back to it', async () => {
  const socket = hubSocket(), busy = session({ state: 'busy' });
  const Page = () => createElement(Chat, { s: busy, online: true, talk: useTalk(busy, true), drawn: true, onAsked: () => undefined });
  await wait(10);
  wsManager.start();
  hub.set('/api/sessions/s/events', () => ({ events: [event(1, 'hook.UserPromptSubmit', { prompt: 'look' }), event(2, 'hook.Stop', { lastMessage: 'a picture' }), event(3, 'hook.UserPromptSubmit', { prompt: 'go' }), event(4, 'hook.Stop', { lastMessage: writing('the answer', 60) })] }));
  const opens = async () => { await socket.opens(fleet(busy, [])); await socket.says({ t: 'pong' }); await answered(); };
  await opens();
  const p = await draw(createElement(Page));
  await opens();
  await p.lay('chat', scrolls(100));
  await wait(1000);
  await scrolled(p);
  const first = stands(p, 'the answer'), top = box(p).scrollTop, picture = (box(p).all() as unknown as { nodeType: number; textContent: string; clientHeight: number }[]).findLast((n) => n.nodeType === 1 && n.textContent === 'a picture')!;
  assert.ok(first >= 0 && first < 60);
  await socket.gone();
  // (A line of words is 20 high.)
  picture.clientHeight = 270;
  await p.lay('chat', { scrollTop: top + 250 } as never);
  await scrolled(p);
  await wait(1100);
  await opens();
  assert.deepEqual([stands(p, 'the answer'), box(p).scrollTop], [first, top + 250]);
  // As far down as it grew: where they stood is not taken for further down than it is.
  await goes(p, top + 500);
  await p.lay('chat', { scrollHeight: box(p).scrollHeight + 48 } as never);
  assert.equal(box(p).scrollTop, top + 500);
  await p.close();
});

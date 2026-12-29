// A browser tells the page of a scroll as it draws next, and what comes until then is drawn first: who scrolled by something else than a hand on the page (a screen reader, the browser's own search) is where they are
// all the same, and her conversation, which may still open, takes them nowhere (UX.md, «What comes never takes away what is being read»; useReading of reading.tsx). Once it was told: unread.test.ts.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { draw, newPage } from '../page.testkit.ts';
import type { ThreadItem } from './chat.ts';
import type { HistoryLoad } from './her.ts';
import { Thread } from './Thread.tsx';

const idle = { id: 'l', state: 'idle', createdAt: '2026-01-01T00:00:00Z', pendingPermission: null } as unknown as SessionInfo;
const said = Array.from({ length: 20 }, (_, k): ThreadItem => ({ kind: 'her', id: k + 1, at: '', text: `answer ${k + 1}` })), lately = said.slice(9);
const view = (items: ThreadItem[], history: HistoryLoad, unread: number[] = []) =>
  createElement(Thread, { items, pending: [], session: idle, history, manifest: null, onRetry: () => undefined, onResend: () => undefined, unread, opensAt: unread[0] ?? null, watched: items.map((i) => i.id), onSight: () => undefined });
beforeEach(() => newPage());

for (const [what, before, unread] of [
  ['her earlier conversation', view(lately, 'loading'), []],
  ['her earlier conversation, with her newest answer unread', view(lately, 'loading'), [20]],
  ['what the hub says is unread', view(said, 'loaded'), [5]],
] as const) test(`${what} comes before the browser has told of a scroll: who reads further up stays where they are`, async () => {
  const p = await draw(before);
  await p.lay('lys-thread', { clientHeight: 80, scrollTo(this: { scrollTop: number }, o: { top: number }) { this.scrollTop = o.top; } } as never);
  const box = () => p.node('lys-thread') as unknown as { scrollTop: number; all(): Array<{ attributes: Record<string, string>; offsetTop: number; textContent: string }> };
  const stands = () => box().all().find((n) => n.attributes['data-testid'] === 'lys-her' && n.textContent === 'answer 11')!.offsetTop - p.down('lys-thread') - box().scrollTop;
  await p.lay('lys-thread', { scrollTop: box().scrollTop + stands() - 14 }, false);
  assert.equal(stands(), 14);
  await p.show(view(said, 'loaded', [...unread]));
  await p.fire('lys-thread', 'onScroll');
  assert.equal(stands(), 14);
  assert.equal(p.text('lys-new') !== null, unread.length > 0, '«New» leads to what is unread, and to nothing else');
  await p.close();
});

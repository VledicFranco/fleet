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
const view = (items: ThreadItem[], history: HistoryLoad, unread: number[] = [], folded = false) =>
  createElement(Thread, { items, pending: [], session: idle, history, manifest: null, onRetry: () => undefined, onResend: () => undefined, unread, opensAt: unread[0] ?? null, watched: items.map((i) => i.id), onSight: () => undefined, folded });
beforeEach(() => newPage());

/** Her conversation as `first` in a view that is `high`; a move of the page's own is where it goes at once. `slides`: something else than a hand scrolls it, and the browser has yet to tell. */
async function reads(first: ReturnType<typeof view>, high = 80) {
  const p = await draw(first);
  await p.lay('lys-thread', { clientHeight: high, scrollTo(this: { scrollTop: number }, o: { top: number }) { this.scrollTop = o.top; } } as never);
  const box = () => p.node('lys-thread') as unknown as { scrollTop: number; all(): Array<{ attributes: Record<string, string>; offsetTop: number; textContent: string }> };
  /** How far under the top of the view that answer of hers begins. */
  const stands = (id: number) => box().all().find((n) => n.attributes['data-testid'] === 'lys-her' && n.textContent === `answer ${id}`)!.offsetTop - p.down('lys-thread') - box().scrollTop;
  return { p, stands, slides: (id: number) => p.lay('lys-thread', { scrollTop: box().scrollTop + stands(id) - 14 }, false), told: () => p.fire('lys-thread', 'onScroll') };
}

for (const [what, before, unread] of [
  ['her earlier conversation', view(lately, 'loading'), []],
  ['her earlier conversation, with her newest answer unread', view(lately, 'loading'), [20]],
  ['what the hub says is unread', view(said, 'loaded'), [5]],
] as const) test(`${what} comes before the browser has told of a scroll: who reads further up stays where they are`, async () => {
  const { p, stands, slides, told } = await reads(before);
  await slides(11);
  assert.equal(stands(11), 14);
  await p.show(view(said, 'loaded', [...unread]));
  await told();
  assert.equal(stands(11), 14);
  assert.equal(p.text('lys-new') !== null, unread.length > 0, '«New» leads to what is unread, and to nothing else');
  await p.close();
});

test('nothing of hers is there yet, and what says so is higher than the view: her conversation opens at the oldest unread reply all the same, once it comes', async () => {
  for (const high of [40, 80, 400]) {
    const { p, stands } = await reads(view([], 'loading'), high);
    await p.show(view(said, 'loaded', [5]));
    assert.equal(stands(5), 14, `in a view of ${high}`);
    await p.close();
    newPage();
  }
});

test('on its way to her new answer the page is nowhere else than it put them: what is unread, which the hub says then, is where it opens', async () => {
  const { p, stands } = await reads(view(lately.slice(0, -1), 'loading'));
  await p.show(view(lately, 'loading'));
  await p.lay('lys-thread', { scrollTop: 30 }, false); // the browser is still under way
  await p.show(view(said, 'loaded', [5]));
  assert.equal(stands(5), 14);
  await p.close();
});

test('folded to her line before the browser has told of a scroll, and opened again: they are where they were', async () => {
  const { p, stands, slides } = await reads(view(said, 'loaded'));
  await slides(11);
  await p.show(view(said, 'loaded', [], true));
  await p.lay('lys-thread', { scrollTop: 0 }, false);
  await p.show(view(said, 'loaded'));
  assert.equal(stands(11), 14);
  await p.close();
});

test('folded while the page is on its way to what «New» leads to, and opened again: they are there, and not where that way was cut', async () => {
  const { p, stands, slides, told } = await reads(view(said.slice(0, -1), 'loaded'), 400);
  await slides(11);
  await told();
  await p.show(view(said, 'loaded'));
  await p.tap('lys-new');
  const there = stands(20);
  await slides(15); // the browser is still under way
  await p.show(view(said, 'loaded', [], true));
  await p.lay('lys-thread', { scrollTop: 0 }, false);
  await p.show(view(said, 'loaded'));
  assert.equal(stands(20), there);
  await p.close();
});

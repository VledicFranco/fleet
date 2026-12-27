// Folded to her line the conversation is not drawn (lysica/pane.css) and nobody reads it (useReading of reading.tsx): nothing is measured or moved, and drawn
// again it stands where it was left, also when more came in above meanwhile, or at the first line of what she answered meanwhile.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { draw, newPage, wait } from '../page.testkit.ts';
import type { ThreadItem } from './chat.ts';
import { Thread } from './Thread.tsx';

const idle = { id: 'l', state: 'idle', createdAt: '2026-01-01T00:00:00Z', pendingPermission: null } as unknown as SessionInfo;
const view = (items: ThreadItem[], folded: boolean) => createElement(Thread, { items, pending: [], session: idle, history: 'loaded', manifest: null, onRetry: () => undefined, onResend: () => undefined, folded });
const answer = (id: number): ThreadItem => ({ kind: 'her', id, at: '', text: `answer ${id}` });
beforeEach(() => newPage());

test('folded to her line the conversation is not drawn, and nobody reads it: opened again it stands where it was left, and at the first line of what she answered meanwhile, also when it was never drawn before', async () => {
  const note: ThreadItem = { kind: 'note', id: 9, at: '', text: 'This is Fleet itself: news.' };
  const said = (n: number): ThreadItem[] => [{ kind: 'you', id: 1, at: '', text: 'Tell me all of it.' }, ...Array.from({ length: n }, (_, k): ThreadItem => ({ kind: 'her', id: k + 2, at: '', text: `answer ${k + 1}` }))];
  const went: number[] = [];
  const box = { scrollTo(this: { scrollTop: number }, o: { top: number }) { went.push(o.top); this.scrollTop = o.top; } };
  const p = await draw(view(said(3), false));
  // Read further up, at 300 of 6400, then folded (a box that is not drawn has no height and is scrolled nowhere): what Fleet tells her meanwhile moves nothing.
  await p.lay('lys-thread', { clientHeight: 400, scrollHeight: 6400, ...box } as never);
  await wait(1000);
  await p.lay('lys-thread', { scrollTop: 300 }, false);
  await p.fire('lys-thread', 'onScroll');
  went.length = 0;
  await p.lay('lys-thread', { clientHeight: 0, scrollTop: 0 }, false);
  await p.show(view(said(3), true));
  await p.show(view([...said(3), note], true));
  assert.deepEqual(went, [], 'nothing is moved while it is not drawn');
  await p.lay('lys-thread', { clientHeight: 400 }, false);
  await p.show(view([...said(3), note], false));
  assert.deepEqual(went.splice(0), [300], 'opened, it is where it was left');
  // Folded again, she answers at length: opened, the answer is read from its first line, not from the end at 7600.
  await p.fire('lys-thread', 'onScroll');
  await p.lay('lys-thread', { clientHeight: 0, scrollTop: 0 }, false);
  await p.show(view([...said(3), note], true));
  await p.show(view([...said(3), note, { kind: 'her', id: 10, at: '', text: 'A long report.' }], true));
  assert.deepEqual(went, []);
  await p.lay('lys-thread', { clientHeight: 400, scrollHeight: 8000 }, false);
  await p.show(view([...said(3), note, { kind: 'her', id: 10, at: '', text: 'A long report.' }], false));
  assert.ok(went.length === 1 && went[0] > 0 && went[0] < 7600, `her answer's first line, in one move: ${went}`);
  await p.close();
  // A page that opens with her line alone never drew it: opened, it is at her newest answer, as any page that opens there.
  went.length = 0;
  const q = await draw(view(said(3), true));
  await q.lay('lys-thread', { clientHeight: 400, scrollHeight: 6400, ...box } as never, false);
  assert.deepEqual(went, []);
  await q.show(view(said(3), false));
  assert.ok(went.length === 1 && went[0] < 6000, `her newest answer's first line, not the end, in one move: ${went}`);
  await q.close();
});

test('more comes in above while it is folded, from while the hub was out of reach: opened, the line that was read stands where it stood', async () => {
  const did: ThreadItem = { kind: 'act', id: 50, at: '', icon: 'read', label: 'Read', tool: 'Read', detail: '' };
  const items = (more: number[] = []) => [...[10, 20, 30, 40, 60, 61, 62, ...more].map(answer), did].sort((a, b) => a.id - b.id);
  let top = 0;
  const p = await draw(view(items(), false));
  await p.lay('lys-thread', { clientHeight: 400, scrollHeight: 5000, scrollTo(this: { scrollTop: number }, o: { top: number }) { top = this.scrollTop = o.top; } } as never);
  await wait(1000);
  // The reader stands with what she did five pixels under the conversation's upper edge.
  top = p.down('lys-trail') - p.down('lys-thread') - 5;
  await p.lay('lys-thread', { scrollTop: top }, false);
  await p.fire('lys-thread', 'onScroll');
  const stands = () => p.down('lys-trail') - p.down('lys-thread') - top;
  assert.equal(stands(), 5);
  await p.show(view(items(), true));
  await p.show(view(items([45, 46, 47]), true));
  assert.notEqual(stands(), 5, 'nothing is moved while it is not drawn');
  await p.show(view(items([45, 46, 47]), false));
  assert.equal(stands(), 5, 'three answers more above it');
  // Folded and opened with nothing new: where it was.
  await p.show(view(items([45, 46, 47]), true));
  await p.show(view(items([45, 46, 47]), false));
  assert.equal(stands(), 5);
  await p.close();
});

test('what the browser tells of a conversation that is not drawn reads nothing: «New» still points to what came, once it is opened again', async () => {
  const items = (more: number[] = []) => [10, 20, 30, 40, 60, 61, 62, ...more].map(answer);
  let top = 0;
  const p = await draw(view(items(), false));
  await p.lay('lys-thread', { clientHeight: 400, scrollHeight: 5000, scrollTo(this: { scrollTop: number }, o: { top: number }) { top = this.scrollTop = o.top; } } as never);
  await wait(1000);
  await p.lay('lys-thread', { scrollTop: 300 }, false);
  await p.fire('lys-thread', 'onScroll');
  await p.show(view(items([70]), false));
  assert.notEqual(p.text('lys-new'), null, 'read further up, an answer came under it');
  await p.show(view(items([70]), true));
  // A box that is not drawn has no height and stands at 0: a scroll told late would read as «at its end».
  await p.lay('lys-thread', { scrollTop: 0, scrollHeight: 0, clientHeight: 0 }, false);
  await p.fire('lys-thread', 'onScroll');
  await p.lay('lys-thread', { scrollHeight: 5000, clientHeight: 400 }, false);
  await p.show(view(items([70]), false));
  assert.deepEqual([top, p.text('lys-new') !== null], [300, true]);
  await p.close();
});

test('a conversation with nothing said yet is read from the beginning of what it says there, also once it was folded, or first drawn folded', async () => {
  for (const first of [false, true]) {
    let top = 0;
    const p = await draw(view([], first));
    await p.lay('lys-thread', { clientHeight: 112, scrollHeight: 200, scrollTo(this: { scrollTop: number }, o: { top: number }) { top = this.scrollTop = o.top; } } as never);
    await wait(100);
    if (!first) await p.show(view([], true));
    await p.show(view([], false));
    assert.equal(top, 0, first ? 'first drawn folded' : 'folded and opened');
    // Read on in it, folded (a box that is not drawn loses its place) and opened: where it was left.
    await p.lay('lys-thread', { scrollTop: 40 }, false);
    await p.fire('lys-thread', 'onScroll');
    await p.show(view([], true));
    await p.lay('lys-thread', { scrollTop: 0 }, false);
    await p.show(view([], false));
    assert.equal(top, 40);
    await p.close();
    newPage();
  }
});

// What comes after its words, a sticker or a picture, moves nobody on her page (UX.md, «What comes never takes away what is being read»; useReading of reading.tsx).
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { draw, newPage, wait } from '../page.testkit.ts';
import type { ThreadItem } from './chat.ts';
import type { HistoryLoad } from './her.ts';
import { Thread } from './Thread.tsx';

const idle = { id: 'l', state: 'idle', createdAt: '2026-01-01T00:00:00Z', pendingPermission: null } as unknown as SessionInfo;
const thread = (session: SessionInfo, items: ThreadItem[], history: HistoryLoad = 'loaded') =>
  createElement(Thread, { items, pending: [], session, history, manifest: null, onRetry: () => undefined, onResend: () => undefined });
beforeEach(() => newPage());

test('what comes after the words, a sticker or a picture, moves nobody from where they were: the end, the first line of a long answer, a place further up or a note just opened', async () => {
  const said = (n: number): ThreadItem[] => Array.from({ length: n }, (_, k): ThreadItem => ({ kind: 'her', id: k + 1, at: '', text: `answer ${k + 1}` }));
  const went: number[] = [];
  const p = await draw(thread(idle, said(3)));
  const lay = (where: object, told = true) => p.lay('lys-thread', { clientHeight: 400, scrollTo(this: { scrollTop: number }, o: { top: number }) { went.push(o.top); this.scrollTop = o.top; }, ...where } as never, told);
  await lay({ scrollHeight: 900, scrollTop: 500 });
  went.length = 0;
  await lay({ scrollHeight: 1060 });
  assert.deepEqual(went.splice(0), [660], 'opened at its end, it is at its end once the sticker is there');
  await lay({ clientHeight: 300 });
  assert.deepEqual(went.splice(0), [760], 'and once a keyboard took of its height');
  await lay({ clientHeight: 400, scrollTop: 200 });
  went.length = 0;
  await lay({ scrollHeight: 1200 });
  assert.deepEqual(went.splice(0), [], 'read further up, it stays');
  await lay({ scrollTop: 800 });
  await p.fire('lys-thread', 'onScroll');
  await p.fire('lys-thread', 'onClick', { target: { closest: () => null } });
  await lay({ scrollHeight: 1300 });
  assert.deepEqual(went.splice(0), [900], 'a tap on plain words lets go of nothing');
  await p.fire('lys-thread', 'onClick', { target: { closest: (what: string) => (what.includes('summary') ? {} : null) } });
  await lay({ scrollHeight: 1400 });
  assert.deepEqual(went.splice(0), [], 'a note that was opened is read from its beginning');
  await lay({ scrollTop: 1000 });
  await p.fire('lys-thread', 'onScroll');
  await lay({ scrollHeight: 1500 });
  assert.deepEqual(went.splice(0), [1100], 'back at its end, it is held there again');
  // A long answer, whose sticker would otherwise take its first line out of sight.
  await lay({ scrollHeight: 2400 }, false);
  await p.show(thread(idle, said(4)));
  const [top] = went.splice(0);
  assert.ok(top < 1500, `its first line: ${top}`);
  await wait(1000);
  await lay({ scrollHeight: top + 400 + 60 });
  went.length = 0;
  await lay({ scrollHeight: top + 400 + 220 });
  assert.deepEqual(went.filter((to) => to !== top), []);
  await p.close();
});

test('it opens at the first line of her long answer and a picture above it comes: the page stays at that line, also where the browser itself has moved it along by then', async () => {
  const said: ThreadItem[] = [{ kind: 'you', id: 1, at: '', text: 'What did you find?' }, { kind: 'her', id: 2, at: '', text: 'A long report.' }];
  for (const itself of [true, false]) {
    let stands = 0;
    const view = (history: 'loading' | 'loaded') => thread(idle, history === 'loaded' ? said : [], history), p = await draw(view('loading'));
    // So little under its first line that who stands there is near the end once the picture is counted.
    await p.lay('lys-thread', { clientHeight: 400, scrollHeight: 1600, scrollTo(this: { scrollTop: number }, o: { top: number }) { stands = this.scrollTop = o.top; } } as never);
    await p.show(view('loaded'));
    const line = p.down('lys-her') - p.down('lys-thread') - 14;
    assert.equal(stands, line, 'its first line');
    await p.lay('lys-thread', { scrollHeight: line + 400 + 155 });
    assert.equal(stands, line);
    await p.lay('lys-her', { offsetTop: 160 }, false);
    if (itself) stands += 160;
    await p.lay('lys-thread', { scrollHeight: line + 160 + 400 + 155, scrollTop: stands });
    assert.equal(stands, line + 160, itself ? 'the browser went along' : 'the browser did not');
    await p.close();
  }
});

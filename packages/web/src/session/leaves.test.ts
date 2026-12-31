// Who is on their way up from the foot of a worker's conversation while Claude writes (UX.md, «What comes never takes away what is being read»), where that meets what this conversation has of its own:
// words that grow, an answer longer than what is shown of it, and a link that is cut. What it shares with hers: lysica/leaves.test.ts.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { cloneElement, createElement } from 'react';
import { wsManager } from '../data/index.ts';
import { answered, draw, frames, hub, hubSocket, newPage, wait, type Drawn } from '../page.testkit.ts';
import { Chat, useTalk } from './Chat.tsx';
import { box, did, event, goes, laid, long, minute, of, scrolled, scrolls, writing } from './chat.testkit.ts';
import { fleet, session } from './lost.testkit.ts';
import type { Turn } from './turns.ts';

beforeEach(() => newPage());
afterEach(() => wsManager.stop());

const says = (lines: number, more: object = {}): Turn => ({ kind: 'says', id: 10.001, at: '', text: writing('it begins', lines), live: true, ...more });
const at = (...turns: Turn[]) => of([long(8), { ...did, id: 9 }, ...turns]);
const grows = async (p: Drawn, ...turns: Turn[]) => { await p.show(at(...turns)); await laid(p); };
const end = (p: Drawn) => box(p).scrollHeight - box(p).clientHeight - box(p).scrollTop;
const isNew = (p: Drawn) => p.text('chat-new') !== null;
const pageUp = (p: Drawn) => p.fire('chat', 'onKeyDown', { key: 'PageUp', target: { closest: () => null } });
const nudge = (p: Drawn) => p.fire('chat', 'onWheel', { deltaX: 0, deltaY: -20, ctrlKey: false });
/** The browser has scrolled there by now, and tells so. */
const moves = async (p: Drawn, top: number) => { await p.lay('chat', { scrollTop: top } as never, false); await scrolled(p); await frames(1); };
/** At the foot of what is written, in a view of 100. */
async function foot(first: Turn = says(12)): Promise<Drawn> {
  const p = await draw(at(first));
  await p.lay('chat', scrolls(100));
  await wait(1000);
  await goes(p, box(p).scrollHeight - 100);
  return p;
}

/** The same with a hub, at its end, and what cuts and gives back the link to it. */
async function linked() {
  const socket = hubSocket(), busy = session({ state: 'busy' }), log = [event(1, 'hook.UserPromptSubmit', { prompt: 'go' }), event(2, 'hook.Stop', { lastMessage: writing('the last one', 24) }), event(3, 'hook.UserPromptSubmit', { prompt: 'on' })];
  const Page = () => createElement(Chat, { s: busy, online: true, talk: useTalk(busy, true), drawn: true, onAsked: () => undefined });
  await wait(10);
  wsManager.start();
  hub.set('/api/sessions/s/events', () => ({ events: [...log] }));
  await socket.opens(fleet(busy, []));
  await socket.says({ t: 'pong' });
  const p = await draw(createElement(Page));
  await answered();
  await p.lay('chat', scrolls(100));
  await wait(1000);
  await goes(p, box(p).scrollHeight - 100);
  const back = async () => { await wait(1100); await socket.opens(fleet(busy, [])); await socket.says({ t: 'pong' }); await answered(); };
  return { p, log, socket, back };
}

test('PageUp at the foot of what Claude writes, and more of it is there before the browser has begun, or while it still scrolls near the foot: it goes on up, with «New» at once, and nothing that comes later takes them back', async () => {
  for (const begun of [false, true]) {
    const p = await foot(), from = box(p).scrollTop;
    await pageUp(p);
    if (begun) for (const up of [2, 15, 40]) await moves(p, from - up);
    await grows(p, says(14));
    assert.deepEqual([box(p).scrollTop, isNew(p)], [from - (begun ? 40 : 0), true]);
    for (const up of [90, 200]) { await moves(p, from - up); await grows(p, says(begun ? 15 : 16)); }
    await frames(20);
    await grows(p, says(20));
    assert.deepEqual([box(p).scrollTop, isNew(p)], [from - 200, true]);
    await p.close();
  }
});

test('a nudge up at the foot while more is written: at rest they are at the foot again and follow, and nothing is new', async () => {
  const p = await foot(), from = box(p).scrollTop;
  await nudge(p);
  for (const [n, up] of [5, 12, 20].entries()) { await moves(p, from - up); await grows(p, says(15 + 3 * n)); }
  await frames(20);
  await wait(1000);
  await frames(40);
  assert.deepEqual([end(p), isNew(p)], [0, false]);
  await grows(p, says(30));
  assert.deepEqual([end(p), isNew(p)], [0, false]);
  await p.close();
});

test('an answer longer than what is shown of it is there whole as they nudge it up where it stopped, or as a finger rests on it: they stay there, also after a look away', async () => {
  const shown = `${'x'.repeat(4100)}\n\n${writing('it begins', 12)}`;
  const done = (rest: number) => at({ kind: 'answer', id: 10.001, at: '', text: `${shown}\n\n${writing('it goes on', rest)}`, cut: false });
  // Whole with the end of the turn, or a moment after it.
  for (const rest of [24, 1]) for (const late of [false, true]) for (const by of ['wheel', 'finger', 'finger after']) {
    const p = await foot(), what = `${by}, ${rest}${late ? ', late' : ''}`;
    let whole = done(rest);
    await grows(p, says(0, { text: shown, cut: true }));
    if (late) await grows(p, { kind: 'answer', id: 10.001, at: '', text: shown, cut: true });
    await wait(1000);
    assert.equal(end(p), 0, 'they followed it to where it stops');
    if (by === 'wheel') { await nudge(p); await moves(p, box(p).scrollTop - 20); } else if (by === 'finger') await p.fire('chat', 'onTouchMove', {});
    const top = box(p).scrollTop;
    await p.show(whole);
    await laid(p);
    if (by === 'finger after') { await p.fire('chat', 'onTouchMove', {}); await p.show(whole = done(rest + 2)); await laid(p); }
    await frames(20);
    assert.deepEqual([box(p).scrollTop, isNew(p)], [top, true], what);
    for (const drawn of [false, true]) await p.show(cloneElement(whole, { drawn }));
    assert.deepEqual([box(p).scrollTop, isNew(p)], [top, true], `${what}, after a look away`);
    await p.close();
  }
});

test('the link is cut as the browser still scrolls up for a key of theirs: once it is back they are where that took them, with «New» to what was finished meanwhile', async () => {
  const { p, log, socket, back } = await linked();
  const from = box(p).scrollTop;
  await pageUp(p);
  await moves(p, from - 10);
  await socket.gone();
  for (const up of [60, 200]) await moves(p, from - up);
  log.push(event(40, 'hook.Stop', { lastMessage: writing('it begins', 24), said: { id: 'm', at: minute(20) } }));
  await back();
  assert.deepEqual([box(p).scrollTop, isNew(p)], [from - 200, true]);
  await p.close();
});

test('a finger rests on the foot while the link is cut, and what is there gets higher: nothing is followed until the link is back', async () => {
  const { p, socket } = await linked(), from = box(p).scrollTop;
  await socket.gone();
  await p.fire('chat', 'onTouchMove', {});
  await p.lay('chat', { scrollHeight: box(p).scrollHeight + 100 } as never);
  await frames(20);
  assert.equal(box(p).scrollTop, from);
  await p.close();
});

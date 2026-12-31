// Who is on their way out of the end of a conversation is no more at it (UX.md, «What comes never takes away what is being read»; useReading of reading.tsx): a browser scrolls over many frames, after a key above all,
// and what comes meanwhile finds them still near it. Only by the reader's own hand: a page cannot tell another move of the browser's from theirs. A key that scrolls nothing is nobody's way anywhere. A worker's: session/leaves.test.ts. In a browser, by its own keys: conversation.spec.ts.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { SessionInfo } from '@fleet/protocol';
import { draw, frames, newPage, wait } from '../page.testkit.ts';
import type { ThreadItem } from './chat.ts';
import type { HistoryLoad } from './her.ts';
import { Thread } from './Thread.tsx';

const idle = { id: 'l', state: 'idle', createdAt: '2026-01-01T00:00:00Z', pendingPermission: null } as unknown as SessionInfo;
const said = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, k): ThreadItem => ({ kind: 'her', id: from + k, at: '', text: `answer ${from + k}` }));
const view = (items: ThreadItem[], history: HistoryLoad = 'loaded', unread: number[] = [], folded = false) =>
  createElement(Thread, { items, pending: [], session: idle, history, manifest: null, onRetry: () => undefined, onResend: () => undefined, unread, opensAt: unread[0] ?? null, watched: items.map((i) => i.id), onSight: () => undefined, folded });
/** A key, on the conversation itself or on a button, a link or a field in it. */
const key = (key: string, more: object = {}, on: 'div' | 'button' | 'a' | 'input' = 'div') => ({ key, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, defaultPrevented: false, target: { closest: (what: string) => (what.split(', ').includes(on) ? {} : null) }, ...more });
const wheel = (deltaY: number, more: object = {}) => ({ deltaX: 0, deltaY, ctrlKey: false, ...more });
/** A press on plain words, or on what opens a note. */
const on = (opens: boolean) => ({ target: { closest: () => (opens ? {} : null) } });
beforeEach(() => newPage());

/** Her conversation at its end, at rest: 5 answers in a view of 400 over 5000. A smooth move of the page's own goes nowhere by itself, as while a browser has yet to begin it. */
async function atItsEnd() {
  const went: string[] = [], came = said(1, 5), p = await draw(view([...came]));
  await p.lay('lys-thread', { clientHeight: 400, scrollHeight: 5000, scrollTop: 4600, scrollTo(this: { scrollTop: number }, o: { top: number; behavior: string }) { went.push(o.behavior); if (o.behavior === 'instant') this.scrollTop = o.top; } } as never);
  await wait(1000);
  await frames(20);
  went.length = 0;
  let height = 5000;
  const box = () => p.node('lys-thread') as unknown as { scrollTop: number };
  return {
    p, went, top: () => box().scrollTop,
    /** The browser has scrolled that far by now, and tells so. */
    scrolls: async (top: number) => { await p.lay('lys-thread', { scrollTop: top }, false); await p.fire('lys-thread', 'onScroll'); await frames(1); },
    height: () => height,
    folds: (folded: boolean) => p.show(view([...came], 'loaded', [], folded)),
    /** What is there already is written on, at its end. */
    grows: async (by: number) => { await p.lay('lys-thread', { scrollHeight: height += by }); },
    /** Something comes at the end that is no answer: a page that follows goes to the end for it. */
    says: async () => { await p.lay('lys-thread', { scrollHeight: height += 200 }, false); came.push({ kind: 'error', id: came.length + 1, at: '', text: 'Her turn stopped' }); await p.show(view([...came])); },
  };
}

const HANDS: [string, string, object][] = [
  ['PageUp', 'onKeyDown', key('PageUp')], ['Home', 'onKeyDown', key('Home')], ['ArrowUp', 'onKeyDown', key('ArrowUp')], ['Shift and Space', 'onKeyDown', key(' ', { shiftKey: true })],
  ['Cmd and ArrowUp', 'onKeyDown', key('ArrowUp', { metaKey: true })], ['Alt and ArrowUp', 'onKeyDown', key('ArrowUp', { altKey: true })], ['Ctrl and Home', 'onKeyDown', key('Home', { ctrlKey: true })],
  ['PageUp on a button', 'onKeyDown', key('PageUp', {}, 'button')], ['Home on a link', 'onKeyDown', key('Home', {}, 'a')], ['the wheel', 'onWheel', wheel(-100)], ['a finger', 'onTouchMove', {}],
];
for (const [how, event, given] of HANDS) for (const begun of [true, false]) {
  test(`${how} at its end, and something comes ${begun ? 'while the browser still scrolls near it' : 'before the browser has begun'}: nothing takes the scroll from them, «New» says it came, and the next moves them no more`, async () => {
    const { p, went, top, scrolls, says } = await atItsEnd();
    await p.fire('lys-thread', event, given);
    if (begun) for (const to of [4599, 4590, 4570]) await scrolls(to);
    await says();
    assert.deepEqual([went, top()], [[], begun ? 4570 : 4600]);
    assert.equal(p.text('lys-new')?.trim(), 'New');
    for (const to of [4400, 4200]) await scrolls(to);
    await frames(20);
    await says();
    assert.deepEqual([went, top()], [[], 4200]);
    assert.equal(p.text('lys-new')?.trim(), 'New');
    await p.close();
  });
}

test('who came to rest near its end, or turned back to it, is at its end again: it follows what comes, and what came while they scrolled', async () => {
  for (const back of [false, true]) for (const meanwhile of [false, true]) {
    const { p, went, scrolls, says } = await atItsEnd();
    await p.fire('lys-thread', 'onKeyDown', key('ArrowUp'));
    for (const to of [4590, 4560]) await scrolls(to);
    if (back) await scrolls(4600);
    if (meanwhile) await says();
    assert.deepEqual(went, [], 'not while they scroll');
    await frames(20);
    assert.equal(went.splice(0).length, meanwhile ? 1 : 0, 'at rest only for what came');
    await says();
    assert.deepEqual(went, ['smooth'], back ? 'turned back' : 'at rest 40 px above it');
    await p.close();
    newPage();
  }
});

// (Guards of what a page has to keep doing. Here the test says where the browser is, so a page that follows at once, as a browser lets it, is red in the fast ones too: that is no fault of such a page.)
for (const clicked of [false, true]) for (const writes of ['fast', 'slowly']) {
  test(`a nudge of the wheel while Claude writes ${writes}${clicked ? ', after a click in it' : ''}: it goes on following once that is at rest, by how far the reader went and not by what was written since`, async () => {
    const { p, top, scrolls, grows, height } = await atItsEnd();
    if (clicked) await p.fire('lys-thread', 'onClick', on(false));
    await p.fire('lys-thread', 'onWheel', wheel(-20));
    for (const to of [4595, 4585, 4580]) { await scrolls(to); if (writes === 'fast') await grows(48); }
    for (let n = 0; n < 12; n++) { await frames(1); if (writes === 'fast' && n % 6 === 0) await grows(48); }
    if (writes === 'slowly') assert.equal(top(), 4580, 'with nothing written it stays where they put it');
    await grows(48);
    assert.equal(top(), height() - 400);
    await p.close();
  });
}

for (const what of ['what is written on', 'a line that comes as they are back']) {
  test(`who goes up and comes straight back to the end follows again: ${what}`, async () => {
    const { p, top, scrolls, grows, says, height, went } = await atItsEnd(), writes = what === 'what is written on';
    await p.fire('lys-thread', 'onWheel', wheel(-20));
    for (const to of [4560, 4520, 4480]) { await scrolls(to); if (writes) await grows(48); }
    await p.fire('lys-thread', 'onWheel', wheel(20));
    for (const to of [4520, 4560, 4590]) { await scrolls(to); if (writes) await grows(48); }
    if (!writes) await says();
    await frames(20);
    if (!writes) assert.equal(went.length, 1);
    else { await grows(48); assert.equal(top(), height() - 400); }
    await p.close();
  });
}

test('a note opened right after a nudge up is read from its beginning: it takes nobody to the end as it grows', async () => {
  const { p, top, scrolls, grows } = await atItsEnd();
  await p.fire('lys-thread', 'onWheel', wheel(-20));
  await scrolls(4580);
  await p.fire('lys-thread', 'onClick', on(true));
  await grows(400);
  await frames(20);
  assert.equal(top(), 4580);
  await p.close();
});

test('folded to her line right after a nudge up, it is at its end once it is drawn again; after a way up, where it was left', async () => {
  for (const [to, end] of [[4580, true], [4300, false]] as const) {
    const { p, top, scrolls, grows, folds, height } = await atItsEnd();
    await p.fire('lys-thread', 'onWheel', wheel(-20));
    await scrolls(to);
    await folds(true);
    await grows(316);
    await folds(false);
    assert.equal(top(), end ? height() - 400 : to);
    await p.close();
    newPage();
  }
});

test('a picture that loads in sight, above the last line, during a nudge up is nobody\'s way: it is at its end again once that is at rest', async () => {
  const { p, top, scrolls, grows, height } = await atItsEnd();
  type At = { offsetTop: number; clientHeight: number; attributes: Record<string, string>; all: () => At[] };
  const thread = p.node('lys-thread') as unknown as At, lines = thread.all().filter((n) => n.attributes['data-testid'] === 'lys-her');
  assert.equal(lines.length, 5);
  // All in view, one under the other.
  const down = thread.offsetTop + 4610 - lines[0]!.offsetTop;
  for (const e of lines) { e.clientHeight = 75; e.offsetTop = down; }
  assert.deepEqual(lines.map((e) => e.offsetTop - thread.offsetTop), [4610, 4685, 4760, 4835, 4910]);
  await p.fire('lys-thread', 'onWheel', wheel(-20));
  await scrolls(4590);
  lines[2]!.clientHeight += 200;
  await grows(200);
  await scrolls(4580);
  await frames(20);
  assert.equal(top(), height() - 400);
  await p.close();
});

for (const [what, pressed] of [['Cmd and ArrowUp', key('ArrowUp', { metaKey: true })], ['Ctrl and Home', key('Home', { ctrlKey: true })], ['Tab, to a button further up', key('Tab')]] as const) {
  test(`${what} while the page itself is on its way to what came ends that way: they stay where it took them, and «New» says what comes next`, async () => {
    const { p, went, top, scrolls, says } = await atItsEnd();
    await says();
    await scrolls(4650);
    await p.fire('lys-thread', 'onKeyDown', pressed);
    await scrolls(2590);
    went.length = 0;
    await says();
    await frames(40);
    assert.deepEqual([went, top(), p.text('lys-new')?.trim()], [[], 2590, 'New']);
    await p.close();
  });
}

test('a modifier alone while the page is on its way ends nothing: it goes on to what comes next', async () => {
  const { p, went, scrolls, says } = await atItsEnd();
  await says();
  await scrolls(4650);
  await p.fire('lys-thread', 'onKeyDown', key('Meta', { metaKey: true }));
  await says();
  assert.deepEqual(went, ['smooth', 'smooth']);
  await p.close();
});

test('a picture that comes above while the page itself is on its way moves the browser along, and is no hand of the reader\'s: the page still gets to what came', async () => {
  const { p, went, top, scrolls, says } = await atItsEnd();
  await says();
  await scrolls(4700);
  await p.lay('lys-thread', { scrollHeight: 5500, scrollTop: 5000 }, false); // the browser holds what is in view, and draws once before it tells of the growth
  await frames(1);
  await p.lay('lys-thread', {});
  assert.deepEqual(went, ['smooth', 'smooth'], 'it sets out for where the end is now');
  await wait(1000);
  await frames(40);
  assert.equal(top(), 5100);
  await p.close();
});

test('a wheel that goes sideways, or zooms, is no way up: it follows what comes', async () => {
  for (const event of [wheel(-1, { deltaX: 30 }), wheel(-1, { deltaX: -30 }), wheel(-100, { ctrlKey: true }), wheel(100)]) {
    const { p, went, says } = await atItsEnd();
    await p.fire('lys-thread', 'onWheel', event);
    await says();
    assert.deepEqual(went, ['smooth'], JSON.stringify(event));
    await p.close();
    newPage();
  }
});

const NOTHING: [string, object][] = [
  ['a modifier alone', key('Shift', { shiftKey: true })], ['a letter', key('a')], ['Tab', key('Tab')], ['Space on a button', key(' ', {}, 'button')], ['Enter on a button', key('Enter', {}, 'button')],
  ['a key that something else took', key('PageUp', { defaultPrevented: true })], ['Ctrl and PageUp, which is another tab', key('PageUp', { ctrlKey: true })], ['PageUp in a field', key('PageUp', {}, 'input')],
];
test('a key that scrolls nothing changes nothing at its end: it follows what comes, also after End, PageDown and Space, which have nowhere to go there', async () => {
  for (const [what, pressed] of [...NOTHING, ...['End', 'PageDown', 'ArrowDown', ' '].map((k): [string, object] => [`«${k}»`, key(k)])]) {
    const { p, went, says } = await atItsEnd();
    await p.fire('lys-thread', 'onKeyDown', pressed);
    await says();
    assert.deepEqual(went, ['smooth'], what);
    await p.close();
    newPage();
  }
});

test('her conversation still opens at what is unread after a key that scrolls nothing, and no more after one that does', async () => {
  for (const [what, pressed, opens] of [...NOTHING.map(([w, k]) => [w, k, true] as const), ['End at its end', key('End'), true] as const, ['PageUp', key('PageUp'), false] as const]) {
    const p = await draw(view(said(10, 20), 'loading')), box = () => p.node('lys-thread') as unknown as { scrollTop: number; scrollHeight: number };
    await p.lay('lys-thread', { clientHeight: 200, scrollTo(this: { scrollTop: number }, o: { top: number }) { this.scrollTop = o.top; } } as never);
    await wait(1000);
    const was = box().scrollTop;
    assert.equal(was, box().scrollHeight - 200, 'it opened at its end');
    await p.fire('lys-thread', 'onKeyDown', pressed);
    await p.show(view(said(10, 20), 'loading', [12]));
    assert.equal(box().scrollTop < was, opens, what);
    await p.close();
    newPage();
  }
});

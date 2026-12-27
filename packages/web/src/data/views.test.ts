// Who watches a session's browser (W-2): the hub hears of the first and of the last, and again on each new socket; of
// the pictures the newest wins, and one for a session nobody watches goes nowhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BrowserToHub, ViewFrame } from '@fleet/protocol';
import { encodeTermFrame, encodeViewFrame } from '@fleet/protocol/browser';
import { ViewChannel, type ViewShown, type ViewWatcher } from './views.ts';

const picture = (sessionId: string, seq: number): Uint8Array => encodeViewFrame({ sessionId, seq, width: 1280, height: 800, jpeg: new Uint8Array([0xff, 0xd8, seq]) });

function channel(open = true) {
  const sent: BrowserToHub[] = [], at = { open };
  return { sent, at, views: new ViewChannel((m) => { if (at.open) sent.push(m); return at.open; }) };
}
function watcher() {
  const got = { frames: [] as ViewFrame[], shown: [] as ViewShown[], errors: [] as Array<string | null> };
  const w: ViewWatcher = { onFrame: (f) => got.frames.push(f), onState: (s) => got.shown.push(s), onError: (e) => got.errors.push(e) };
  return { got, w };
}

test('the hub is told when the first watcher of a session begins and when the last has left, and not in between', () => {
  const { views, sent } = channel(), a = watcher(), b = watcher();
  const leaveA = views.watch('s1', a.w), leaveB = views.watch('s1', b.w);
  assert.deepEqual(sent, [{ t: 'view.attach', sessionId: 's1' }], 'two watch it, the hub hears of one');
  assert.equal(views.watchers('s1'), 2);
  leaveA();
  leaveA(); // a view that is taken down twice leaves once
  assert.equal(sent.length, 1, 'somebody still watches');
  leaveB();
  assert.deepEqual(sent.at(-1), { t: 'view.detach', sessionId: 's1' });
  assert.equal(sent.length, 2);
  assert.equal(views.watchers('s1'), 0);
  // Watched again, it begins anew; a watcher of before that leaves late takes nothing from it.
  const again = views.watch('s1', a.w);
  leaveB();
  assert.equal(views.watchers('s1'), 1);
  assert.deepEqual(sent.at(-1), { t: 'view.attach', sessionId: 's1' });
  again();
});

test('a new socket is told of every session that is watched, and its pictures are counted from the start', () => {
  const { views, sent, at } = channel(), a = watcher();
  views.watch('s1', a.w);
  views.watch('s2', watcher().w);
  views.frame(picture('s1', 41));
  at.open = false; // the socket died: nothing is said into it
  sent.length = 0;
  at.open = true;
  views.opened();
  assert.deepEqual(sent, [{ t: 'view.attach', sessionId: 's1' }, { t: 'view.attach', sessionId: 's2' }]);
  assert.equal(views.frame(picture('s1', 0)), true, 'the new watch counts from the start');
  assert.deepEqual(a.got.frames.map((f) => f.seq), [41, 0]);
});

test('the newest picture wins: one that comes late is dropped, and one that was left out is not waited for', () => {
  const { views } = channel(), a = watcher();
  views.watch('s1', a.w);
  for (const seq of [1, 2, 5, 4, 5, 9]) views.frame(picture('s1', seq));
  assert.deepEqual(a.got.frames.map((f) => f.seq), [1, 2, 5, 9]);
  // Who begins to watch later sees what is there at once, without a new picture.
  const b = watcher();
  views.watch('s1', b.w);
  assert.deepEqual(b.got.frames.map((f) => f.seq), [9]);
});

test('a picture for a session nobody watches here, and a frame that is no picture, go nowhere', () => {
  const { views } = channel(), a = watcher();
  const leave = views.watch('s1', a.w);
  assert.equal(views.frame(picture('s2', 1)), false);
  assert.equal(views.frame(encodeTermFrame({ sessionId: 's1', seq: 1, data: 'ls\r\n' })), false);
  assert.equal(views.frame(new Uint8Array([2, 200, 1])), false, 'a frame cut short');
  assert.deepEqual(a.got.frames, []);
  leave();
  assert.equal(views.frame(picture('s1', 1)), false, 'left: its pictures are no longer for this page');
});

test('what the hub says of a watched browser reaches every watcher; a browser that closed and opens again starts its pictures anew', () => {
  const { views } = channel(), a = watcher();
  views.watch('s1', a.w);
  views.said({ t: 'view.state', sessionId: 's1', open: true, url: 'https://example.com/a', title: 'Example', tabs: 2 });
  views.said({ t: 'view.state', sessionId: 's2', open: true });
  assert.deepEqual(a.got.shown, [{ open: true, url: 'https://example.com/a', title: 'Example', tabs: 2 }]);
  views.frame(picture('s1', 7));
  views.said({ t: 'view.state', sessionId: 's1', open: false });
  views.frame(picture('s1', 1));
  assert.deepEqual(a.got.frames.map((f) => f.seq), [7, 1]);
});

test('why a browser cannot be watched is told, is over with the next picture or word of it, and «Try again» asks the hub again', () => {
  const { views, sent } = channel(), a = watcher();
  views.watch('s1', a.w);
  views.said({ t: 'view.error', sessionId: 's1', message: 'Its computer runs an older Fleet' });
  const late = watcher();
  views.watch('s1', late.w);
  assert.deepEqual(late.got.errors, ['Its computer runs an older Fleet'], 'who comes later is told too');
  views.again('s1');
  assert.deepEqual(sent.at(-1), { t: 'view.attach', sessionId: 's1' });
  assert.deepEqual(a.got.errors, ['Its computer runs an older Fleet', null]);
  views.said({ t: 'view.error', sessionId: 's1', message: 'no' });
  views.frame(picture('s1', 1));
  assert.equal(a.got.errors.at(-1), null);
});

test('a browser that could not be watched counts its pictures from the start once it can: its computer may have started again while its link was down', () => {
  const sent: BrowserToHub[] = [];
  const ch = new ViewChannel((m) => { sent.push(m); return true; });
  const seqs: number[] = [];
  ch.watch('s1', { onFrame: (f) => seqs.push(f.seq), onState: () => undefined, onError: () => undefined });
  ch.frame(encodeViewFrame({ sessionId: 's1', seq: 40, width: 1, height: 1, jpeg: new Uint8Array([1]) }));
  ch.said({ t: 'view.error', sessionId: 's1', message: 'Its computer is not connected. The picture comes back when it is.' });
  // The node that started again numbers from one: without the reset every picture below 41 would be dropped.
  assert.equal(ch.frame(encodeViewFrame({ sessionId: 's1', seq: 1, width: 1, height: 1, jpeg: new Uint8Array([1]) })), true);
  assert.deepEqual(seqs, [40, 1]);
});

test('the owner\'s hand goes to a session that is watched, and says so when it went nowhere', () => {
  const { views, sent, at } = channel();
  assert.equal(views.input('s1', { k: 'key', down: true, key: 'a' }), false, 'nobody watches it');
  views.watch('s1', watcher().w);
  assert.equal(views.input('s1', { k: 'down', x: 0.5, y: 0.25, button: 0 }), true);
  assert.deepEqual(sent.at(-1), { t: 'view.input', sessionId: 's1', ev: { k: 'down', x: 0.5, y: 0.25, button: 0 } });
  at.open = false;
  assert.equal(views.input('s1', { k: 'text', text: 'hello' }), false);
});

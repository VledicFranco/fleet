// A session's browser under a finger (W-2 AC-3), on a page without a browser: a tap clicks, a drag scrolls, a line under
// the picture types, and the picture is made larger in its place, of which the watched page hears nothing.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import { views } from '../data/index.ts';
import { answered, draw, frames, happens, hub, newPage } from '../page.testkit.ts';
import { BROWSING, fleetOf, HOLD, key, laidOut, Page, picture, pointer, session, socketOf } from './view.testkit.ts';

beforeEach(newPage);

test('W-2 AC-3: under a finger a tap is a click and a drag scrolls, and a line under the picture types into the page', async () => {
  const { socket, inputs, stop } = socketOf();
  hub.set(HOLD, (body) => ({ held: body.on }));
  const back = onAPhone();
  await socket.opens(fleetOf(session(BROWSING)));
  const p = await draw(createElement(Page));
  try {
    await laidOut(p);
    await act(async () => { views.frame(picture(1)); });
    assert.equal(p.text('view-type'), null, 'no line before it is held');
    await p.tap('view-take-over'); await answered();
    const finger = (x: number, y: number) => pointer(x, y, { pointerType: 'touch' });
    await p.fire('view-canvas', 'onPointerDown', finger(320, 100));
    await p.fire('view-canvas', 'onPointerUp', finger(320, 100));
    assert.deepEqual(inputs(), [{ k: 'move', x: 0.5, y: 0.25 }, { k: 'down', x: 0.5, y: 0.25, button: 0 }, { k: 'up', x: 0.5, y: 0.25, button: 0 }]);
    await p.fire('view-canvas', 'onPointerDown', finger(320, 300));
    await p.fire('view-canvas', 'onPointerMove', finger(320, 250));
    await p.fire('view-canvas', 'onPointerUp', finger(320, 250));
    await frames(1);
    // The picture is half the page's width: 50 px of the finger are 100 of the page.
    assert.deepEqual(inputs().slice(3), [{ k: 'wheel', x: 0.5, y: 0.75, dx: 0, dy: 100 }]);
    await p.fire('view-type', 'onChange', { target: { value: 'two words' } });
    await p.tap('view-enter');
    assert.deepEqual(inputs().slice(4), [{ k: 'text', text: 'two words' }, { k: 'key', down: true, key: 'Enter' }, { k: 'key', down: false, key: 'Enter' }]);
    assert.equal(p.props('view-type').value, '');
  } finally { back(); await p.close(); await answered(); stop(); }
});

/** A phone: a finger for a pointer. Gives back what puts the page's own answer in its place again. */
function onAPhone(): () => void {
  const was = globalThis.matchMedia;
  globalThis.matchMedia = ((q: string) => ({ matches: q === '(pointer: coarse)', addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof matchMedia;
  return () => { globalThis.matchMedia = was; };
}
/** The box the picture is drawn in when it stands `z` times as large, moved by `x` and `y` of its place: 640 by 400 at the page's top left. */
const drawnAt = (z: number, x: number, y: number) => ({ left: 640 * x, top: 400 * y, width: 640 * z, height: 400 * z });
const OWN = drawnAt(1, 0, 0);
/** A finger on the picture as the page draws it now. The browser calls the first on the screen the first of its touch: here finger 1, unless `more` says otherwise. */
const finger = (id: number, x: number, y: number, box = OWN, more: object = {}) =>
  pointer(x, y, { pointerType: 'touch', pointerId: id, isPrimary: id === 1, currentTarget: { getBoundingClientRect: () => box, setPointerCapture: () => undefined }, ...more });
const FIRST = { isPrimary: true }, NOT_FIRST = { isPrimary: false };
/** What the picture listens to by itself, beside what React hands it: this page's elements keep none of it, so the test does. */
async function listening(p: { lay: (id: string, where: object, told?: boolean) => Promise<void> }) {
  const heard = new Map<string, { fn: (e: object) => void; how: unknown }>();
  await p.lay('view-canvas', { addEventListener: (what: string, fn: (e: object) => void, how?: unknown) => { heard.set(what, { fn, how }); }, removeEventListener: (what: string) => { heard.delete(what); } }, false);
  /** A finger moves on the picture: whether the page took the move for itself (`still`: one the browser no longer lets it take). */
  const taken = (still = true) => { let n = 0; heard.get('touchmove')?.fn({ cancelable: still, preventDefault: () => { n++; } }); return n; };
  return { heard, taken };
}

test('W-2 AC-3: on a phone the picture is made larger in its place by its button or by two fingers while the owner only looks, and the watched page hears nothing of it; one finger moves the larger picture, no further than its edge, but up past its lower one by the room its button takes there', async () => {
  const { socket, inputs, stop } = socketOf();
  const back = onAPhone();
  await socket.opens(fleetOf(session(BROWSING)));
  const p = await draw(createElement(Page));
  const stands = () => (p.props('view-canvas').style as { transform?: string } | undefined)?.transform ?? null;
  const on = (what: 'Down' | 'Move' | 'Up' | 'Cancel', ...f: Parameters<typeof finger>) => p.fire('view-canvas', `onPointer${what}`, finger(...f));
  let focused = 0;
  try {
    await laidOut(p);
    await p.lay('view-stage', { focus: () => { focused++; } } as object, false);
    const { heard, taken } = await listening(p);
    assert.equal(p.text('view-zoom'), null, 'nothing to make larger before a picture came');
    await act(async () => { views.frame(picture(1)); });
    assert.equal(p.text('view-zoom'), 'Zoom');
    assert.equal(p.props('view-zoom')['aria-label'], 'Zoom: make the page larger', 'its name begins with the word it shows, for who says that word to press it');
    assert.equal(p.props('view-zoom').onKeyDown, undefined, 'while the owner looks, a key on it is the page\'s that holds the view: Esc closes it');
    assert.equal(stands(), null);
    // Its own size: a finger on it is the page's to scroll past it, and moves nothing; nor does it take the keys.
    await on('Down', 1, 320, 200); await on('Move', 1, 400, 200); await on('Up', 1, 400, 200);
    assert.equal(stands(), null);
    assert.equal(focused, 0);
    assert.equal(taken(), 0, 'and its moves are the browser\'s, which scrolls Fleet\'s page with them');

    // The button: larger around its middle, and its place cuts it.
    await p.tap('view-zoom');
    assert.equal(stands(), 'translate(-75%, -75%) scale(2.5)');
    assert.deepEqual([p.text('view-zoom'), p.props('view-zoom')['aria-label'], p.props('view-zoom')['aria-pressed']], ['Fit', 'Fit: show the whole page again', undefined], 'its name says what it does next, once');
    assert.equal(p.props('view-place')['data-zoomed'], true);
    // A finger's moves on the larger picture are the page's own, said so that the browser hears it before it acts: it
    // follows them with no fling of its own, which would swallow the tap that comes next.
    assert.deepEqual([taken(), heard.get('touchmove')?.how], [1, { passive: false }]);
    assert.equal(taken(false), 0, 'one the browser no longer lets it take is left alone');
    // One finger moves it as far as the finger goes, each way (80 px of a place 640 wide, 50 of one 400 high), and on from where it is by then.
    let drawn = drawnAt(2.5, -0.75, -0.75);
    await on('Down', 1, 320, 200, drawn); await on('Move', 1, 400, 250, drawn);
    assert.equal(stands(), 'translate(-62.5%, -62.5%) scale(2.5)');
    drawn = drawnAt(2.5, -0.625, -0.625);
    await on('Move', 1, 440, 275, drawn);
    assert.equal(stands(), 'translate(-56.25%, -56.25%) scale(2.5)');
    drawn = drawnAt(2.5, -0.5625, -0.5625);
    // A finger the browser took away (a call, a scroll of its own) moves nothing after.
    await on('Cancel', 1, 440, 275, drawn); await on('Move', 1, 500, 200, drawn);
    assert.equal(stands(), 'translate(-56.25%, -56.25%) scale(2.5)');
    // No further than its edges.
    await on('Down', 1, 320, 200, drawn); await on('Move', 1, 4000, 4000, drawn); await on('Up', 1, 4000, 4000);
    assert.equal(stands(), 'translate(0%, 0%) scale(2.5)');
    // (This page lays nothing out: the test says where the picture's place is, and its button. One that lay under the picture would give it no room.)
    await p.lay('view-place', { getBoundingClientRect: () => ({ top: 0, bottom: 400, height: 400 }) } as object, false);
    await p.lay('view-zoom', { getBoundingClientRect: () => ({ top: 400 }) } as object, false);
    drawn = drawnAt(2.5, 0, 0);
    await on('Down', 1, 320, 200, drawn); await on('Move', 1, -4000, -4000, drawn); await on('Up', 1, -4000, -4000);
    assert.equal(stands(), 'translate(-150%, -150%) scale(2.5)');
    // Its button lies over its lower right corner: by the room that takes (50 px of a place 400 high) the picture comes up
    // past its lower edge, so that nothing of the page stays under the button.
    await p.lay('view-zoom', { getBoundingClientRect: () => ({ top: 350 }) } as object, false);
    drawn = drawnAt(2.5, -1.5, -1.5);
    await on('Down', 1, 320, 200, drawn); await on('Move', 1, -4000, -4000, drawn); await on('Up', 1, -4000, -4000);
    assert.equal(stands(), 'translate(-150%, -162.5%) scale(2.5)');
    await p.tap('view-zoom');
    assert.equal(stands(), null);
    assert.equal(p.props('view-place')['data-zoomed'], undefined);
    assert.equal(taken(), 0, 'its own size again: the browser\'s again');

    // Two fingers: twice as far apart, their middle a quarter of its place to the right.
    await on('Down', 1, 160, 200); await on('Down', 2, 480, 200); await on('Move', 2, 800, 200);
    assert.equal(stands(), 'translate(-25%, -50%) scale(2)');
    const twice = drawnAt(2, -0.25, -0.5);
    // A third finger is none: it would throw the picture across its place.
    await on('Down', 3, 300, 300, twice); await on('Move', 3, 301, 300, twice); await on('Up', 3, 301, 300, twice);
    assert.equal(stands(), 'translate(-25%, -50%) scale(2)');
    // Nor is the one that stays when the other is up: it would jump.
    await on('Up', 2, 800, 200, twice); await on('Move', 1, 300, 320, twice); await on('Up', 1, 300, 320, twice);
    assert.equal(stands(), 'translate(-25%, -50%) scale(2)');
    // Two fingers on the larger picture hold it where it stands, by the box it is drawn in, and spread it from there, to four times at most.
    // One the browser took away is none of the two: the one that stays and the next are.
    await on('Down', 1, 160, 200, twice); await on('Down', 2, 480, 200, twice); await on('Cancel', 2, 480, 200, twice);
    await on('Down', 3, 480, 200, twice, NOT_FIRST); await on('Move', 3, 480, 200, twice);
    assert.equal(stands(), 'translate(-25%, -50%) scale(2)', 'held, not thrown');
    await on('Move', 3, 1120, 200, twice);
    assert.equal(stands(), 'translate(-50%, -150%) scale(4)');
    // They too pull it up past its lower edge by the button's room, and no further.
    const most = drawnAt(4, -0.5, -1.5);
    await on('Move', 3, 1120, -7800, most);
    assert.equal(stands(), 'translate(-50%, -312.5%) scale(4)');
    await on('Up', 3, 1120, -7800, drawnAt(4, -0.5, -3.125)); await on('Up', 1, 160, 200, drawnAt(4, -0.5, -3.125));

    // Another browser in this view (the session works in another's from now on): its whole page.
    await socket.says({ t: 'session', session: session({ ...BROWSING, browser: { profile: null, join: 's9' } }) });
    assert.equal(stands(), null);
    assert.equal(focused, 0, 'none of it took the keys');
    assert.deepEqual(inputs(), [], 'the watched page heard nothing, and nobody holds it');
  } finally { back(); await p.close(); await answered(); stop(); }
});

test('W-2 AC-3: while the owner drives on a phone two fingers still hold the picture and not the page; one finger is the page\'s, and clicks and scrolls what is under it in the larger picture, by as much of the page as it passed', async () => {
  const { socket, inputs, stop } = socketOf();
  hub.set(HOLD, (body) => ({ held: body.on }));
  const back = onAPhone();
  await socket.opens(fleetOf(session(BROWSING)));
  const p = await draw(createElement(Page));
  const stands = () => (p.props('view-canvas').style as { transform?: string } | undefined)?.transform ?? null;
  const on = (what: 'Down' | 'Move' | 'Up' | 'Cancel', ...f: Parameters<typeof finger>) => p.fire('view-canvas', `onPointer${what}`, finger(...f));
  let focused = 0;
  try {
    await laidOut(p);
    await p.lay('view-stage', { focus: () => { focused++; } } as object, false);
    await act(async () => { views.frame(picture(1)); });
    const { taken } = await listening(p);
    assert.equal(taken(), 0);
    await p.tap('view-take-over'); await answered();
    assert.equal(taken(), 1, 'a finger\'s moves on a picture the owner drives are the page\'s own, at its own size too');
    await on('Down', 1, 160, 200); await on('Down', 2, 480, 200); await on('Move', 2, 800, 200);
    assert.equal(stands(), 'translate(-25%, -50%) scale(2)');
    assert.ok(focused > 0, 'a finger of the owner\'s who drives brings the keys to the picture');
    const twice = drawnAt(2, -0.25, -0.5);
    await on('Up', 2, 800, 200, twice);
    // The finger that stays is not the page's: it drags nothing and clicks nothing as it goes.
    await on('Move', 1, 160, 320, twice); await on('Up', 1, 160, 320, twice);
    await frames(1);
    assert.deepEqual(inputs(), [], 'neither a click nor a scroll in the page');
    assert.equal(stands(), 'translate(-25%, -50%) scale(2)');
    // One finger is the page's again: a tap clicks what is under it in the larger picture,
    await on('Down', 1, 320, 200, twice); await on('Up', 1, 320, 200, twice);
    assert.deepEqual(inputs(), [{ k: 'move', x: 0.375, y: 0.5 }, { k: 'down', x: 0.375, y: 0.5, button: 0 }, { k: 'up', x: 0.375, y: 0.5, button: 0 }]);
    // and a drag scrolls the page by as much of it as the finger passed (the picture is drawn at the page's own size now: 50 px are 50, where they were 100), the picture staying where it is.
    await on('Down', 1, 320, 300, twice); await on('Move', 1, 320, 250, twice); await on('Up', 1, 320, 250, twice);
    await frames(1);
    assert.deepEqual(inputs().slice(3), [{ k: 'wheel', x: 0.375, y: 0.625, dx: 0, dy: 50 }]);
    assert.equal(stands(), 'translate(-25%, -50%) scale(2)');
    // A finger the browser took away leaves nothing behind: the next one, alone on the screen, is one finger, and clicks.
    await on('Down', 1, 100, 100, twice); await on('Cancel', 1, 100, 100, twice);
    await on('Move', 1, 100, 160, twice); // nor does a move that still comes for it scroll the page
    await frames(1);
    await on('Down', 2, 320, 200, twice, FIRST); await on('Up', 2, 320, 200, twice);
    assert.equal(inputs().length, 7, 'a click, not the second of two fingers');
    // Nor does one whose lifting never arrived: the next is the first of its touch, the browser says.
    await on('Down', 5, 100, 100, twice, FIRST);
    await on('Down', 6, 320, 200, twice, FIRST); await on('Up', 6, 320, 200, twice);
    assert.equal(inputs().length, 10, 'a click again');
    assert.equal(stands(), 'translate(-25%, -50%) scale(2)');
    // Its button's keys are its own: none of them is the watched page's, which every key in the picture is.
    const enter = key('Enter');
    await p.fire('view-zoom', 'onKeyDown', enter);
    assert.equal(enter.stopped, 1);
    assert.equal(inputs().length, 10);
  } finally { back(); await p.close(); await answered(); stop(); }
});

test('W-2 AC-3: while the owner drives a finger on the picture is the page\'s only alone on the screen: with another beside the picture, down before it or after, it clicks and scrolls nothing; and what a finger began ends as a hold begins or ends under it', async () => {
  const { socket, inputs, stop } = socketOf();
  hub.set(HOLD, (body) => ({ held: body.on }));
  const back = onAPhone();
  await socket.opens(fleetOf(session(BROWSING)));
  const p = await draw(createElement(Page));
  const on = (what: 'Down' | 'Move' | 'Up' | 'Cancel', ...f: Parameters<typeof finger>) => p.fire('view-canvas', `onPointer${what}`, finger(...f));
  try {
    await laidOut(p);
    await act(async () => { views.frame(picture(1)); });
    await p.tap('view-take-over'); await answered();
    // A pinch that missed: one finger went down on Fleet's bar, a few px over the picture, and then one on the picture,
    // which the browser does not call the first of its touch. Lifted at once, or dragged: nothing for the page.
    await on('Down', 2, 320, 200, OWN, NOT_FIRST); await on('Up', 2, 320, 200);
    await on('Down', 2, 320, 300, OWN, NOT_FIRST); await on('Move', 2, 320, 250); await on('Up', 2, 320, 250);
    await frames(1);
    assert.deepEqual(inputs(), [], 'neither a click nor a scroll');
    // The other way round: the finger on the picture is down first, and the page hears of the one beside it (the picture does not).
    await on('Down', 1, 320, 200); await happens('pointerdown', { pointerType: 'touch' }); await on('Up', 1, 320, 200);
    await on('Down', 1, 320, 300); await happens('pointerdown', { pointerType: 'touch' }); await on('Move', 1, 320, 250); await on('Up', 1, 320, 250);
    await frames(1);
    assert.deepEqual(inputs(), [], 'what the first finger began ended there');
    // A mouse that goes down elsewhere is no finger: the tap is a click.
    await on('Down', 1, 320, 200); await happens('pointerdown', { pointerType: 'mouse' }); await on('Up', 1, 320, 200);
    assert.deepEqual(inputs().map((ev) => ev.k), ['move', 'down', 'up']);

    // The hold ends under a finger (handed back with the other hand, or the hub took it): the drag it began scrolls nothing after, nor does its lifting click.
    await on('Down', 1, 320, 300);
    await p.tap('view-hand-back'); await answered();
    await on('Move', 1, 320, 250); await on('Up', 1, 320, 250);
    await frames(1);
    assert.equal(inputs().length, 3);
    // And it left nothing behind: a finger that is down as the next hold begins is not taken for one that came 100 px from where that drag began.
    await on('Down', 1, 320, 200);
    await p.tap('view-take-over'); await answered();
    await on('Move', 1, 322, 202); await on('Move', 1, 320, 140); await on('Up', 1, 320, 140);
    await frames(1);
    assert.equal(inputs().length, 3, 'a finger that was down before the hold is not the page\'s in it');
    // Nor does a finger the browser took away under a hold (a call came) leave anything for the next.
    await on('Down', 1, 320, 300); await on('Cancel', 1, 320, 300);
    await p.tap('view-hand-back'); await answered();
    await on('Down', 1, 320, 200);
    await p.tap('view-take-over'); await answered();
    await on('Move', 1, 322, 202); await on('Move', 1, 320, 140); await on('Up', 1, 320, 140);
    await frames(1);
    assert.equal(inputs().length, 3);
    // A hold that ends and comes back under one finger (the hub's word of it came late): the drag the finger began in the
    // first is not gone on with in the second, by all it passed meanwhile (seen: its next 2 px told a turn of 339).
    await on('Down', 1, 320, 300); await on('Move', 1, 320, 270);
    await frames(1);
    assert.deepEqual(inputs().slice(3).map((ev) => ev.k), ['wheel']);
    await p.tap('view-hand-back'); await answered();
    await on('Move', 1, 320, 180);
    await p.tap('view-take-over'); await answered();
    await on('Move', 1, 320, 178); await on('Up', 1, 320, 178);
    await frames(1);
    assert.equal(inputs().length, 4, 'nothing of what the finger passed meanwhile');

    // The other way round: a larger picture that a finger was moving while the owner looked stays where it is through a
    // hold that begins and ends under that finger, and does not jump by what the finger passed in it.
    const stands = () => (p.props('view-canvas').style as { transform?: string } | undefined)?.transform ?? null;
    await p.tap('view-zoom');
    await p.tap('view-hand-back'); await answered();
    let drawn = drawnAt(2.5, -0.75, -0.75);
    await on('Down', 1, 320, 200, drawn); await on('Move', 1, 360, 200, drawn);
    assert.equal(stands(), 'translate(-68.75%, -75%) scale(2.5)');
    drawn = drawnAt(2.5, -0.6875, -0.75);
    await p.tap('view-take-over'); await answered();
    await on('Move', 1, 500, 200, drawn);
    await p.tap('view-hand-back'); await answered();
    await on('Move', 1, 502, 200, drawn); await on('Up', 1, 502, 200, drawn);
    await frames(1);
    assert.equal(stands(), 'translate(-68.75%, -75%) scale(2.5)');
    assert.equal(inputs().length, 4, 'and the watched page heard nothing of it');
    // While the owner looks, too, a touch that goes down beside the picture ends what the finger on it began: the two
    // are a pinch that missed, and move nothing.
    await on('Down', 1, 320, 200, drawn); await happens('pointerdown', { pointerType: 'touch' }); await on('Move', 1, 400, 200, drawn); await on('Up', 1, 400, 200, drawn);
    assert.equal(stands(), 'translate(-68.75%, -75%) scale(2.5)');
  } finally { back(); await p.close(); await answered(); stop(); }
});

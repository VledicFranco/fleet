// A picture that grows above what is being read (UX.md, «What comes never takes away what is being read»; `pushed` of reading.tsx): the browser puts the reader further down for it, so that their line keeps its place, and
// that is no way of theirs to the end. Chromium tells of its scroll a frame after the growth, WebKit before it. One rule for Lysica's conversation and a worker's: lysica/pushed.test.ts and session/pushed.test.ts say which.
import { beforeEach, test as plain } from 'node:test';
import assert from 'node:assert/strict';
import type { ReactNode } from 'react';
import { draw, frames, newPage, wait } from './page.testkit.ts';

/** A conversation with these words, a line each, by its box and its «New»: answers, and with `error` after them what is none (it is gone to at the end, and not at its first line). */
export interface Whose { view: (lines: readonly string[], error: boolean) => ReactNode; box: string; isNew: string }
type Tells = 'after the growth' | 'before it' | 'not yet';
interface Node { nodeType: number; clientHeight: number; scrollTop: number; scrollHeight: number; offsetTop: number; textContent: string; children: Node[]; all(): Node[]; removeChild(n: Node): void; parentNode: Node }

const LINES = Array.from({ length: 30 }, (_, k) => `line ${k + 1}`);
/** With an answer of many paragraphs under them, and three more lines. */
const LONG = [...LINES, Array.from({ length: 80 }, (_, k) => `words ${k}`).join('\n\n'), 'line 31', 'line 32', 'line 33'];

/** The same words are the same line, whatever else is there: «line 31» comes after the long one that begins with «words 0». */
export const idOf = (words: string): number => (words.startsWith('line ') ? 2 * +words.slice(5) + 2 : 63);

/** One at rest `up` px over its end, in a view of 400 on lines of 90. What grows is a line itself: what stands under it goes down with it, as in a browser. */
export async function atRest({ view, box, isNew }: Whose, up: number, lines: readonly string[] = LINES) {
  const p = await draw(view(lines, false)), node = () => p.node(box) as unknown as Node, went: string[] = [], to: number[] = [];
  const line = (words: string): Node => node().children[0]!.children.find((n) => n.textContent.startsWith(words))!;
  for (const words of lines) if (!words.includes('\n')) line(words).clientHeight = 90;
  await p.lay(box, { clientHeight: 400, scrollTo(this: { scrollTop: number }, o: { top: number; behavior: string }) { went.push(o.behavior); to.push(o.top); if (o.behavior === 'instant') this.scrollTop = o.top; } } as never);
  await wait(1000);
  await frames(40);
  const top = () => node().scrollTop, left = () => node().scrollHeight - 400 - top();
  /** The reader's hand, and what the browser has made of it by now. */
  const hand = (deltaY: number) => p.fire(box, 'onWheel', { deltaX: 0, deltaY, ctrlKey: false });
  const scrolls = (by: number) => p.lay(box, { scrollTop: top() + by }, false);
  const tell = () => p.fire(box, 'onScroll'), laid = () => p.lay(box, {});
  if (up) { await hand(-up); await scrolls(-up); await tell(); await frames(20); }
  assert.equal(left(), up);
  went.length = to.length = 0;
  return {
    p, top, left, went, to, hand, scrolls, tell, laid, line, isNew: () => p.text(isNew) !== null,
    /** A picture in a line over the view grows, and the browser scrolls for it by itself; `byHand` the reader scrolls in the same frame, and `below` the last line grows in it. */
    above: async (by: number, tells: Tells, { byHand = 0, below = 0, at = 'line 5' } = {}) => {
      const from = top();
      line(at).clientHeight += by;
      line(lines.at(-1)!).clientHeight += below;
      await p.lay(box, { scrollTop: from + by + byHand }, false);
      if (tells === 'before it') await tell();
      if (tells !== 'not yet') await laid();
      if (tells === 'after the growth') await tell();
    },
    below: async (by: number) => { line(lines.at(-1)!).clientHeight += by; await laid(); },
    /** What came is gone to at once by who is at the end. */
    says: async (all = lines) => { await p.show(view(all, true)); await wait(1000); await frames(40); },
  };
}

/** `where`: what else is true of that conversation. */
export function pushed(whose: Whose, where = ''): void {
  const test = (name: string, run: () => Promise<void>) => plain(where + name, run);
  beforeEach(() => newPage());

  test('nothing grows, and they scroll up by a key, by a slow hand, or up and part of the way down again: they are where that took them, and stay there as something comes, with «New»', async () => {
    for (const [how, steps] of [['PageUp', Array.from({ length: 9 }, () => -40)], ['hand', Array.from({ length: 60 }, () => -5)], ['hand', [-300, -300, -300, 200, 200]]] as const) {
      const r = await atRest(whose, 0), up = -steps.reduce((n, by) => n + by, 0);
      if (how === 'PageUp') await r.p.fire(whose.box, 'onKeyDown', { key: how, target: { closest: () => null } });
      for (const by of steps) { if (how === 'hand') await r.hand(by); await r.scrolls(by); await r.tell(); await frames(1); }
      await frames(20);
      assert.equal(r.left(), up, how);
      await r.below(48);
      await r.says();
      assert.deepEqual([r.left() > up, r.isNew()], [true, true], `${how}, ${up} up, then an error`);
      await r.p.close();
      newPage();
    }
  });

  for (const tells of ['after the growth', 'before it'] as const) {
    test(`a picture above grows while they read further up, and the browser tells of its scroll ${tells}: their line stays where it is, also as more comes under it, with «New»`, async () => {
      for (const [up, by] of [[100, 100], [100, 250], [250, 250], [300, 250], [300, 500], [600, 250]] as const) {
        const r = await atRest(whose, up), from = r.top(), what = `${up} px up, ${by} px grow`;
        await r.above(by, tells);
        assert.equal(r.left(), up, what);
        // What is there under it gets higher: the end is further from them, and they are where they were.
        await r.below(48);
        assert.deepEqual([r.top(), r.left()], [from + by, up + 48], `${what}, then 48 at the end`);
        await r.says();
        assert.deepEqual([r.top(), r.isNew()], [from + by, true], `${what}, then an error`);
        await r.p.close();
        newPage();
      }
    });

    test(`a picture above grows while they are at the end, or within reach of it, and the browser tells of its scroll ${tells}: they follow what comes next`, async () => {
      for (const up of [0, 40]) for (const next of ['below', 'says'] as const) {
        const r = await atRest(whose, up);
        await r.above(250, tells);
        assert.equal(r.left(), up);
        if (next === 'below') await r.below(48); else await r.says();
        assert.equal(r.left(), 0, `${up} px up, ${next}`);
        await r.p.close();
        newPage();
      }
    });
  }

  test('an error comes before the browser has told of a picture that grew above: who reads further up stays, with «New», and who is at the end goes to it', async () => {
    for (const up of [300, 0]) {
      const r = await atRest(whose, up), from = r.top();
      await r.above(250, 'not yet');
      await r.says();
      if (up) assert.equal(r.top(), from + 250); else assert.equal(r.left(), 0);
      if (up) assert.ok(r.isNew());
      await r.p.close();
      newPage();
    }
  });

  for (const tells of ['after the growth', 'before it'] as const) {
    test(`a picture above grows in the very frame in which they scroll up, and the browser tells of both at once, ${tells}: they are where their hand took them, and stay there`, async () => {
      const r = await atRest(whose, 200);
      for (let n = 0; n < 30; n++) { await r.hand(-4); if (n === 15) await r.above(400, tells, { byHand: -4 }); else { await r.scrolls(-4); await r.tell(); } await frames(1); }
      await frames(20);
      assert.equal(r.left(), 320);
      await r.below(48);
      assert.equal(r.left(), 368);
      await r.p.close();
    });

    test(`a picture above grows in the very frame in which the last words do, or get fewer, and the browser tells of its scroll ${tells}: their line stays where it is`, async () => {
      for (const below of [48, -30]) {
        const r = await atRest(whose, 300), from = r.top();
        await r.above(250, tells, { below });
        assert.deepEqual([r.top(), r.left()], [from + 250, 300 + below]);
        await r.p.close();
        newPage();
      }
    });

    test(`a picture grows at the beginning of the long answer they read on in, above the view, and the browser tells of its scroll ${tells}: their paragraph stays where it is`, async () => {
      const r = await atRest(whose, 600, LONG), from = r.top(), first = r.line('words 0').all().find((n) => n.textContent === 'words 0')!;
      first.clientHeight = first.clientHeight || 20;
      await r.laid();
      const was = r.top();
      first.clientHeight += 550;
      await r.scrolls(550);
      if (tells === 'before it') { await r.tell(); await r.laid(); } else { await r.laid(); await r.tell(); }
      assert.deepEqual([from, r.top(), r.left()], [was, was + 550, 600]);
      await r.p.close();
    });
  }

  test('who scrolled down to the end by hand, in the very frame in which its last words grew, by as much or by more, is at the end: that was no picture', async () => {
    for (const [up, by] of [[48, 48], [250, 250], [48, 60], [48, 20]] as const) {
      const r = await atRest(whose, up);
      await r.hand(up);
      r.line('line 30').clientHeight += by;
      await r.scrolls(up);
      await r.tell();
      await r.laid();
      assert.equal(r.left(), 0, `${up} px down, ${by} px grow`);
      await r.p.close();
      newPage();
    }
  });

  test('a picture above grows while the page itself is on its way to what came, and the browser tells of its scroll first: the page sets out again, for where that is now', async () => {
    const r = await atRest(whose, 0);
    await r.p.show(whose.view(LINES, true));
    assert.deepEqual(r.went, ['smooth']);
    await r.above(250, 'before it');
    assert.deepEqual([r.went, r.to[1]! - r.to[0]!], [['smooth', 'smooth'], 250]);
    for (const part of [0.5, 1]) { await r.scrolls((r.to[1]! - r.top()) * part); await r.tell(); await frames(1); }
    await wait(1000);
    await frames(40);
    assert.deepEqual([r.left(), r.isNew()], [0, false]);
    await r.p.close();
  });

  test('a picture above grows as the line at the top of their view, or only what is at the top in it, is there no more: what they read stays where it is, also as more comes under it, or an error before the browser has told of the picture', async () => {
    for (const whole of [true, false]) for (const tells of ['after the growth', 'before it', 'not yet'] as const) {
      const all = whole ? LINES : LONG, r = await atRest(whose, whole ? 300 : 610, all), edge = r.p.down(whose.box) + r.top(), rest = all.filter((words) => !whole || words !== 'line 23');
      const at = whole ? r.line('line 23') : r.line('words 0').all().findLast((n) => n.nodeType === 1 && /^words \d+$/.test(n.textContent) && n.offsetTop <= edge)!;
      assert.ok(at.offsetTop <= edge && at.offsetTop + (at.clientHeight || 20) > edge);
      if (whole) await r.p.show(whose.view(rest, false)); else at.parentNode.removeChild(at);
      const was = r.top();
      await r.above(250, tells);
      if (tells === 'not yet') await r.says(rest); else await r.below(48);
      assert.deepEqual([r.top(), tells !== 'not yet' || r.isNew()], [was + 250, true], `${whole ? 'the line' : 'in it'}, ${tells}`);
      await r.p.close();
      newPage();
    }
  });

  test('they scrolled a long way down, and a picture grows between where they were and where they are: their line stays where it is', async () => {
    const r = await atRest(whose, 2000);
    await r.laid();
    await r.hand(1700);
    await r.scrolls(1700);
    await r.tell();
    await r.above(250, 'after the growth', { at: 'line 15' });
    assert.equal(r.left(), 300);
    await r.p.close();
  });

  test('a browser that does not scroll by itself for what grows above: who is at the end is taken there, and who reads further up is once they scroll down to it, and both follow', async () => {
    for (const up of [0, 300]) {
      const r = await atRest(whose, up);
      r.line('line 5').clientHeight += 250;
      await r.laid();
      if (up) { await r.below(100); await r.hand(650); for (const by of [600, 50]) { await r.scrolls(by); await r.tell(); } }
      assert.equal(r.left(), 0);
      await r.below(200);
      assert.equal(r.left(), 0, `${up} px up`);
      await r.p.close();
      newPage();
    }
  });

  test('an older line comes in above, and who reads further up goes on down to the end: they follow there', async () => {
    const r = await atRest(whose, 300);
    await r.p.show(whose.view(['line 0', ...LINES], false));
    await r.tell();
    assert.equal(r.left(), 300);
    await r.hand(300);
    for (const by of [200, 100]) { await r.scrolls(by); await r.tell(); }
    await r.below(200);
    assert.equal(r.left(), 0);
    await r.p.close();
  });
}

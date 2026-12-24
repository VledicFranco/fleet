// What counts as in sight, on a small page made for it: the numbers of every journey stand on this.
import { test, expect } from '@playwright/test';
import { wordsInSight } from './sight.ts';

test('a word is read when it is drawn inside the window, not cut by a box that hides, and on top', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 300 });
  await page.setContent(`<style>body { margin: 0; font: 16px/20px sans-serif } div { position: relative } .over { position: absolute; inset: 0 } p { margin: 0 } .named::before { content: attr(data-name) ' ' }</style>
    <div>plain words, «3:15» · → and <b style="display: contents">boxless</b> <span style="pointer-events: none">through</span></div>
    <div style="height: 20px; overflow: hidden">shown<br>cut</div>
    <div style="width: 60px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis">start aaaaaaaaaa end</div>
    <div>glassed<i class="over"></i></div>
    <div>painted<i class="over" style="background: #222"></i></div>
    <div>frosted<i class="over" style="backdrop-filter: blur(9px)"></i></div>
    <div style="opacity: 0">faint</div><div style="visibility: hidden">hidden</div><div style="display: none">none</div>
    <div style="width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%)">reader</div>
    <p class="named" data-name="set before">it</p>
    <input placeholder="a hint"><input value="typed" placeholder="no hint"><select><option>first<option selected>chosen one</select>
    <div style="height: 400px"></div><div>below</div>`);
  const words = async () => (await page.locator('body').evaluate(wordsInSight));
  const first = await words();
  expect(first.map((s) => s.word)).toEqual(['plain', 'words,', '«3:15»', 'and', 'boxless', 'through', 'shown', 'start', 'glassed', 'it', 'set', 'before', 'a', 'hint', 'chosen', 'one']);
  // Scrolled to, it is in sight; what stood there before stands at the same places, so it is not taken for new.
  await page.evaluate(() => scrollTo(0, 40));
  const then = await words(), known = new Set(first.map((s) => s.at));
  expect(then.length).toBeLessThan(first.length);
  expect(then.every((s) => known.has(s.at))).toBe(true);
  await page.evaluate(() => scrollTo(0, 9999));
  expect((await words()).filter((s) => !known.has(s.at)).map((s) => s.word)).toEqual(['below']);
});

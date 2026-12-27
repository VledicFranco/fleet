// The canvas has an edge (UX.md, «Moving about»): however far the owner scrolls or drags, a part of the map stays in what nothing
// covers, and the camera is theirs all the same. The rest of the camera: mission.spec.ts; the geometry: mission/layout.test.ts.
import { test, expect } from '@playwright/test';
import { Fleet } from '../src/harness.ts';
import { atRest, camera, login } from '../src/ui.ts';

let fleet: Fleet;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha', 'beta'] });
  await fleet.loggedInAccount('alpha', 'main');
  for (const name of ['api', 'site']) await fleet.readyWorker('alpha', name);
});
test.afterAll(async () => { await fleet?.stop(); });

const SIZES = [{ name: 'desktop', width: 1440, height: 900, touch: false }, { name: 'phone', width: 390, height: 844, touch: true }];

for (const s of SIZES) {
  test(`${s.name}: scrolled or dragged as far as one likes, any way, a part of the map stays in view, and the camera never moves back by itself`, async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: s.width, height: s.height }, ...(s.touch ? { hasTouch: true, isMobile: true, deviceScaleFactor: 3 } : {}) });
    const page = await ctx.newPage();
    await login(page, fleet);
    await atRest(page);
    /** Of the canvas nothing lies over, by the page itself: how much shows Lysica or a zone (in squares of 10 px), and a bare spot in it. */
    const look = () => page.getByTestId('fleet-map').evaluate((map) => {
      const b = map.getBoundingClientRect(), bare: Array<{ x: number; y: number }> = [];
      let shown = 0;
      for (let y = b.top + 5; y < b.bottom; y += 10) for (let x = b.left + 5; x < b.right; x += 10) {
        const el = document.elementFromPoint(x, y);
        if (el?.closest('.react-flow__node')) shown++; else if (el?.classList.contains('react-flow__pane')) bare.push({ x, y });
      }
      return { shown, bare: bare[Math.floor(bare.length / 2)] };
    });
    const cdp = await ctx.newCDPSession(page);
    /** One stroke of the hand, a finger's where there is no mouse. It may leave the window. */
    const drag = async (dx: number, dy: number) => {
      const { x, y } = (await look()).bare;
      const at = (i: number) => ({ x: x + dx * i / 6, y: y + dy * i / 6 });
      if (s.touch) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at(0)] });
        for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [at(i)] });
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      } else {
        await page.mouse.move(x, y);
        await page.mouse.down();
        for (let i = 1; i <= 6; i++) await page.mouse.move(at(i).x, at(i).y);
        await page.mouse.up();
      }
    };
    const scroll = async (dx: number, dy: number) => {
      const { x, y } = (await look()).bare;
      await page.mouse.move(x, y);
      await page.mouse.wheel(-dx, -dy);
    };
    const spot = (v: string | null) => /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(v ?? '')!.slice(1).map(Number);
    for (const [way, move, nearer] of [['scrolled', scroll, 0], ['dragged', drag, 3]] as const) {
      for (let i = 0; i < nearer; i++) await page.keyboard.press('+');
      for (const [x, y] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
        const what = `${way} ${x}:${y}`;
        await atRest(page);
        for (let i = 0; i < 8; i++) await move(x * 900, y * 900);
        const end = await atRest(page);
        expect((await look()).shown, what).toBeGreaterThan(30);
        await page.waitForTimeout(250);
        expect(await camera(page), `${what}: it stays where it was left`).toBe(end);
        // At most it still slides a little along the edge.
        await move(x * 900, y * 900);
        const [a, b] = [spot(end), spot(await atRest(page))];
        expect(Math.hypot(a[0] - b[0], a[1] - b[1]), `${what}: that was the end`).toBeLessThan(90);
      }
    }
    // The window becomes smaller, and the map is out of it: the camera waits for the owner, and goes with their hand.
    if (!s.touch) {
      for (let i = 0; i < 4; i++) await scroll(900, 0);
      const before = await atRest(page);
      await page.setViewportSize({ width: 1000, height: 800 });
      expect(await atRest(page)).toBe(before);
      await drag(-60, 0);
      const [a, b] = [spot(before), spot(await atRest(page))];
      expect(b[0] - a[0]).toBeCloseTo(-60, 0);
      expect(b[1]).toBeCloseTo(a[1], 0);
    }
    await ctx.close();
  });
}

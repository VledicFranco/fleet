// The canvas has an edge (UX.md, «Moving about»): scrolled or dragged on and on, in each of four directions, a small fleet still
// shows in what nothing covers, and so it does flung with a wheel turned meanwhile or pinched down over the conversation; the edge
// takes neither what is under the pointer nor a move of the camera's own from the owner. The rest of the camera: mission.spec.ts;
// every other layout, by geometry alone: mission/layout.test.ts.
import { test, expect, type Page } from '@playwright/test';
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

/** Of the canvas nothing lies over, by the page itself: how much shows Lysica or a zone (in squares of 10 px), and a bare spot in it. */
const lookAt = (page: Page) => page.getByTestId('fleet-map').evaluate((map) => {
  const b = map.getBoundingClientRect(), bare: Array<{ x: number; y: number }> = [];
  let shown = 0;
  for (let y = b.top + 5; y < b.bottom; y += 10) for (let x = b.left + 5; x < b.right; x += 10) {
    const el = document.elementFromPoint(x, y);
    if (el?.closest('.react-flow__node')) shown++; else if (el?.classList.contains('react-flow__pane')) bare.push({ x, y });
  }
  return { shown, bare: bare[Math.floor(bare.length / 2)] };
});

for (const s of SIZES) {
  test(`${s.name}: scrolled or dragged as far as one likes, any way, a part of the map stays in view, and the camera never moves back by itself`, async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: s.width, height: s.height }, ...(s.touch ? { hasTouch: true, isMobile: true, deviceScaleFactor: 3 } : {}) });
    const page = await ctx.newPage();
    await login(page, fleet);
    await atRest(page);
    const look = () => lookAt(page);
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

test('scrolled with the button down and then flung in one move, a part of the map stays in view', async ({ page }) => {
  await login(page, fleet);
  await atRest(page);
  const { x, y } = (await lookAt(page)).bare;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.wheel(0, 120);
  await atRest(page);
  await page.mouse.move(x + 3000, y);
  await atRest(page);
  await page.mouse.up();
  await atRest(page);
  expect((await lookAt(page)).shown).toBeGreaterThan(30);
});

test('on a phone, two fingers on Lysica that go down over the conversation as they open leave a part of the map in view, and so does a drag after it', async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 });
  const page = await ctx.newPage();
  await login(page, fleet);
  await atRest(page);
  const her = (await page.getByTestId('map-lysica').boundingBox())!, pane = (await page.getByTestId('chat-pane').boundingBox())!;
  const x = her.x + her.width / 2, from = her.y + her.height / 2, to = pane.y + pane.height - 10;
  expect(to - from, 'the conversation is under the map').toBeGreaterThan(200);
  const cdp = await ctx.newCDPSession(page);
  const touch = (type: string, points: Array<{ x: number; y: number; id: number }>) => cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: points });
  const fingers = (i: number) => [-1, 1].map((side, id) => ({ x: x + side * (30 + i / 4), y: from + (to - from) * i / 30, id }));
  await touch('touchStart', fingers(0));
  for (let i = 1; i <= 30; i++) await touch('touchMove', fingers(i));
  await touch('touchEnd', []);
  await atRest(page);
  expect((await lookAt(page)).shown).toBeGreaterThan(30);
  const spot = (await lookAt(page)).bare;
  await touch('touchStart', [{ ...spot, id: 0 }]);
  for (let i = 1; i <= 5; i++) await touch('touchMove', [{ x: spot.x, y: spot.y + 30 * i, id: 0 }]);
  await touch('touchEnd', []);
  await atRest(page);
  expect((await lookAt(page)).shown, 'dragged on').toBeGreaterThan(30);
  await ctx.close();
});

test('with zones placed far apart, nearer with the wheel keeps what is under the pointer there, and the way to what waits, asked for right after the wheel, is gone to its end', async ({ browser }) => {
  const places: Record<string, { x: number; y: number }> = { [`n.${await fleet.nodeId('alpha')}`]: { x: 1621, y: -1261 }, life: { x: 810, y: -375 }, machine: { x: 1051, y: 678 } };
  for (const [zone, value] of Object.entries(places)) await fleet.ok('PUT', `/api/state/canvas.wide.${zone}`, { value });
  await fleet.ok('POST', '/api/accounts', { nodeId: await fleet.nodeId('alpha'), name: 'newcomer' });
  // With motion: the camera's own way to a zone takes a moment.
  const page = await (await browser.newContext({ reducedMotion: 'no-preference', viewport: { width: 1440, height: 900 } })).newPage();
  await login(page, fleet);
  const map = page.getByTestId('fleet-map');
  /** All of it, as tiles: the first look leaves some of it out. */
  const all = async () => {
    await expect(async () => { await page.keyboard.press('0'); await atRest(page); await expect(map).toHaveAttribute('data-distance', 'far', { timeout: 1000 }); }).toPass();
    return atRest(page);
  };
  await atRest(page);
  await all();
  const view = async () => { const [, x, y, zoom] = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)/.exec(await atRest(page))!.map(Number); return { x, y, zoom }; };

  const zone = (await page.getByTestId('zone-machine').boundingBox())!, canvas = (await map.boundingBox())!;
  const at = { x: Math.round(zone.x + zone.width - 12), y: Math.round(zone.y + zone.height - 12) }, on = { x: at.x - canvas.x, y: at.y - canvas.y };
  const before = await view();
  await page.mouse.move(at.x, at.y);
  await page.keyboard.down('Control');
  for (let i = 0; i < 100 && (await view()).zoom < 1.5; i++) await page.mouse.wheel(0, -20);
  await page.keyboard.up('Control');
  const after = await view();
  expect(after.zoom).toBeGreaterThanOrEqual(1.5);
  expect(Math.abs((on.x - before.x) / before.zoom * after.zoom + after.x - on.x), 'across').toBeLessThan(2);
  expect(Math.abs((on.y - before.y) / before.zoom * after.zoom + after.y - on.y), 'down').toBeLessThan(2);

  // From one far zone to a card of another, which waits for a login.
  const go = async (wheel: boolean) => {
    await all();
    await page.getByTestId('zone-tile-alpha').click();
    await atRest(page);
    if (wheel) await page.keyboard.down('Control');
    // Both in one go: the wheel's gesture stays open for 150 ms.
    await page.getByTestId('count-needs-you').evaluate((e, wheel) => {
      const pane = document.querySelector('.react-flow__pane')!, b = pane.getBoundingClientRect();
      if (wheel) pane.dispatchEvent(new WheelEvent('wheel', { deltaY: 4, ctrlKey: true, clientX: b.x + 4, clientY: b.y + b.height / 2, bubbles: true, cancelable: true }));
      (e as HTMLElement).click();
    }, wheel);
    if (wheel) await page.keyboard.up('Control');
    return atRest(page);
  };
  const there = await go(false);
  await expect(page.getByTestId('account-card-newcomer')).toBeInViewport({ ratio: .99 });
  expect(await go(true), 'it arrived').toBe(there);
  for (const zone of Object.keys(places)) await fleet.ok('PUT', `/api/state/canvas.wide.${zone}`, { value: false });
  await page.context().close();
});

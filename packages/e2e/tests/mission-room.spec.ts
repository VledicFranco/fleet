// The canvas shares a small screen with what stands over it (UX.md, «The canvas»): the first steps, the sheet of what needs
// the owner, the dock and the camera's button. Nothing of theirs is out of reach, and what the canvas brings into view is
// clear of them. The canvas itself, at every size: mission.spec.ts.
import { test, expect, type Browser, type Page } from '@playwright/test';
import { Fleet } from '../src/harness.ts';
import { login } from '../src/ui.ts';

const PHONE = { width: 390, height: 844 }, SMALL = { width: 360, height: 640 }, SIDE = { width: 844, height: 390 }, DESK = { width: 1440, height: 900 };
type Size = typeof PHONE;
const open = async (browser: Browser, fleet: Fleet, viewport: Size): Promise<Page> => {
  const touch = viewport.width < 1000;
  const page = await (await browser.newContext({ reducedMotion: 'reduce', viewport, ...(touch ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}) })).newPage();
  await login(page, fleet);
  return page;
};
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), animations: 'disabled' });
/** A finger on the middle of it touches it, once it is scrolled to. */
const reached = async (page: Page, id: string): Promise<boolean> => {
  const el = page.getByTestId(id);
  await el.evaluate((e) => e.scrollIntoView({ block: 'nearest', behavior: 'instant' }));
  return el.evaluate((e) => { const b = e.getBoundingClientRect(); return [b.top + 4, (b.top + b.bottom) / 2, b.bottom - 4].every((y) => e.contains(document.elementFromPoint(b.x + b.width / 2, y))); });
};

test.describe('the first steps', () => {
  let fleet: Fleet;
  test.beforeAll(async () => { fleet = await Fleet.start({ nodes: [], chosen: null }); });
  test.afterAll(async () => { await fleet?.stop(); });

  for (const size of [SMALL, PHONE, SIDE]) {
    test(`choosing who commands fits ${size.width}x${size.height}: every one of them and «Make your own» is reached, and nothing lies over them`, async ({ browser }) => {
      const page = await open(browser, fleet, size);
      await expect(page.getByTestId('choose-commander')).toBeVisible();
      await expect(page.getByTestId('persona-pick-aurora')).toBeVisible();
      await page.waitForFunction(() => [...document.images].every((i) => i.complete));
      await shot(page, `choose-${size.width}`);
      for (const id of ['persona-pick-lysica', 'persona-pick-aurora', 'persona-make']) expect.soft(await reached(page, id), id).toBe(true);
      await expect(page.getByTestId('map-fit'), 'the camera has nothing to show yet').toHaveCount(0);
      await expect(page.getByText('All quiet')).toBeVisible();
      await page.context().close();
    });
  }

  test('then a computer: the command to run on it whole, and where its token comes from', async ({ browser }) => {
    await fleet.ok('POST', '/api/lysica/personas/choose', { id: 'lysica' });
    const page = await open(browser, fleet, SMALL), how = page.getByTestId('no-computers').getByTestId('connect-computer');
    await expect(how).toContainText('FLEET_NODE_TOKEN is the one your hub was started with.');
    expect(await how.locator('pre').evaluate((e) => [e.scrollWidth <= e.clientWidth, e.scrollHeight <= e.clientHeight]), 'nothing of it is cut').toEqual([true, true]);
    await shot(page, 'computer');
    await page.context().close();
  });
});

test.describe('with a fleet', () => {
  let fleet: Fleet;
  const LONG = 'kitchen-laptop';
  test.beforeAll(async () => {
    fleet = await Fleet.start({ nodes: ['alpha', LONG] });
    await fleet.loggedInAccount('alpha', 'main');
    await fleet.loggedInAccount(LONG, 'spare');
    for (const name of ['one', 'two', 'three', 'four', 'five', 'six']) await fleet.readyWorker('alpha', name);
    await fleet.readyWorker(LONG, 'seven');
  });
  test.afterAll(async () => { await fleet?.stop(); });

  const zones = (page: Page) => page.locator('.zone').evaluateAll((all) => all.map((e) => { const b = e.getBoundingClientRect(); return { top: b.top, foot: b.bottom, left: b.left, right: b.right }; }));
  const distance = (page: Page) => page.getByTestId('fleet-map').getAttribute('data-distance');

  test('«Show everything» on a phone: from the first look to all of it as tiles, their names whole, and back', async ({ browser }) => {
    const page = await open(browser, fleet, SMALL), fit = page.getByTestId('map-fit'), dock = (await page.locator('.lys-dock').boundingBox())!;
    const camera = () => page.locator('.react-flow__viewport').getAttribute('style');
    await expect(page.getByTestId('session-card-seven')).toBeAttached();
    await expect.poll(async () => Math.max(...(await zones(page)).map((z) => z.foot)), { message: 'more than a phone shows at once' }).toBeGreaterThan(dock.y);
    const first = await camera(), wide = await zones(page);
    expect(Math.max(...wide.map((z) => z.right)) - Math.min(...wide.map((z) => z.left)), 'the first look takes the width there is').toBeGreaterThan(300);
    await fit.tap();
    await expect.poll(() => distance(page)).toBe('far');
    for (const z of await zones(page)) { expect(z.top).toBeGreaterThan(0); expect(z.foot, 'all of it above the dock').toBeLessThanOrEqual(dock.y); }
    expect(await page.locator('.zone-far b').evaluateAll((all) => all.filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1).map((e) => e.textContent)), 'a name that is cut').toEqual([]);
    await shot(page, 'all-of-it');
    await fit.tap();
    await expect.poll(camera).toBe(first);
    await page.context().close();
  });
});

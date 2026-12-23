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

// The canvas shares a small screen with what stands over it (UX.md, «The canvas»): the first steps, the sheet of what needs
// the owner, the dock and the camera's button. Nothing of theirs is out of reach, and what the canvas brings into view is
// clear of them. The canvas itself, at every size: mission.spec.ts.
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { Fleet } from '../src/harness.ts';
import { login } from '../src/ui.ts';

const PHONE = { width: 390, height: 844 }, SMALL = { width: 360, height: 640 }, SIDE = { width: 844, height: 390 }, DESK = { width: 1440, height: 900 };
type Size = typeof PHONE;
/** `serviceWorkers`: blocked where a test routes requests, which a page the service worker has taken can slip past (README, «Boundary»). */
const open = async (browser: Browser, fleet: Fleet, viewport: Size, serviceWorkers: 'allow' | 'block' = 'allow'): Promise<Page> => {
  const touch = viewport.width < 1000;
  const page = await (await browser.newContext({ reducedMotion: 'reduce', serviceWorkers, viewport, ...(touch ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}) })).newPage();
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

  test('while the dock says at length why she cannot wake, a first step ends above it, upright and on its side', async ({ browser }) => {
    const reason = 'no account on the-computer-with-the-long-name-in-the-kitchen has headroom for her, and every other computer went offline a while ago; she resumes when one does, or start her afresh';
    const status = await fleet.ok<object>('GET', '/api/lysica');
    for (const size of [SMALL, SIDE]) {
      const page = await open(browser, fleet, size, 'block');
      await page.route('**/api/lysica', (route) => route.fulfill({ json: { ...status, keeper: { enabled: true, state: 'waiting', reason, lastError: null, nextTryAt: null } } }));
      await page.reload();
      await expect(page.getByTestId('lys-dock-status')).toHaveText(`Can't wake yet: ${reason}`);
      await expect(page.getByTestId('persona-pick-aurora')).toBeVisible();
      const below = async () => { const [step, dock] = [(await page.locator('.mission-setup').boundingBox())!, (await page.locator('.lys-dock-row').boundingBox())!]; return Math.round(dock.y - step.y - step.height); };
      await expect.poll(below, { message: `from the step to the dock at ${size.width}` }).toBeGreaterThanOrEqual(8);
      // On its side there is room for what to press, and why goes first.
      await expect(page.locator('.onboarding-why')).toBeVisible({ visible: size !== SIDE });
      for (const id of ['persona-pick-lysica', 'persona-pick-aurora', 'persona-make']) expect.soft(await reached(page, id), id).toBe(true);
      await shot(page, `choose-asleep-${size.width}`);
      if (size === SMALL) {
        // A window made narrower: the same words take more lines, and nothing else on the map changes.
        await page.setViewportSize({ width: 480, height: 640 });
        await expect.poll(below).toBeGreaterThanOrEqual(8);
        await page.setViewportSize(SMALL);
        await expect.poll(below, { message: 'from the step to the dock once the window is narrower' }).toBeGreaterThanOrEqual(8);
      }
      await page.context().close();
    }
  });

  test('then a computer: the command to run on it whole, and where its token comes from', async ({ browser }) => {
    await fleet.ok('POST', '/api/lysica/personas/choose', { id: 'lysica' });
    const page = await open(browser, fleet, SMALL), how = page.getByTestId('no-computers').getByTestId('connect-computer');
    await expect(how).toContainText('FLEET_NODE_TOKEN is the one your hub was started with.');
    expect(await how.locator('pre').evaluate((e) => [e.scrollWidth <= e.clientWidth, e.scrollHeight <= e.clientHeight]), 'nothing of it is cut').toEqual([true, true]);
    await shot(page, 'computer');
    await page.context().close();
  });

  test('then its account, but the computer went away: also where a phone on its side leaves words out, the step says why its button is off', async ({ browser }) => {
    await fleet.ok('POST', '/api/lysica/personas/choose', { id: 'lysica' });
    await fleet.startNode('alpha');
    await fleet.waitFor((st) => st.nodes.some((n) => n.name === 'alpha' && n.online), 30_000, 'alpha there');
    await fleet.stopNode('alpha');
    for (const size of [SMALL, SIDE, { width: 640, height: 360 }]) {
      const page = await open(browser, fleet, size), why = page.getByTestId('onboarding').locator('p').first();
      await expect(page.getByTestId('onboard-adopt')).toBeDisabled();
      await expect(why, `at ${size.width}x${size.height}`).toHaveText(size === SMALL ? /own Claude subscription\. alpha is offline/ : /^alpha is offline/, { useInnerText: true });
      await expect(why).toBeInViewport({ ratio: 1 });
      await shot(page, `account-offline-${size.width}`);
      await page.context().close();
    }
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

  test('on a phone the card a count goes to stands clear of the sheet; on its side the dock is clear of the count and of the button, beside a notch too', async ({ browser }) => {
    for (const name of ['one', 'four']) await fleet.ok('POST', `/api/sessions/${(await fleet.session(name)).id}/prompt`, { text: `create file ${'a-folder-of-many/'.repeat(23)}${name}.txt` });
    await fleet.waitFor((st) => st.sessions.filter((s) => s.pendingPermission).length === 2, 20_000, 'two permissions');
    for (const size of [PHONE, SMALL]) {
      const page = await open(browser, fleet, size), sheet = page.getByTestId('needs-you');
      await expect(sheet.locator('.decision')).toHaveCount(1);
      // As high as a long command makes it: on the small phone it reaches where a card would stand if the canvas did not know.
      expect((await sheet.boundingBox())!.height, 'the sheet').toBeGreaterThan(280);
      for (const name of ['one', 'four']) {
        await page.getByTestId('count-needs-you').tap();
        await expect.poll(async () => { const b = await page.getByTestId(`session-card-${name}`).boundingBox(), s = await sheet.boundingBox(); return !!b && !!s && b.y > 0 && b.y + b.height <= s.y; }, { message: `${name} at ${size.width}` }).toBe(true);
      }
      await shot(page, `counted-${size.width}`);
      await page.context().close();
    }
    const page = await open(browser, fleet, SIDE);
    await expect(page.getByTestId('needs-you')).toBeVisible();
    for (const notch of [0, 59]) {
      await (await page.context().newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', { insets: { left: notch, right: notch, bottom: notch ? 21 : 0 } });
      await expect.poll(() => page.evaluate(() => {
        const at = (q: string) => document.querySelector(q)!.getBoundingClientRect();
        return at('[data-testid="needs-you"]').right <= at('.lys-dock').left && at('.lys-dock').right <= at('.hud-controls').left;
      }), { message: `a notch of ${notch}` }).toBe(true);
    }
    // In one row a line to the next zone would run over the names of the one before it.
    expect(await page.locator('.react-flow__edges svg').evaluateAll((all) => all.map((e) => getComputedStyle(e).zIndex).filter((z) => Number(z) > 0))).toEqual([]);
    await shot(page, 'on-its-side');
    await page.context().close();
    for (const name of ['one', 'four']) await fleet.ok('POST', `/api/sessions/${(await fleet.session(name)).id}/answer`, { choice: 2 });
  });

  test('a task that waits for the owner opens its question in the tray, on a phone and on a desktop; it answers nothing by itself', async ({ browser }) => {
    const nodeId = await fleet.nodeId('alpha'), cwd = path.join(fleet.root('alpha'), 'review');
    fs.mkdirSync(cwd);
    const { task } = await fleet.ok<{ task: { id: number } }>('POST', '/api/tasks', { objective: 'look over the notes', output: 'a summary', nodeId, cwd, done: { kind: 'owner' } });
    const worker = `task-${task.id}`, status = async () => (await fleet.ok<{ status: string }>('GET', `/api/tasks/${task.id}`)).status;
    await fleet.waitFor((st) => st.sessions.some((x) => x.name === worker && (x.gate === 'trust' || x.state !== 'spawning')), 20_000, 'its worker');
    if ((await fleet.session(worker)).gate === 'trust') await fleet.ok('POST', `/api/sessions/${(await fleet.session(worker)).id}/trust`);
    await expect.poll(status, { timeout: 20_000 }).toBe('suspended');
    // Its session has ended: the task is a card of its own.
    await fleet.ok('DELETE', `/api/sessions/${(await fleet.session(worker)).id}`);
    // Something else waits before it: the tray does not open at the task by chance.
    await fleet.ok('POST', `/api/sessions/${(await fleet.session('two')).id}/prompt`, { text: 'create file two.txt' });
    for (const size of [PHONE, DESK]) {
      const page = await open(browser, fleet, size), card = page.getByTestId('task-card').filter({ hasText: 'look over the notes' });
      await expect(card).toHaveAttribute('data-tone', 'needs-you', { timeout: 20_000 });
      await expect(card).toContainText('waits for your yes');
      await card.locator('.mc-open').focus();
      await page.keyboard.press('Enter');
      const question = page.getByTestId('needs-you').getByTestId('decision-task');
      await expect(question).toBeInViewport({ ratio: .99 });
      await expect(question).toBeFocused();
      await expect(question.getByTestId('task-confirm')).toBeVisible();
      expect(await page.evaluate(() => location.hash), 'no page opened').toMatch(/^(#\/)?$/);
      await page.keyboard.press('Enter');
      await shot(page, `task-${size.width}`);
      expect(await status(), 'a second Enter answers nothing').toBe('suspended');
      await page.context().close();
    }
  });
});

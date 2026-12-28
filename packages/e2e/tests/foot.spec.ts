// What stands at the foot of a phone's page (UX.md rules 2 and 10): the opened tray, a page, or the conversation with Lysica. Never none of
// them, not for one drawing: the tray says itself whether it is drawn (decisions/Decisions.tsx, onStands), and the page goes by that.
import { test, expect, type Browser, type Page } from '@playwright/test';
import type { DecisionCard } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { login } from '../src/ui.ts';

let fleet: Fleet;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  await fleet.loggedInAccount('alpha', 'main');
  await fleet.readyLysica();
});
test.afterAll(async () => { await fleet?.stop(); });

const SIZES = [[412, 400], [390, 844]] as const;

/** A phone with one card of Lysica's in its tray. `answer`: it is answered, elsewhere. `wrong`: at which changes of the page, looked at before each was drawn, there was
 *  nothing at its foot, or her conversation under what lies over it, since it was last asked. */
async function phone(browser: Browser, [width, height]: readonly [number, number]) {
  const { id } = await fleet.ok<DecisionCard>('POST', '/api/cards', {
    what: `Release the shop at ${width}x${height}?`, why: 'It is ready.', recommend: 'now', undo: 'The last release comes back.',
    options: [{ id: 'now', label: 'Release it', cost: 'a minute' }, { id: 'later', label: 'Wait', cost: 'nothing' }],
  });
  const page: Page = await (await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block', viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })).newPage();
  await login(page, fleet);
  const tray = page.getByTestId('needs-you'), toggle = page.getByTestId('needs-you-toggle'), pane = page.getByTestId('chat-pane');
  await expect(page.getByTestId('lys-input')).toBeVisible();
  await expect(tray).toBeVisible();
  await page.evaluate(() => {
    const w = window as unknown as { __wrong: string[] };
    w.__wrong = [];
    new MutationObserver(() => {
      const over = !!document.querySelector('.tray.open, [data-testid="panel"]'), covered = document.querySelector('[data-testid="chat-pane"]')!.hasAttribute('data-covered');
      if (over !== covered) w.__wrong.push(over ? 'both' : 'neither');
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'data-covered'] });
  });
  return {
    page, tray, toggle, pane, answer: () => fleet.ok('POST', `/api/cards/${id}/answer`, { option: 'now' }),
    wrong: () => page.evaluate(() => (window as unknown as { __wrong: string[] }).__wrong.splice(0)),
  };
}

for (const size of SIZES) {
  const at = size.join('x');
  test(`as the opened tray folds, or what waits in it is answered, her conversation is there again in the same drawing, at ${at}`, async ({ browser }) => {
    const { page, tray, toggle, pane, answer, wrong } = await phone(browser, size);
    await toggle.tap();
    await expect(pane, 'under the opened tray').toBeHidden();
    await toggle.tap();
    await expect(pane, 'the tray folded').toBeVisible();
    expect(await wrong(), 'as the tray opens and folds').toEqual([]);
    await toggle.tap();
    await expect(pane).toBeHidden();
    // The page counts in steps here, as two of its milliseconds are one at times: nothing in it may go by a clock of its own for the moment the last card stays.
    await page.evaluate(() => { const now = Date.now.bind(Date); Date.now = () => Math.floor(now() / 50) * 50; });
    await answer();
    await expect(tray).toHaveCount(0);
    await expect(pane).toBeVisible();
    expect(await wrong(), 'as the last that waits is answered').toEqual([]);
    await page.context().close();
  });

  test(`back from a page to the opened tray as its last question was just answered, her conversation is there at once, not when that card's moment is over, at ${at}`, async ({ browser }) => {
    const { page, tray, toggle, pane, answer, wrong } = await phone(browser, size), go = (to: string) => page.evaluate((hash) => { location.hash = hash; }, to);
    await toggle.tap();
    await expect(pane).toBeHidden();
    await go('#/list');
    await expect(page.getByTestId('panel')).toHaveCount(1);
    await answer();
    await go('#/');
    await expect(pane).toBeVisible();
    await expect(tray).toHaveCount(0);
    expect(await wrong()).toEqual([]);
    await page.context().close();
  });
}

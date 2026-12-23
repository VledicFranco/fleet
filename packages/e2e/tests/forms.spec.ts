// A form on the smallest phone: it says why it cannot start where the owner looks, a wrong tap takes no words with it, the
// tap that opened a dialog does not close it, a reload costs no second Back, and what a start does when it ends later than
// the owner waited. And a login from the phone alone: the way to its page comes into sight above the keys that asked for it.
import { test, expect, type Page } from '@playwright/test';
import type { AccountInfo } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { expectScreen, login, openSession } from '../src/ui.ts';

// It holds a request back, which a page the service worker has taken can slip past (README, «Boundary»).
test.use({ serviceWorkers: 'block', viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });

let fleet: Fleet;
test.beforeAll(async () => { fleet = await Fleet.start({ nodes: ['alpha'] }); });
test.afterAll(async () => { await fleet?.stop(); });

const WORDS = 'Read the three reports in this folder, compare what they say of the prices, and write me what to do. '.repeat(4).trim();
/** An account to start sessions with, and a secret: there whichever of these runs first. */
async function ready(): Promise<void> {
  if (!await fleet.account('main')) await fleet.loggedInAccount('alpha', 'main');
  await fleet.ok('PUT', '/api/vault/SHOP_KEY', { value: 'not-a-secret' });
}
/** The vault, as a phone's menu opens it. */
async function vault(page: Page): Promise<void> {
  await page.getByTestId('nav-menu').tap();
  await page.getByTestId('nav-vault').tap();
  await expect(page.getByTestId('vault-row-SHOP_KEY')).toBeVisible();
  await page.waitForTimeout(500); // what just opened takes no tap
}
/** Two taps on one place, as a finger that hits twice. */
async function twice(page: Page, testId: string, apart = 80): Promise<void> {
  const b = (await page.getByTestId(testId).first().boundingBox())!, at = [b.x + b.width / 2, b.y + b.height / 2] as const;
  await page.touchscreen.tap(...at);
  await page.waitForTimeout(apart);
  await page.touchscreen.tap(...at);
}

test('with no account New session says so where it opens, with the way to add one, and beside Start', async ({ page }) => {
  await login(page, fleet);
  await page.getByTestId('new-session').click();
  await expect(page.getByTestId('ns-submit')).toBeDisabled();
  await expect(page.getByTestId('ns-no-account')).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('ns-add-account')).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('ns-why')).toHaveText('No account is ready on alpha.');
  await expect(page.getByTestId('ns-why')).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: test.info().outputPath('01-no-account.png'), animations: 'disabled' });
});

test('a login from the phone alone: the way to its page is in sight as soon as it is asked for, and only then', async ({ page }) => {
  const a = await fleet.ok<AccountInfo>('POST', '/api/accounts', { nodeId: await fleet.nodeId('alpha'), name: 'mine' });
  const s = await fleet.ok<{ id: string }>('POST', `/api/accounts/${a.id}/login`);
  await login(page, fleet);
  await openSession(page, fleet, s.id);
  await expectScreen(page, /Choose the text style/);
  await page.getByTestId('key-enter').tap();
  await expectScreen(page, /Select login method:/);
  await expect(page.getByTestId('login-open')).toHaveCount(0);
  await page.getByTestId('key-enter').tap();
  await expectScreen(page, /Paste code here if prompted/);
  await expect(page.getByTestId('login-open')).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('login-copy')).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: test.info().outputPath('02-login.png'), animations: 'disabled' });
  await fleet.ok('DELETE', `/api/sessions/${s.id}`);
});

test('a double tap on what opens a dialog leaves it open, and one on «Reveal» shows the secret and leaves it shown', async ({ page }) => {
  await ready();
  await login(page, fleet);
  await vault(page);
  const reveal = page.getByTestId('vault-reveal-dialog');
  await twice(page, 'vault-reveal');
  await page.waitForTimeout(600);
  await expect(reveal).toBeVisible();
  // Twice on «Reveal»: the secret is shown, and stays.
  await twice(page, 'vault-reveal-submit');
  await page.waitForTimeout(600);
  await expect(reveal.getByTestId('vault-reveal-value')).toHaveValue('not-a-secret');
  await expect(page.getByTestId('toast')).toHaveCount(0);
  await page.touchscreen.tap(180, 6); // beside it
  await expect(reveal).toHaveCount(0);
});

test('a wrong tap takes no words: a first prompt is there again, after a reload too, and the form says that it is', async ({ page }) => {
  await ready();
  await login(page, fleet);
  await page.getByTestId('new-session').click();
  await page.getByTestId('ns-prompt').fill(WORDS);
  await page.goBack();
  await expect(page.getByTestId('new-session-dialog')).toHaveCount(0);
  await page.reload();
  await page.getByTestId('new-session').click();
  await expect(page.getByTestId('ns-prompt')).toHaveValue(WORDS);
  await expect(page.getByTestId('ns-kept')).toBeVisible();
  await page.getByTestId('ns-prompt').scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('03-words-back.png'), animations: 'disabled' });
});

test('the page loaded again with a dialog open: one Back leaves the panel under it', async ({ page }) => {
  await ready();
  await login(page, fleet);
  await vault(page);
  await page.getByTestId('vault-reveal').first().click();
  await expect(page.getByTestId('vault-reveal-dialog')).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('vault-row-SHOP_KEY')).toBeVisible();
  await expect(page.getByTestId('vault-reveal-dialog')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (history.state as { dialog?: boolean } | null)?.dialog ?? false)).toBe(false);
  await page.goBack();
  await expect(page.getByTestId('panel')).toHaveCount(0);
});

test('a start that ends after the owner went on leaves them where they are, and says where it is', async ({ page }) => {
  await ready();
  await login(page, fleet);
  let go = () => {};
  const held = new Promise<void>((r) => { go = r; });
  const sent: unknown[] = [];
  await page.route('**/api/sessions', async (route) => {
    if (route.request().method() === 'POST') { sent.push((route.request().postDataJSON() as { prompt?: string }).prompt); await held; }
    await route.continue();
  });
  await page.getByTestId('new-session').click();
  await page.getByTestId('ns-prompt').fill('hello from the phone');
  await page.getByTestId('ns-submit').click();
  await expect(page.getByTestId('ns-submit')).toHaveText(/Starting/);
  await page.goBack();
  await expect(page.getByTestId('new-session-dialog')).toHaveCount(0);
  await page.getByTestId('new-session').click();
  await expect(page.getByTestId('ns-prompt')).toHaveValue('');
  await page.getByTestId('ns-prompt').fill(WORDS);
  go();
  const told = page.getByTestId('toast').filter({ hasText: 'started' });
  await expect(told).toBeVisible();
  await expect(page.getByTestId('ns-prompt')).toHaveValue(WORDS);
  expect(new URL(page.url()).hash).toMatch(/^(#\/)?$/);
  await page.screenshot({ path: test.info().outputPath('04-started.png'), animations: 'disabled' });
  await told.getByTestId('toast-open').click();
  await page.waitForURL(/#\/session\//);
  await expect(page.getByTestId('new-session-dialog')).toHaveCount(0);
  expect(sent).toEqual(['hello from the phone']);
});

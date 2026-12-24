// A form on the smallest phone: it says why it cannot start where the owner looks, a wrong tap takes no words with it, the
// tap that opened a dialog does not close it, a reload costs no second Back, and what a start does when it ends later than
// the owner waited. And a login from the phone alone: the way to its page comes into sight above the keys that asked for it.
import net from 'node:net';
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
/**
 * Two taps on one place, as a finger that hits twice, the second once `came` shows what the first brought. The page's own clock
 * stands still from one to the other: on a busy computer they would else be further apart than a double tap is.
 */
async function twice(page: Page, testId: string, came: () => Promise<void>): Promise<void> {
  const b = (await page.getByTestId(testId).first().boundingBox())!, at = [b.x + b.width / 2, b.y + b.height / 2] as const;
  await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 1000);
  await page.touchscreen.tap(...at);
  await came();
  await page.touchscreen.tap(...at);
  await page.clock.resume();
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
  await page.clock.install();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']); // so that a tap on «Copy» would be told
  await login(page, fleet);
  await vault(page);
  const reveal = page.getByTestId('vault-reveal-dialog');
  await twice(page, 'vault-reveal', () => expect(reveal).toBeVisible());
  await page.waitForTimeout(600);
  await expect(reveal).toBeVisible();
  // Twice on «Reveal»: the secret is shown, and stays.
  await twice(page, 'vault-reveal-submit', () => expect(reveal.getByTestId('vault-reveal-value')).toBeVisible());
  await page.waitForTimeout(600);
  await expect(reveal.getByTestId('vault-reveal-value')).toHaveValue('not-a-secret');
  expect(await page.getByTestId('toast').count(), 'asked once: a toast goes by itself').toBe(0);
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
  await page.getByTestId('ns-kept-over').tap();
  await expect(page.getByTestId('ns-prompt')).toHaveValue('');
  await page.screenshot({ path: test.info().outputPath('03-started-over.png'), animations: 'disabled' });
  await page.getByTestId('toast-undo').tap();
  await expect(page.getByTestId('ns-prompt')).toHaveValue(WORDS);
  await expect(page.getByTestId('ns-kept')).toBeVisible();
  // As after a start nobody answered, of a session with a long name: said in full beside a whole button, and gone without moving the box.
  await page.evaluate((words) => localStorage.setItem('fleet.draft.new-session.lost', JSON.stringify([{ words, name: 'x'.repeat(64), id: 'lost' }])), WORDS);
  await page.reload();
  await page.getByTestId('new-session').click();
  await expect(page.getByTestId('ns-kept')).toContainText('No answer came back about xxx');
  // On its way in it takes no tap, for a time by the clock, and it moves: that begins with its first drawn frame, on a busy computer later than the clock's end.
  await expect(page.getByTestId('new-session-dialog')).not.toHaveClass(/arriving/);
  await page.getByTestId('new-session-dialog').evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));
  const over = page.getByTestId('ns-kept-over'), box = page.getByTestId('ns-prompt');
  expect(await over.evaluate((e) => e.scrollWidth <= e.clientWidth), 'its words fit in it').toBe(true);
  await box.scrollIntoViewIfNeeded();
  const at = (await box.boundingBox())!.y;
  await over.tap();
  await expect(page.getByTestId('ns-kept')).toHaveCount(0);
  expect((await box.boundingBox())!.y).toBe(at);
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
  const sent: Array<{ prompt?: string }> = [];
  await page.route('**/api/sessions', async (route) => {
    if (route.request().method() === 'POST') { sent.push(route.request().postDataJSON() as (typeof sent)[number]); await held; }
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
  const [toast, open] = [(await told.boundingBox())!, (await told.getByTestId('toast-open').boundingBox())!];
  expect(toast.x + toast.width - open.x - open.width, '«Open» stands at its right edge, as «Undo» does').toBeLessThanOrEqual(12);
  await told.getByTestId('toast-open').click();
  await page.waitForURL(/#\/session\//);
  await expect(page.getByTestId('new-session-dialog')).toHaveCount(0);
  expect(sent.map((s) => s.prompt)).toEqual(['hello from the phone']);
});

test('a start whose answer never came: found where it runs, and never there as unsent, not in a page loaded again either', async ({ page }) => {
  await ready();
  await login(page, fleet);
  // A start waits on the line until it is let go: the hub starts it then, and its answer is lost.
  const onTheirWay: Array<() => void> = [];
  await page.route('**/api/sessions', async (route) => {
    if (route.request().method() !== 'POST') { await route.continue(); return; }
    await new Promise<void>((r) => { onTheirWay.push(r); });
    await route.fetch();
    await route.abort('connectionreset').catch(() => undefined); // to a page that is gone
  });
  const went = (n: number) => expect.poll(() => onTheirWay.length).toBe(n);
  const form = async () => { await page.getByTestId('new-session').click(); await expect(page.getByTestId('ns-prompt')).toBeVisible(); };
  await form();
  await page.getByTestId('ns-name').fill('reloaded');
  await page.getByTestId('ns-prompt').fill(WORDS);
  await page.getByTestId('ns-submit').click();
  await went(1);
  await expect(page.getByTestId('ns-submit')).toHaveText(/Starting/);
  await page.reload();
  await form();
  await expect(page.getByTestId('ns-prompt')).toHaveValue('');
  await expect(page.getByTestId('ns-kept')).toHaveCount(0);
  onTheirWay[0]();
  await page.getByTestId('ns-name').fill('answerless');
  await page.getByTestId('ns-prompt').fill('hello from the phone');
  await page.getByTestId('ns-submit').click();
  await went(2);
  await page.goBack();
  await expect(page.getByTestId('new-session-dialog')).toHaveCount(0);
  onTheirWay[1]();
  await expect(page.getByTestId('toast').filter({ hasText: 'answerless started' })).toBeVisible();
  await form();
  await expect(page.getByTestId('ns-prompt')).toHaveValue('');
  await expect(page.getByTestId('ns-kept')).toHaveCount(0);
  const { sessions } = await fleet.state();
  expect(sessions.filter((s) => s.name === 'reloaded' || s.name === 'answerless').map((s) => s.name).sort()).toEqual(['answerless', 'reloaded']);
});

test('a line that is cut before any answer: the browser sends the start again by itself, and one session starts', async ({ page }) => {
  await ready();
  // Between the page and the hub: what asks for a start goes through, and the first three times nothing comes back.
  let came = 0;
  const open = new Set<net.Socket>();
  const line = net.createServer((from) => {
    const to = net.connect(fleet.port, '127.0.0.1');
    for (const [a, b] of [[from, to], [to, from]]) { open.add(a); a.on('error', () => undefined).on('close', () => { open.delete(a); b.destroy(); }); }
    to.pipe(from);
    from.on('data', (d) => {
      to.write(d);
      if (!d.toString('latin1', 0, 19).startsWith('POST /api/sessions ') || ++came > 3) return;
      to.unpipe(from);
      setTimeout(() => from.resetAndDestroy(), 200);
    });
  });
  await new Promise<void>((r) => { line.listen(0, '127.0.0.1', r); });
  try {
    await page.goto(`http://127.0.0.1:${(line.address() as net.AddressInfo).port}`);
    await page.getByTestId('new-session').click();
    await page.getByTestId('ns-name').fill('cut');
    await page.getByTestId('ns-prompt').fill('hello from the phone');
    await page.getByTestId('ns-submit').click();
    await page.waitForURL(/#\/session\//);
    await expect.poll(() => came, 'the browser sent it again').toBeGreaterThan(1);
    await page.waitForTimeout(1500); // for the sessions that must not come
    const { sessions } = await fleet.state(), cut = sessions.filter((s) => s.name === 'cut');
    expect(cut).toHaveLength(1);
    expect(page.url()).toContain(cut[0].id);
  } finally { line.close(); for (const s of open) s.destroy(); }
});

// On a 360 px phone, what a session's panel and the list show of what somebody named stays on the screen and whole (UX.md,
// cut text): the Move-to menu beside a long account, a long browser profile's and secrets' chips, the terminal's title, what
// the timeline says of a long prompt, and Continue login for a long account. A menu is the one thing that cuts, by itself,
// and its list shows each account whole.
import { test, expect, type Locator } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import type { AccountInfo } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { drawnIn, login, openSession } from '../src/ui.ts';

let fleet: Fleet;
test.beforeAll(async () => { fleet = await Fleet.start({ nodes: ['alpha'] }); });
test.afterAll(async () => { await fleet?.stop(); });

// The longest names the protocol takes, with nothing to break at: an account's 64 letters (messages.ts), a vault name's and a
// browser profile's 64 (names.ts).
const long = (start: string) => (start + 'AndTheCornerOfTheSquareAndItsStorefrontAndItsVansAndMore').slice(0, 64);
const MINE = long('WorkAccountForTheShop'), OTHER = long('SecondAccountForTheShop'), WAITS = long('ThirdAccountStillLogging');
const PROFILE = long('BrowserProfileForTheShop'), SECRETS = [long('SHOP_KEY_FOR_THE_TILL'), long('TILL_KEY_FOR_THE_SHOP')];
const NAME = 'TheCornerShopOfTheSquareAndItsStorefrontWorktree', FOLDER = 'TheCornerShopWorktreeForTheStorefrontAndTheVans';
const SAID = 'RemembertheordersofthecornershopfromMondaytoSundayandeveryvanthatcarriesthem';

test('a session\'s panel and the list keep what somebody named on a phone\'s screen, whole', async ({ page }) => {
  expect([MINE, OTHER, WAITS, PROFILE, ...SECRETS].map((n) => n.length)).toEqual([64, 64, 64, 64, 64, 64]);
  const mine = await fleet.loggedInAccount('alpha', MINE);
  await fleet.loggedInAccount('alpha', OTHER);
  // A login left open: the list offers to continue it.
  const waits = await fleet.ok<AccountInfo>('POST', '/api/accounts', { nodeId: await fleet.nodeId('alpha'), name: WAITS });
  await fleet.ok('POST', `/api/accounts/${waits.id}/login`);
  for (const name of SECRETS) await fleet.ok('PUT', `/api/vault/${name}`, { value: 'x' });
  const cwd = path.join(fleet.root('alpha'), FOLDER);
  fs.mkdirSync(cwd, { recursive: true });
  const s = await fleet.readyWorker('alpha', NAME, { accountId: mine.id, cwd, secrets: SECRETS, browser: { profile: PROFILE } });
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: SAID });
  await expect.poll(async () => (await fleet.session(NAME)).lastPrompt).toBe(SAID);

  await page.setViewportSize({ width: 360, height: 740 });
  await login(page, fleet);
  const body = page.getByTestId('panel').locator('.panel-body');
  const sideways = () => body.evaluate((e) => e.scrollWidth - e.clientWidth);
  const whole = async (where: string, el: Locator, lines = true) => {
    const drawn = await drawnIn(el), said = `${where}: «${await el.textContent()}»`;
    if (lines) expect(drawn.lines, `${said} on more than one line`).toBeGreaterThan(1);
    expect(drawn.past, `${said} inside what holds it`).toBeLessThanOrEqual(1);
    expect(drawn.hidden, `${said} with nothing hidden at its foot`).toBeLessThanOrEqual(1);
  };

  await openSession(page, fleet, s.id);
  const panel = page.getByTestId('panel');
  await expect.poll(sideways, { message: 'how far the session\'s panel scrolls sideways' }).toBeLessThanOrEqual(1);
  await expect(panel.getByTestId('session-browser').locator('.chip')).toHaveText(`browser: ${PROFILE}`);
  await whole('the browser profile', panel.getByTestId('session-browser').locator('.chip'));
  await expect(panel.getByTestId('session-secret')).toHaveText(SECRETS);
  for (const [i, name] of SECRETS.entries()) await whole(`the secret ${name}`, panel.getByTestId('session-secret').nth(i));
  await expect(panel.locator('.term-title')).toHaveText(`${FOLDER} — ${NAME}`);
  await whole('the terminal\'s title', panel.locator('.term-title'));
  // The prompt is said by more than one event (it was sent, it was received): any one of them, as it is.
  const said = panel.getByTestId('session-events').locator('.ev-detail').filter({ hasText: new RegExp(`^${SAID}$`) }).first();
  await expect(said).toHaveText(SAID);
  await whole('what the timeline says of the prompt', said);
  // The menu cuts its own line and lists every account whole; it, and its control, stay on the screen.
  const menu = panel.getByTestId('handoff-account');
  await expect(menu.locator('option')).toContainText([OTHER]);
  await whole('the Move-to menu', menu, false);
  await whole('the Move-to control', menu.locator('..'), false);
  await whole('Hand off', panel.getByTestId('handoff-submit'), false);

  // A phone's bar keeps no button for the list (TopBar.tsx): it is opened by its route.
  await page.goto(`${fleet.url}/#/list`);
  const go = page.getByTestId('continue-login');
  await expect(go).toHaveText(`Continue login: ${WAITS}`);
  await expect.poll(sideways, { message: 'how far the list scrolls sideways' }).toBeLessThanOrEqual(1);
  await whole('Continue login', go);
});

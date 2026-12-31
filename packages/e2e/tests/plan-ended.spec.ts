// An account whose plan has ended or is unpaid, which Claude Code refuses at every turn: work goes on on another one, the owner sees one thing that waits for them, with where to mend it, and Lysica's line
// never says that she is ready for orders where nobody can take one.
import { test, expect } from '@playwright/test';
import { Fleet } from '../src/harness.ts';
import { login, openPanel, openSession, widerLetters } from '../src/ui.ts';
import type { AccountInfo } from '@fleet/protocol';

let fleet: Fleet;
let first: AccountInfo;
const LEFT = { weekPct: 5, sessionPct: 5 };
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  first = await fleet.loggedInAccount('alpha', 'first');
});
test.afterAll(async () => { await fleet?.stop(); });

test('PLAN-ENDED: refused, she goes on on the other account and only the refused one asks for the owner, once; both refused, her line says why and nothing more is typed; paid for, a check brings it back', async ({ page }) => {
  const her = await fleet.readyLysica();
  const worker = await fleet.readyWorker('alpha', 'shop', { accountId: first.id, autoRotate: true }), second = await fleet.loggedInAccount('alpha', 'second');
  fleet.setFakeUsage(first, { ...LEFT, refused: true });
  for (const { id } of [worker, her]) await fleet.ok('POST', `/api/sessions/${id}/prompt`, { text: 'step one' });
  for (const name of ['shop', 'Lysica']) await expect.poll(async () => { const s = await fleet.session(name); return [s.accountId, s.state, s.lastMessage]; }, { message: name }).toEqual([second.id, 'idle', 'Echo: continue']);
  const { status, depletedUntil } = await fleet.account('first');
  expect([status, depletedUntil], 'with no time at which it ends').toEqual(['depleted', null]);

  await login(page, fleet);
  const tray = page.getByTestId('needs-you'), count = page.getByTestId('needs-you-toggle').locator('b'), herLine = page.getByTestId('lys-status');
  await expect(count).toHaveText('1');
  await expect(tray.getByTestId('need-account-first')).toContainText('cannot be used: its plan has ended, or a payment is past due');
  await expect(tray.getByTestId('need-billing')).toHaveText(/Open billing.*claude\.ai/);
  const card = page.getByTestId('account-card-first');
  await expect(card).toHaveAttribute('data-tone', 'needs-you');
  await expect(card).toContainText('plan ended or unpaid');
  await expect(card).not.toContainText('%');
  // Whole, on a wide screen and on a phone, also where letters are wider than here.
  const cut = () => card.locator('.mc-mid-text').evaluate((e) => [e, ...e.children].filter((x) => x.scrollWidth > x.clientWidth + 1 || x.scrollHeight > x.clientHeight + 1 || x.getBoundingClientRect().bottom > e.closest('article')!.getBoundingClientRect().bottom).map((x) => (x as HTMLElement).innerText));
  await expect(card.locator('.mc-mid-text')).toBeVisible();
  expect(await cut()).toEqual([]);
  await expect(herLine).toContainText(/Ready for orders|Keeping watch/);
  await page.screenshot({ path: test.info().outputPath('one-refused.png'), animations: 'disabled' });

  // The other one's too: nobody can take her on.
  fleet.setFakeUsage(second, { ...LEFT, refused: true });
  for (const { id } of [worker, her]) await fleet.ok('POST', `/api/sessions/${id}/prompt`, { text: 'step two' });
  await fleet.waitFor((st) => [worker, her].every((x) => st.sessions.some((s) => s.id === x.id && s.state === 'limited')), 60_000, 'both refused');
  await expect(herLine).toHaveText('Plan ended or unpaid, no other account is free');
  await expect(count, 'each account once, and not what stopped on it').toHaveText('2');
  await page.screenshot({ path: test.info().outputPath('both-refused.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(tray.getByTestId('need-account-first')).toBeInViewport();
  await page.screenshot({ path: test.info().outputPath('both-refused-phone.png'), animations: 'disabled' });
  await expect(card.locator('.mc-mid-text')).toBeVisible();
  expect(await cut()).toEqual([]);
  await widerLetters(page);
  expect(await cut()).toEqual([]);
  // A press in a menu leaves the focus on the menu's button. Safari gives it to no button or link but to what is around, and a menu that lost it would close under the press, with nothing done.
  const presses = async (menu: string, item: string) => {
    await page.getByTestId(menu).click();
    await page.getByTestId(item).hover();
    await page.mouse.down();
    await expect(page.getByTestId(menu)).toBeFocused();
    await page.mouse.up();
  };
  await presses('nav-menu', 'nav-accounts');
  await expect(page.getByTestId('account-row-first')).toBeVisible();
  await page.goto(`${fleet.url}/#/`);
  await page.reload();
  await page.setViewportSize({ width: 1280, height: 720 });
  await openSession(page, fleet, worker.id);
  await expect(page.getByTestId('limit-banner')).toContainText('pay for its own (claude.ai/settings/billing)');
  const prompts = async () => (await fleet.ok<{ events: Array<{ kind: string }> }>('GET', `/api/sessions/${her.id}/events?limit=500`)).events.filter((e) => e.kind === 'hook.UserPromptSubmit').length;
  const took = await prompts();

  // Paid for: the owner has it looked at, and what stopped can go on there.
  fleet.setFakeUsage(first, LEFT);
  await openPanel(page, 'accounts');
  await expect(page.getByTestId('account-row-first')).toContainText('pay or renew at claude.ai/settings/billing');
  await presses('account-menu-first', 'account-probe-first');
  await expect(page.getByTestId('account-row-first').getByTestId('account-status')).toHaveText('ready');
  await page.goto(`${fleet.url}/#/`);
  await expect(tray.getByTestId('need-account-first')).toHaveCount(0);
  expect(await prompts(), 'nothing was typed to her while nobody could take it').toBe(took);
  await tray.getByTestId('need-Lysica').getByTestId('quick-handoff').click();
  await expect.poll(async () => { const s = await fleet.session('Lysica'); return [s.accountId, s.state]; }).toEqual([first.id, 'idle']);
  await expect(herLine).toContainText(/Ready for orders|Keeping watch/);
});

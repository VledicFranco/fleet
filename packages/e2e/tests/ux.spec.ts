// The guided parts of the UI: first-run onboarding, the New session dialog and its repo picker, adding
// and removing accounts with buttons, and answering what a session needs in one click.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { Fleet } from '../src/harness.ts';
import { login, openSession, expectScreen } from '../src/ui.ts';

let fleet: Fleet;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  const root = fleet.root('alpha');
  fs.mkdirSync(path.join(root, 'zeta-repo', '.git'), { recursive: true });
  fs.mkdirSync(path.join(root, 'apps', 'web-app', '.git'), { recursive: true });
  fs.mkdirSync(path.join(root, 'notes'), { recursive: true });
});
test.afterAll(async () => { await fleet?.stop(); });
test.describe.configure({ mode: 'serial' });

test('first run: the page invites you to connect an account, and New session explains why it cannot start yet', async ({ page }) => {
  await login(page, fleet);
  await expect(page.getByTestId('onboarding')).toContainText('Connect your first Claude account');
  await expect(page.getByTestId('onboard-adopt')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('01-first-run.png'), fullPage: true, animations: 'disabled' });
  await page.keyboard.press('n');
  await expect(page.getByTestId('new-session-dialog')).toBeVisible();
  await expect(page.getByTestId('ns-no-account')).toContainText('No account is ready on alpha');
  await expect(page.getByTestId('ns-submit')).toBeDisabled();
  await page.screenshot({ path: test.info().outputPath('02-new-session-blocked.png'), animations: 'disabled' });
  // The fix is one click away, in the same place.
  await page.getByTestId('ns-add-account').click();
  await expect(page.getByTestId('add-account-dialog')).toBeVisible();
  await expect(page.getByTestId('acc-adopt-default')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('03-add-account.png'), animations: 'disabled' });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('add-account-dialog')).toHaveCount(0);
});

test('add an already logged-in account with a button, then remove it with a button (its folder is left alone)', async ({ page }) => {
  // A config folder that is already logged in (what `claude /login` leaves behind), outside Fleet's data.
  const seed = await fleet.loggedInAccount('alpha', 'seed');
  const existing = path.join(fleet.dir, 'my-claude-config');
  fs.cpSync(seed.configDir, existing, { recursive: true });

  await login(page, fleet);
  await page.getByTestId('add-account').click();
  await page.getByTestId('acc-name').fill('adopted');
  await page.getByTestId('acc-advanced').click();
  await page.getByTestId('acc-adopt').fill(existing);
  await page.getByTestId('acc-adopt-submit').click();
  const row = page.getByTestId('account-row-adopted');
  await expect(row.getByTestId('account-status')).toHaveAttribute('data-status', 'ready');
  await expect(page.getByTestId('toast').filter({ hasText: 'adopted is ready' })).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('04-accounts.png'), fullPage: true, animations: 'disabled' });

  await page.getByTestId('account-remove-adopted').click();
  await expect(page.getByTestId('confirm-dialog')).toContainText('left exactly as it is');
  await page.getByTestId('confirm-yes').click();
  await expect(page.getByTestId('account-row-adopted')).toHaveCount(0);
  expect(fs.existsSync(path.join(existing, '.fake-credentials.json'))).toBe(true);
  expect((await fleet.state()).accounts.map((a) => a.name)).toEqual(['seed']);
});

test('repo picker: git repos first, type to filter, arrow keys to choose; the session is named after the folder', async ({ page }) => {
  await login(page, fleet);
  await page.getByTestId('new-session').click();
  await page.getByTestId('ns-cwd-toggle').click();
  const names = await page.getByTestId('ns-cwd-option').locator('.combo-name').allTextContents();
  // Root first ("whole folder"), then git repos, then plain folders.
  expect(names[0]).toBe(path.basename(fleet.root('alpha')));
  expect(names.indexOf('zeta-repo')).toBeLessThan(names.indexOf('notes'));
  expect(names).toContain('web-app');
  await page.screenshot({ path: test.info().outputPath('05-repo-picker.png'), animations: 'disabled' });
  await page.getByTestId('ns-cwd').fill('web');
  await expect(page.getByTestId('ns-cwd-option')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('ns-cwd')).toHaveValue(path.join(fleet.root('alpha'), 'apps', 'web-app'));
  await expect(page.getByTestId('ns-name')).toHaveAttribute('placeholder', 'web-app');
  await expect(page.getByTestId('ns-autorotate')).toBeChecked();
  await page.getByTestId('ns-prompt').fill('hello from the dialog');
  await page.keyboard.press('ControlOrMeta+Enter');
  await page.waitForURL(/#\/session\//);
  const s = await fleet.session('web-app');
  expect(s.cwd).toBe(path.join(fleet.root('alpha'), 'apps', 'web-app'));
  expect(s.autoRotate).toBe(true);

  // The trust question is one button on the session page (verified answer, not blind keys).
  await expect(page.getByTestId('gate-banner')).toContainText('do you trust this folder');
  await page.screenshot({ path: test.info().outputPath('06-trust-banner.png'), animations: 'disabled' });
  await page.getByTestId('trust-folder').click();
  await expect(page.getByTestId('gate-banner')).toHaveCount(0);
  await expect(page.getByTestId('session-last-message')).toContainText('Echo: hello from the dialog');

  // Next time the same folder is offered first, tagged "recent".
  await page.getByTestId('back-to-fleet').click();
  await page.getByTestId('new-session').click();
  await expect(page.getByTestId('ns-cwd')).toHaveValue(s.cwd);
  await page.getByTestId('ns-cwd-toggle').click();
  await expect(page.getByTestId('ns-cwd-option').first()).toContainText('recent');
});

test('"Needs you": trust a folder and approve a permission from the fleet page, without opening the session', async ({ page }) => {
  const cwd = path.join(fleet.root('alpha'), 'zeta-repo');
  const s = await fleet.ok<{ id: string }>('POST', '/api/sessions', { nodeId: await fleet.nodeId('alpha'), cwd, name: 'zeta' });
  await login(page, fleet);
  const need = page.getByTestId('need-zeta');
  await expect(need).toContainText('trust');
  await need.getByTestId('quick-trust').click();
  await expect(page.getByTestId('session-card-zeta').getByTestId('state-badge')).toHaveAttribute('data-state', 'idle');
  await expect(page.getByTestId('need-zeta')).toHaveCount(0);

  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'create file quick.txt' });
  await expect(need).toContainText('Write');
  await page.screenshot({ path: test.info().outputPath('07-needs-you.png'), fullPage: true, animations: 'disabled' });
  await need.getByTestId('quick-approve').click();
  await expect(page.getByTestId('session-card-zeta').getByTestId('last-message')).toContainText('Created quick.txt');
  expect(fs.existsSync(path.join(cwd, 'quick.txt'))).toBe(true);
  // The trust decision is in the audit trail as the owner's.
  const audit = await fleet.ok<{ events: Array<{ kind: string; actor: string; sessionId: string }> }>('GET', '/api/audit?limit=100');
  expect(audit.events.some((e) => e.kind === 'audit.trust' && e.actor === 'human' && e.sessionId === s.id)).toBe(true);
});

test('the trust shortcut is the owner\'s only: the supervisor cannot use it', async () => {
  const s = await fleet.session('zeta');
  const r = await fleet.api('POST', `/api/sessions/${s.id}/trust`, {}, 'supervisor');
  expect(r.status).toBe(403);
});

test('session page and dashboard render in the new design (screenshots for review)', async ({ page }) => {
  await login(page, fleet);
  await expect(page.getByTestId('session-card-zeta')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('08-dashboard.png'), fullPage: true, animations: 'disabled' });
  const s = await fleet.session('zeta');
  await openSession(page, fleet, s.id);
  await expectScreen(page, /Created quick\.txt/);
  await page.screenshot({ path: test.info().outputPath('09-session.png'), fullPage: true, animations: 'disabled' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: test.info().outputPath('10-session-phone.png'), animations: 'disabled' });
  await page.getByTestId('back-to-fleet').click();
  await expect(page.getByTestId('session-card-zeta')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('11-dashboard-phone.png'), fullPage: true, animations: 'disabled' });
});

test('particle background lines up with the pointer on a 2x (Retina) screen', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await login(page, fleet);
  const geo = await page.evaluate(() => {
    const c = document.querySelector('canvas.particles') as HTMLCanvasElement;
    const r = c.getBoundingClientRect();
    return { cssW: r.width, cssH: r.height, left: r.left, top: r.top, backW: c.width, backH: c.height, vw: window.innerWidth, vh: window.innerHeight, dpr: window.devicePixelRatio };
  });
  expect(geo.dpr).toBe(2);
  // Displayed at exactly the window's size; only the backing store is doubled.
  expect({ w: geo.cssW, h: geo.cssH, left: geo.left, top: geo.top }).toEqual({ w: geo.vw, h: geo.vh, left: 0, top: 0 });
  expect({ w: geo.backW, h: geo.backH }).toEqual({ w: geo.vw * 2, h: geo.vh * 2 });

  // The links from nearby dots meet at the pointer: light is drawn there, and not at twice its position.
  const at = { x: 400, y: 300 };
  await page.mouse.move(at.x, at.y);
  const lit = (x: number, y: number) => page.evaluate(({ x, y }) => {
    const c = document.querySelector('canvas.particles') as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(x * 2 - 3, y * 2 - 3, 7, 7).data;
    let sum = 0;
    for (let i = 3; i < d.length; i += 4) sum += d[i];
    return sum;
  }, { x, y });
  await expect.poll(() => lit(at.x, at.y), { message: 'links converge on the pointer' }).toBeGreaterThan(0);
  await page.screenshot({ path: test.info().outputPath('12-particles-retina.png') });
  await ctx.close();
});

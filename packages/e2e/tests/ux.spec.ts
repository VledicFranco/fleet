// The guided parts of the UI: first-run onboarding, the New session dialog and its repo picker, adding
// and removing accounts with buttons, answering what a session needs in one click, and the list that says it all in rows.
// The canvas itself (camera, sizes, keys) is mission.spec.ts; the plugins on it, plugins.spec.ts.
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { Fleet } from '../src/harness.ts';
import { expectScreen, login, openPanel, openSession, picture, showTerminal } from '../src/ui.ts';

// It routes requests, which a page the service worker has taken can slip past (README, «Boundary»).
test.use({ serviceWorkers: 'block' });

let fleet: Fleet;
/** Sixty letters, with nothing to break at. */
const LONG = 'TheStorefrontOfTheCornerShopOnTheSquareAndItsVansForEveryDay';
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  const root = fleet.root('alpha');
  fs.mkdirSync(path.join(root, 'zeta-repo', '.git'), { recursive: true });
  fs.mkdirSync(path.join(root, 'apps', 'web-app', '.git'), { recursive: true });
  fs.mkdirSync(path.join(root, 'notes'), { recursive: true });
  fs.mkdirSync(path.join(root, 'apps', LONG, '.git'), { recursive: true });
});
test.afterAll(async () => { await fleet?.stop(); });
test.describe.configure({ mode: 'serial' });

test('first run: the page invites you to connect an account, and New session explains why it cannot start yet', async ({ page }) => {
  await login(page, fleet);
  await expect(page.getByTestId('onboarding')).toContainText('Connect your first Claude account');
  await expect(page.getByTestId('onboard-adopt')).toBeVisible();
  await picture(page, '01-first-run.png', { fullPage: true, animations: 'disabled' });
  // On a phone its words have the width a panel gives them.
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.getByTestId('onboarding').evaluate((e) => parseFloat(getComputedStyle(e).paddingLeft)), 'the space beside the first words').toBe(16);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.keyboard.press('n');
  await expect(page.getByTestId('new-session-dialog')).toBeVisible();
  await expect(page.getByTestId('ns-no-account')).toContainText('No account is ready on alpha');
  await expect(page.getByTestId('ns-submit')).toBeDisabled();
  await picture(page, '02-new-session-blocked.png');
  // The fix is one click away, in the same place.
  await page.getByTestId('ns-add-account').click();
  await expect(page.getByTestId('add-account-dialog')).toBeVisible();
  await expect(page.getByTestId('acc-adopt-default')).toBeVisible();
  await picture(page, '03-add-account.png');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('add-account-dialog')).toHaveCount(0);
});

test('add an already logged-in account with a button, then remove it with a button (its folder is left alone)', async ({ page }) => {
  // A config folder that is already logged in (what `claude /login` leaves behind), outside Fleet's data.
  const seed = await fleet.loggedInAccount('alpha', 'seed');
  const existing = path.join(fleet.dir, 'my-claude-config');
  fs.cpSync(seed.configDir, existing, { recursive: true });

  await login(page, fleet);
  await openPanel(page, 'accounts');
  await page.getByTestId('add-account').click();
  await page.getByTestId('acc-name').fill('adopted');
  await page.getByTestId('acc-advanced').click();
  await page.getByTestId('acc-adopt').fill(existing);
  await page.getByTestId('acc-adopt-submit').click();
  const row = page.getByTestId('account-row-adopted');
  await expect(row.getByTestId('account-status')).toHaveAttribute('data-status', 'ready');
  await expect(page.getByTestId('toast').filter({ hasText: 'adopted is ready' })).toBeVisible();
  await picture(page, '04-accounts.png', { fullPage: true, animations: 'disabled' });

  // The rare actions are behind one menu: Escape closes it and gives the focus back to its button.
  const menu = page.getByTestId('account-menu-adopted');
  await menu.click();
  await expect(page.getByTestId('account-remove-adopted')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('account-remove-adopted')).toBeHidden();
  await expect(menu).toBeFocused();
  // With the keyboard, and the key held a moment too long: what cannot be undone starts on «Cancel», and neither is pressed by it.
  await menu.press('Enter');
  await page.getByTestId('account-remove-adopted').focus();
  for (let i = 0; i < 4; i++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(page.getByTestId('confirm-dialog')).toContainText('left exactly as it is');
  await expect(page.getByTestId('confirm-no')).toBeFocused();
  await expect(page.getByTestId('account-row-adopted')).toHaveCount(1);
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
  await picture(page, '05-repo-picker.png');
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
  await picture(page, '06-trust-banner.png');
  await page.getByTestId('trust-folder').click();
  await expect(page.getByTestId('gate-banner')).toHaveCount(0);
  await showTerminal(page);
  await expect(page.getByTestId('session-last-message')).toContainText('Echo: hello from the dialog');

  // Next time the same folder is offered first, tagged "recent".
  await page.getByTestId('back-to-fleet').click();
  await page.getByTestId('new-session').click();
  await expect(page.getByTestId('ns-cwd')).toHaveValue(s.cwd);
  await page.getByTestId('ns-cwd-toggle').click();
  await expect(page.getByTestId('ns-cwd-option').first()).toContainText('recent');
});

test('New session opens with its folder in the field, chosen whole: what is typed takes its place, however soon it comes, and never stands behind it', async ({ page }) => {
  await login(page, fleet);
  const cwd = page.getByTestId('ns-cwd'), offered = (await fleet.session('web-app')).cwd;
  /** What the field held at each change of the page, from its very first drawing on. */
  await page.evaluate(() => {
    const seen: string[] = (window as unknown as { seen: string[] }).seen = [];
    new MutationObserver(() => { const e = document.querySelector<HTMLInputElement>('[data-testid="ns-cwd"]'); if (e) seen.push(e.value); }).observe(document.body, { childList: true, subtree: true });
  });
  for (const atOnce of [false, true]) {
    await (atOnce ? page.getByTestId('new-session').click() : page.keyboard.press('n'));
    await cwd.waitFor();
    if (!atOnce) await expect(cwd).toHaveValue(offered);
    await page.keyboard.type('notes');
    await expect(cwd).toHaveValue('notes');
    await page.getByTestId('modal-close').click();
    await expect(cwd).toHaveCount(0);
  }
  expect((await page.evaluate(() => (window as unknown as { seen: string[] }).seen))[0], 'as it is first drawn').toBe(offered);
});

test('New session on a phone: Start is in sight from the first moment and covers nothing that has the focus, and a long folder is named whole', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, fleet);
  await page.getByTestId('new-session').click();
  const start = page.getByTestId('ns-submit'), foot = page.locator('.form-foot');
  await expect(start).toBeInViewport({ ratio: 1 });
  await expect(start).toBeEnabled();
  await page.getByTestId('ns-cwd-toggle').click();
  const option = page.getByTestId('ns-cwd-option').filter({ hasText: LONG }), list = (await page.getByTestId('ns-cwd-list').boundingBox())!;
  await option.scrollIntoViewIfNeeded();
  for (const part of ['.combo-name', '.combo-sub', '.combo-time']) {
    const drawn = await option.locator(part).evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); return { right: r.getBoundingClientRect().right, width: r.getBoundingClientRect().width, cut: e.scrollWidth - e.clientWidth }; });
    expect(drawn.width, `${part} is there`).toBeGreaterThan(0);
    expect([drawn.right <= list.x + list.width, drawn.cut <= 0], `${part} is whole inside the list`).toEqual([true, true]);
  }
  await picture(page, '05b-new-session-phone.png');

  // The smallest phone, field by field with the keyboard, as a phone's «next» walks them. Escape closes the list alone.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('ns-cwd-list')).toHaveCount(0);
  await page.setViewportSize({ width: 360, height: 640 });
  await page.getByTestId('ns-cwd').focus();
  for (let i = 0; i < 40 && !(await start.evaluate((e) => e === document.activeElement)); i++) {
    await page.keyboard.press('Tab');
    const at = await foot.evaluate((e) => { const a = document.activeElement!; return { what: a.getAttribute('data-testid') ?? a.textContent, inFoot: e.contains(a), under: Math.round(a.getBoundingClientRect().bottom - e.getBoundingClientRect().top) }; });
    if (!at.inFoot) expect(at.under, `how far ${at.what} reaches under the foot`).toBeLessThanOrEqual(6);
  }
  await expect(start).toBeFocused();
  await expect(start).toBeInViewport({ ratio: 1 });
});

test('"Needs you": trust a folder and approve a permission over the canvas, without opening the session', async ({ page }) => {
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
  await picture(page, '07-needs-you.png', { fullPage: true, animations: 'disabled' });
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

test('the canvas shows a session beside its computer; one that needs you turns it and the path to it amber', async ({ page }) => {
  await login(page, fleet);
  const map = page.getByTestId('fleet-map');
  const alpha = map.getByTestId('map-computer-alpha');
  await expect(alpha).toHaveAttribute('data-tone', 'quiet');
  const zeta = map.getByTestId('session-card-zeta');
  await expect(zeta).toHaveAttribute('data-tone', 'quiet');
  await expect(page.getByTestId('count-needs-you')).toHaveCount(0);

  const s = await fleet.session('zeta');
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'create file map.txt' });
  await expect(zeta).toHaveAttribute('data-tone', 'needs-you');
  await expect(zeta.getByTestId('state-badge')).toHaveText(/needs approval/);
  await expect(alpha).toHaveAttribute('data-tone', 'needs-you');
  await expect(map.locator('.edge-needs-you')).toHaveCount(1);
  await expect(page.getByTestId('count-needs-you')).toContainText('1');
  // The count is a way there: one press and the card is near enough to read.
  await page.getByTestId('count-needs-you').click();
  await expect(map).toHaveAttribute('data-distance', 'near');
  await expect(zeta.getByTestId('last-message')).toBeInViewport();
  await picture(page, '07b-canvas-needs-you.png');
  await page.getByTestId('need-zeta').getByTestId('quick-approve').click();
  await expect(zeta).toHaveAttribute('data-tone', 'quiet');
  await expect(zeta.getByTestId('last-message')).toContainText('Created map.txt');
  await expect(map.locator('.edge-needs-you')).toHaveCount(0);
  await expect(page.getByTestId('needs-you')).toHaveCount(0);

  // The card opens its session, and closing that gives the canvas back as it was left.
  const before = await page.locator('.react-flow__viewport').getAttribute('style');
  await zeta.getByRole('button', { name: /Open$/ }).click();
  await page.waitForURL(new RegExp(`#/session/${s.id}`));
  await page.getByTestId('back-to-fleet').click();
  await expect(page.getByTestId('panel')).toHaveCount(0);
  expect(await page.locator('.react-flow__viewport').getAttribute('style')).toBe(before);
});

test('everything as a list: the same sessions in rows with their terminals, and what is finished folded away', async ({ page }) => {
  await login(page, fleet);
  await openPanel(page, 'list');
  const row = page.getByTestId('session-row-zeta');
  await expect(row.locator('.preview')).toBeVisible();
  await expect(row.getByTestId('state-badge')).toHaveText(/idle/);
  await picture(page, '08-list.png');
  await row.getByRole('button', { name: 'Open zeta' }).click();
  await page.waitForURL(/#\/session\//);
  // The browser's own Back walks the pages, as everywhere.
  await page.goBack();
  await expect(page.getByTestId('list-view')).toBeVisible();
});

test('Back from a session finds the list where it was left, and closing it gives the keyboard back to what opened it', async ({ page }) => {
  await login(page, fleet);
  await page.setViewportSize({ width: 1280, height: 420 });
  await page.getByTestId('nav-list').press('Enter');
  const body = page.getByTestId('panel').locator('.panel-body'), row = page.getByTestId('session-row-zeta').getByRole('button', { name: 'Open zeta' });
  await expect(page.getByTestId('panel')).toBeFocused();
  await row.evaluate((e) => e.scrollIntoView({ block: 'start' }));
  const at = await body.evaluate((e) => e.scrollTop);
  expect(at, 'the list scrolled down').toBeGreaterThan(20);
  await row.press('Enter');
  await expect(page.getByTestId('panel')).toHaveAccessibleName('zeta');
  await expect(page.getByTestId('panel')).toBeFocused();
  expect(await body.evaluate((e) => e.scrollTop), 'the session from its top').toBe(0);
  await page.goBack();
  await expect(page.getByTestId('list-view')).toBeVisible();
  await expect(page.getByTestId('panel')).toBeFocused();
  await expect.poll(() => body.evaluate((e) => Math.round(e.scrollTop)), { message: 'how far down the list is' }).toBe(Math.round(at));
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('nav-list')).toBeFocused();
  // Where the keyboard is has one look, on what is no button too: the browser's own is a thin line.
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('panel')).toBeFocused();
  await page.locator('.panel-over').evaluate((e) => e.querySelector('.events')!.setAttribute('tabindex', '0'));
  await page.keyboard.press('Shift+Tab');
  const mark = await page.locator('.panel-over .events').evaluate((e) => { (e as HTMLElement).focus(); const st = getComputedStyle(e); return [st.outlineStyle, st.outlineWidth]; });
  expect(mark).toEqual(['solid', '2px']);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('nav-list')).toBeFocused();
  // Closed, and opened anew: from its top.
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('list-view')).toBeVisible();
  expect(await body.evaluate((e) => e.scrollTop)).toBe(0);
});

test('a page has one name: in the menu, as its title and in the list of keys, which a phone does not offer', async ({ page }) => {
  await login(page, fleet);
  const names: string[] = [];
  const links = page.locator('nav .icon-btn[data-testid^="nav-"]:not([data-testid="nav-menu"])');
  for (const l of await links.all()) names.push((await l.getAttribute('aria-label'))!);
  expect(names).toEqual(['Lysica', 'Everything', 'Plugins', 'Claude accounts', 'Computers', 'Vault', 'Audit log']);
  await page.getByRole('button', { name: 'Keyboard shortcuts' }).click();
  for (const n of names) await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' }).getByText(n, { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [i, n] of names.entries()) {
    await page.getByTestId('nav-menu').click();
    if (i === 0) expect(await page.locator('nav .nav-items > *').allTextContents()).toEqual(names);
    await links.nth(i).click();
    // Hers is no panel: her conversation, which is beside the canvas at every address, is called by her name.
    if (n === 'Lysica') {
      await expect(page.getByTestId('nav-lysica')).toHaveAttribute('aria-current', 'page');
      await expect(page.getByTestId('lys-name')).toHaveText(n);
      await expect(page.getByTestId('chat-pane')).toHaveAccessibleName(`The conversation with ${n}`);
      await expect(page.getByTestId('panel')).toHaveCount(0);
      await page.getByTestId('nav-fleet').click();
      await expect.poll(() => page.evaluate(() => location.hash)).toMatch(/^(#\/)?$/);
      continue;
    }
    await expect(page.getByTestId('panel')).toHaveAccessibleName(n);
    await page.getByTestId('back-to-fleet').click();
    await expect(page.getByTestId('panel')).toHaveCount(0);
  }
});

test('session page on a computer and on a phone (screenshots for review)', async ({ page }) => {
  const s = await fleet.session('zeta');
  await openSession(page, fleet, s.id);
  await expectScreen(page, /Created quick\.txt/);
  await picture(page, '09-session.png');
  // What Claude said is set as words are, not as a terminal's.
  expect(await page.getByTestId('session-last-message').evaluate((e) => getComputedStyle(e).fontFamily === getComputedStyle(document.body).fontFamily), 'the last answer in the page\'s own letters').toBe(true);
  // The column at the side ends where the panel does, and what happened has one scroll bar, not one inside another.
  const side = await page.locator('.session-side').evaluate((e) => {
    const body = e.closest('.panel-body')!, events = e.querySelector('.events')!;
    return { past: Math.round(e.getBoundingClientRect().bottom - (body.getBoundingClientRect().bottom - parseFloat(getComputedStyle(body).paddingBottom))), long: e.scrollHeight - e.clientHeight, own: events.scrollHeight - events.clientHeight };
  });
  expect(side.past, 'how far the side column runs past the panel').toBeLessThanOrEqual(1);
  expect(side.long, 'more happened than there is room for').toBeGreaterThan(0);
  expect(side.own, 'what the timeline scrolls by itself').toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 390, height: 844 });
  // The prompt stays in reach, and the rare settings are behind one line.
  await expect(page.getByTestId('composer')).toBeInViewport();
  await expect(page.getByTestId('grant-select')).toBeHidden();
  await page.getByTestId('session-settings').click();
  await expect(page.getByTestId('grant-select')).toBeVisible();
  await picture(page, '10-session-phone.png');
  await page.getByTestId('back-to-fleet').click();
  await expect(page.getByTestId('fleet-map')).toHaveAttribute('data-shape', 'tall');
});

const focused = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.className ?? '');

test('the keyboard alone: a panel and a dialog take it, let nothing behind them have it, and give it back', async ({ page }) => {
  await login(page, fleet);
  await page.getByTestId('nav-vault').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('panel')).toBeFocused();
  await page.getByTestId('vault-add').or(page.getByTestId('vault-add-first')).first().focus();
  const opener = await focused(page);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('vault-name-input')).toBeFocused();
  for (let i = 0; i < 15; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement!.closest('.modal')), `Tab ${i + 1} went behind the dialog`).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(page.getByTestId(opener)).toBeFocused();
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement === document.body || !!document.activeElement!.closest('[data-testid="panel"]')), `Tab ${i + 1} went behind the panel`).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('nav-vault')).toBeFocused();
  // From one panel beside the canvas to the next: it goes back to the button pressed last.
  await page.getByTestId('nav-accounts').press('Enter');
  await expect(page.getByTestId('panel')).toBeFocused();
  await page.getByTestId('nav-computers').press('Enter');
  await expect(page.getByTestId('panel')).toHaveAccessibleName('Computers');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('nav-computers')).toBeFocused();
});

test('the Escape that closes a panel right after its dialog closes it, however soon it comes', async ({ page }) => {
  await login(page, fleet);
  // The dialog's own entry of the history goes a moment after it closes: an Escape for the panel may come before that.
  let length = 0;
  for (let i = 0; i < 5; i++) {
    await page.getByTestId('nav-vault').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('panel')).toBeFocused();
    await page.getByTestId('vault-add').or(page.getByTestId('vault-add-first')).first().focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('vault-name-input')).toBeFocused();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('panel'), `round ${i + 1}`).toHaveCount(0);
    await expect(page.getByTestId('nav-vault')).toBeFocused();
    // Each round steps back to where it began: a panel put in the canvas's place (replace) would leave one entry more.
    const now = await page.evaluate(() => history.length);
    if (i === 0) length = now; else expect(now, `round ${i + 1}`).toBe(length);
  }
  // And Back walks the pages as before.
  await page.getByTestId('nav-accounts').press('Enter');
  await expect(page.getByTestId('panel')).toHaveAccessibleName('Claude accounts');
  await page.goBack();
  await expect(page.getByTestId('panel')).toHaveCount(0);
});

test('the keyboard alone: Tab goes past the terminal, Enter goes into it and F6 comes out', async ({ page }) => {
  const s = await fleet.session('zeta');
  await login(page, fleet);
  await openSession(page, fleet, s.id);
  const frame = page.getByTestId('terminal-frame');
  await frame.focus();
  await page.keyboard.press('Tab');
  await expect(frame).not.toBeFocused();
  expect(await page.evaluate(() => !!document.activeElement!.closest('.xterm')), 'Tab went into the terminal').toBe(false);
  await frame.focus();
  await page.keyboard.press('Enter');
  expect(await page.evaluate(() => !!document.activeElement!.closest('.xterm'))).toBe(true);
  await page.keyboard.type('typed by hand');
  await expectScreen(page, /typed by hand/);
  await page.keyboard.press('F6');
  await expect(frame).toBeFocused();
  await page.keyboard.type('n');
  await expect(page.getByTestId('new-session-dialog'), 'out of the terminal a letter is a shortcut again').toBeVisible();
});

test('a page that cannot be drawn says so in its panel, and the canvas and the other pages go on', async ({ page }) => {
  await page.route('**/api/vault', (r) => r.fulfill({ json: { key: 'file', secrets: 'not a list' } }));
  await login(page, fleet);
  await openPanel(page, 'vault');
  await expect(page.getByTestId('undrawn')).toContainText('«Vault» could not be drawn');
  await picture(page, '13-undrawn.png');
  await page.getByTestId('back-to-fleet').click();
  await expect(page.getByTestId('fleet-map')).toBeVisible();
  await openPanel(page, 'computers');
  await expect(page.getByTestId('undrawn')).toHaveCount(0);
  await page.getByTestId('back-to-fleet').click();
  // What broke it is over: the page is drawn again.
  await page.unroute('**/api/vault');
  await openPanel(page, 'vault');
  await expect(page.getByTestId('panel')).toContainText('Vault');
  await expect(page.getByTestId('undrawn')).toHaveCount(0);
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
  await picture(page, '12-particles-retina.png', {});
  await ctx.close();
});

// The canvas (ADR-017, UX.md rule 13): everything in view at every size it opens in and large enough to press there, the
// camera the owner's once they move it, zones they can put elsewhere, the keyboard, panels that close where they came
// from, and what it says while a computer or the hub is away.
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { Fleet } from '../src/harness.ts';
import { login, openPanel } from '../src/ui.ts';

let fleet: Fleet;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha', 'beta'] });
  await fleet.loggedInAccount('alpha', 'main');
  await fleet.loggedInAccount('beta', 'spare');
  for (const [node, name] of [['alpha', 'api'], ['alpha', 'site'], ['beta', 'notes']]) await fleet.readyWorker(node, name);
  // A name as long as an agent makes them: no page may grow wider for it.
  await fleet.ok('PUT', `/api/vault/${'A_LONG_SECRET_NAME_'.repeat(3)}KEY`, { value: 'e2e-vault-value-long', note: 'for the widths' });
});
test.afterAll(async () => { await fleet?.stop(); });

const camera = (page: Page) => page.locator('.react-flow__viewport').getAttribute('style');
/** Where the camera came to rest: the same place for five frames the browser drew (by the clock, a page that has not drawn yet would look at rest). */
const atRest = (page: Page): Promise<string> => page.locator('.react-flow__viewport').evaluate((el) => new Promise((done) => {
  let last = '', same = 0;
  const look = () => {
    const now = el.getAttribute('style') ?? '';
    same = now === last ? same + 1 : 0;
    last = now;
    if (same >= 5) done(now); else requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}));
interface Size { name: string; width: number; height: number; shape: 'wide' | 'tall' | 'low'; touch?: boolean; scale?: number }
const SIZES: Size[] = [
  { name: 'desktop', width: 1440, height: 900, shape: 'wide' },
  { name: 'big-desktop', width: 2560, height: 1440, shape: 'wide' },
  { name: 'laptop', width: 1280, height: 720, shape: 'wide' },
  { name: 'tablet', width: 820, height: 1180, shape: 'tall', touch: true, scale: 2 },
  { name: 'tablet-on-its-side', width: 1180, height: 820, shape: 'wide', touch: true, scale: 2 },
  { name: 'phone', width: 390, height: 844, shape: 'tall', touch: true, scale: 3 },
  { name: 'small-phone', width: 360, height: 640, shape: 'tall', touch: true, scale: 3 },
  { name: 'phone-on-its-side', width: 844, height: 390, shape: 'low', touch: true, scale: 3 },
];
/** Without motion: where things stand is the same, and the camera is there at once. */
const contextOf = (browser: Browser, s: Size): Promise<BrowserContext> => browser.newContext({
  reducedMotion: 'reduce', viewport: { width: s.width, height: s.height }, ...(s.touch ? { hasTouch: true, isMobile: true, deviceScaleFactor: s.scale } : {}),
});

/**
 * Everything pressed or typed in that offers less than `min` pixels for it, found by asking the page what lies there:
 * half a press to each side of its middle must still be it, so one that another covers counts as too small too. Only what
 * is on top is looked at (a dialog, else a panel that covers the page, else the page). What is drawn on the canvas is as
 * large as the owner zooms, and the terminal's own field is not pressed.
 */
const tooSmall = (page: Page, min: number, letters: number) => page.evaluate(({ min, letters }) => {
  const last = (q: string) => [...document.querySelectorAll(q)].at(-1);
  const top = last('.modal') ?? last('[data-testid="panel"][aria-modal="true"]') ?? document;
  const bad: string[] = [];
  for (const el of top.querySelectorAll<HTMLElement>('button, a[href], summary, input, select, textarea')) {
    if (el.closest('.react-flow, .xterm, [inert]') || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const b = el.getBoundingClientRect(), x = b.x + b.width / 2, y = b.y + b.height / 2, d = min / 2 - 1;
    const isIt = (at: Element | null) => !!at && (el.contains(at) || (at.closest('label') !== null && at.closest('label')!.contains(el)));
    const what = `${el.tagName.toLowerCase()} «${el.getAttribute('aria-label') ?? (el.textContent || el.dataset.testid)}» ${Math.round(b.width)}x${Math.round(b.height)}`;
    const miss = [[0, 0], [-d, 0], [d, 0], [0, -d], [0, d]].filter(([dx, dy]) => !isIt(document.elementFromPoint(x + dx, y + dy)));
    if (miss.length) bad.push(`${what}: not it at ${miss.map((m) => m.join(',')).join(' and ')}`);
    // Whatever the fonts: a link that can break across two lines has, on some screen, its middle between its halves.
    if (el.matches('a') && getComputedStyle(el).display === 'inline') bad.push(`${what}: it can break across two lines`);
    // With Lysica off every link here is in our words: no mark follows one, for it would go to the next line alone.
    if (el.matches('a') && /^\p{P}/u.test(el.nextSibling?.textContent ?? '')) bad.push(`${what}: a mark after it can go to the next line alone`);
    if (el.matches('input:not([type="checkbox"], [type="radio"]), select, textarea') && parseFloat(getComputedStyle(el).fontSize) < letters) bad.push(`${what}: its letters make Safari zoom`);
  }
  return bad;
}, { min, letters });
/** 44 px for a finger, and fields Safari does not zoom into; 24 with a mouse. */
const fits = async (page: Page, s: Pick<Size, 'touch'>, where: string) => {
  // Once everything stands where it goes: a panel slides in, takes its first tap a moment after (kit, useArriving), and the
  // buttons of the canvas move beside it.
  // Asked in every frame: `toHaveCount` would look after 100, 350 and 850 ms, and a panel arrives in 450.
  await page.waitForFunction(() => !document.querySelector('.arriving'), undefined, { timeout: 15_000 });
  await page.waitForFunction(() => !document.getAnimations().some((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity));
  if (!(await page.locator('.modal, [data-testid="panel"][aria-modal="true"]').count())) await atRest(page);
  expect.soft(await tooSmall(page, s.touch ? 44 : 24, s.touch ? 16 : 0), `too small to press: ${where}`).toEqual([]);
};

// local-ci: its top-level blocks stand alone. Each runs after the fleet above has started, and local CI may run them
// in different containers, each with a fleet of its own (docs/standards/local-ci.md). At every size the canvas is only
// looked at, each size in a page of its own; the rest change the fleet, and each counts on what the one before left.
// Where local CI cuts it, only a run of the whole file (`npm run e2e`, GitHub's CI) shows the sizes leave the fleet as the rest need.
test.describe('at every size it opens in', () => {
  for (const s of SIZES) {
    test(`${s.name} (${s.width}x${s.height}): all of it in view and large enough to press, nothing under the page's own controls, nothing scrolls`, async ({ browser }) => {
      const ctx = await contextOf(browser, s);
      const page = await ctx.newPage();
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      await login(page, fleet);
      const map = page.getByTestId('fleet-map');
      await expect(map).toHaveAttribute('data-shape', s.shape);
      await expect(page.getByTestId('map-computer-beta')).toBeAttached();
      await atRest(page);
      const seen = await page.evaluate(() => {
        const box = (e: Element) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, r: r.right, b: r.bottom }; };
        const hud = [...document.querySelectorAll('.hud, .lys-dock')].filter((e) => e.getClientRects().length).map(box);
        const zones = [...document.querySelectorAll('.zone, .mission-lysica')].map(box);
        const root = document.scrollingElement!;
        return { hud, zones, scrolls: root.scrollWidth > innerWidth || root.scrollHeight > innerHeight, w: innerWidth, h: innerHeight };
      });
      expect(seen.scrolls, 'the page itself never scrolls').toBe(false);
      expect(await page.getByTestId('invite-plugins').locator('.btn').evaluateAll((all) => all.filter((b) => b.scrollWidth > b.clientWidth || b.getBoundingClientRect().right > b.parentElement!.getBoundingClientRect().right + 1).map((b) => b.textContent)), 'a name cut, or a button out of its card').toEqual([]);
      expect(seen.zones.length).toBeGreaterThanOrEqual(4); // her, two computers, the machine
      for (const z of seen.zones) {
        expect(z.x, 'in from the left').toBeGreaterThanOrEqual(-1);
        expect(z.y, 'in from the top').toBeGreaterThanOrEqual(-1);
        expect(z.r, 'in from the right').toBeLessThanOrEqual(seen.w + 1);
        expect(z.b, 'in from the bottom').toBeLessThanOrEqual(seen.h + 1);
        for (const h of seen.hud) expect(z.x < h.r - 1 && h.x < z.r - 1 && z.y < h.b - 1 && h.y < z.b - 1, 'a zone lies under a control').toBe(false);
      }
      for (const h of seen.hud) expect(h.x >= -1 && h.r <= seen.w + 1 && h.y >= -1 && h.b <= seen.h + 1, 'a control is off the screen').toBe(true);
      await page.screenshot({ path: test.info().outputPath(`canvas-${s.name}.png`), animations: 'disabled' });
      // One size stands for every screen with a mouse: there the same sheet draws the same buttons.
      const look = s.touch || s.name === 'desktop';
      if (look) await fits(page, s, 'the canvas');
      // Every page opens, is closed by its button, and never makes the screen scroll sideways.
      for (const name of ['lysica', 'list', 'plugins', 'accounts', 'computers', 'vault', 'audit'] as const) {
        const menu = page.getByTestId('nav-menu');
        if (await menu.isVisible()) { await menu.click(); if (look) await fits(page, s, 'the menu'); }
        await openPanel(page, name);
        await page.waitForTimeout(60);
        const wide = await page.evaluate(() => {
          const body = document.querySelector('.panel-body')!;
          return { page: document.scrollingElement!.scrollWidth > innerWidth, body: body.scrollWidth > body.clientWidth + 1 };
        });
        expect(wide, `${name} is wider than the screen`).toEqual({ page: false, body: false });
        if (look) await fits(page, s, name);
        if (look && name !== 'lysica') await page.screenshot({ path: test.info().outputPath(`${name}-${s.name}.png`), animations: 'disabled' });
        await page.getByTestId('back-to-fleet').click();
        await expect(page.getByTestId('panel')).toHaveCount(0);
      }
      await page.goto(`${fleet.url}/#/session/${(await fleet.session('api')).id}`);
      await expect(page.getByTestId('terminal')).toBeVisible();
      if (await page.getByTestId('session-settings').isVisible()) await page.getByTestId('session-settings').click();
      if (look) await fits(page, s, 'a session');
      await page.getByTestId('back-to-fleet').click();
      await page.getByTestId('new-session').click();
      await expect(page.getByTestId('ns-name')).toBeVisible();
      await expect(page.getByTestId('ns-secrets').getByRole('checkbox'), 'a plugin\'s own key is not offered').toHaveCount(1);
      if (look) await fits(page, s, 'the new session form');
      await page.screenshot({ path: test.info().outputPath(`new-session-${s.name}.png`), animations: 'disabled' });
      await page.keyboard.press('Escape');
      expect(errors).toEqual([]);
      await ctx.close();
    });
  }
});

test.describe('in use, one test after another on the same fleet', () => {
  test.describe.configure({ mode: 'serial' });

  test('the camera: nearer, farther, all of it again; moved by the owner it stays theirs while the fleet changes', async ({ page }) => {
    await login(page, fleet);
    const map = page.getByTestId('fleet-map');
    const home = await atRest(page);
    for (let i = 0; i < 9; i++) await page.keyboard.press('-');
    await expect(map).toHaveAttribute('data-distance', 'far');
    // From far a zone is one tile; pressing it goes there.
    await page.getByTestId('zone-tile-beta').click();
    await expect(map).not.toHaveAttribute('data-distance', 'far');
    await expect(page.getByTestId('session-card-notes')).toBeInViewport();
    for (let i = 0; i < 4; i++) await page.keyboard.press('+');
    await expect(map).toHaveAttribute('data-distance', 'near');
    await page.keyboard.press('0');
    await expect.poll(() => camera(page)).toBe(home);

    // Dragged, it stays where the owner left it, also when a card changes or is added.
    const empty = await page.evaluate(() => {
      for (let y = innerHeight - 160; y > 120; y -= 20) for (let x = 60; x < innerWidth - 60; x += 20) {
        if (document.elementFromPoint(x, y)?.classList.contains('react-flow__pane')) return { x, y };
      }
      return null;
    });
    expect(empty, 'a bare spot to hold the canvas by').not.toBeNull();
    await page.mouse.move(empty!.x, empty!.y);
    await page.mouse.down();
    await page.mouse.move(empty!.x + 90, empty!.y - 60, { steps: 6 });
    await page.mouse.up();
    const there = await atRest(page);
    expect(there).not.toBe(home);
    const s = await fleet.session('notes');
    await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'a word' });
    await expect(page.getByTestId('session-card-notes').getByTestId('last-message')).toHaveText('Echo: a word');
    await fleet.readyWorker('beta', 'extra');
    await expect(page.getByTestId('session-card-extra')).toBeAttached();
    expect(await camera(page)).toBe(there);
    // The wheel pans, and with the zoom key held it zooms.
    await page.mouse.wheel(0, 120);
    const panned = await atRest(page);
    expect(panned).not.toBe(there);
    const scale = (v: string | null) => Number(/scale\(([\d.]+)\)/.exec(v ?? '')?.[1]);
    expect(scale(panned)).toBe(scale(there));
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -240);
    await page.keyboard.up('Control');
    expect(scale(await atRest(page))).toBeGreaterThan(scale(there));
    await page.getByTestId('map-fit').click();
    await atRest(page);
    for (const n of ['alpha', 'beta']) await expect(page.getByTestId(`map-computer-${n}`)).toBeInViewport({ ratio: .99 });

    // A tap on a tile is a move like any other: what starts afterwards, and makes the canvas larger, does not take them back.
    const size = () => page.locator('.react-flow__node-zone').evaluateAll((all) => all.map((e) => (e as HTMLElement).style.height).join());
    for (let i = 0; i < 9; i++) await page.keyboard.press('-');
    await expect(map).toHaveAttribute('data-distance', 'far');
    await page.getByTestId('zone-tile-beta').click();
    const tapped = await atRest(page), was = await size();
    await fleet.readyWorker('alpha', 'third');
    await expect(page.getByTestId('session-card-third')).toBeAttached();
    expect(await size(), 'the canvas grew').not.toBe(was);
    expect(await atRest(page)).toBe(tapped);
  });

  test('closing a panel goes back to the canvas it was opened over, and Back never opens it again', async ({ page }) => {
    await login(page, fleet);
    const panel = page.getByTestId('panel');
    const entries = () => page.evaluate(() => history.length);
    const first = await entries();
    const ways: Array<() => Promise<void>> = [() => page.keyboard.press('Escape'), () => page.getByTestId('back-to-fleet').click(), () => page.mouse.click(20, 400), () => page.keyboard.press('f')];
    for (const close of ways) {
      await page.keyboard.press('e');
      await expect(panel).toBeVisible();
      await close();
      await expect(panel).toHaveCount(0);
      await expect.poll(() => page.evaluate(() => location.hash)).toMatch(/^(#\/)?$/);
      expect(await entries(), 'the way back grows by the one panel, however often it is opened').toBe(first + 1);
    }
    // One panel over another: the canvas takes the place of the one that was closed, so Back goes to the other.
    await page.keyboard.press('e');
    await expect(page.getByTestId('list-view')).toBeVisible();
    await page.keyboard.press('c');
    await expect(page.getByTestId('accounts-panel')).toBeVisible();
    // Twice, as an impatient owner does: the second finds nothing to close.
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await page.goBack();
    await expect(page.getByTestId('list-view')).toBeVisible();
    await page.goBack();
    await expect(panel).toHaveCount(0);
    await expect(page.getByTestId('fleet-map')).toBeVisible();
    // Opened by its address, there is no canvas behind it to go back to: it becomes the canvas.
    await page.goto('about:blank');
    await page.goto(`${fleet.url}/#/accounts`);
    await expect(page.getByTestId('accounts-panel')).toBeVisible();
    const there = await entries();
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    expect(await entries()).toBe(there);
    await expect(page.getByTestId('fleet-map')).toBeVisible();
  });

  test('under a panel that covers it the canvas does not move: its keys do nothing there', async ({ page }) => {
    await login(page, fleet);
    await atRest(page);
    await page.keyboard.press('+');
    const mine = await atRest(page);
    await page.keyboard.press('e');
    await expect(page.getByTestId('list-view')).toBeVisible();
    for (const key of ['0', '-', '-', '+', '.']) await page.keyboard.press(key);
    expect(await atRest(page)).toBe(mine);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('panel')).toHaveCount(0);
    expect(await atRest(page), 'it is where the owner left it').toBe(mine);
  });

  for (const s of SIZES.filter((x) => ['desktop', 'tablet-on-its-side'].includes(x.name))) {
    test(`a card's own button is there only while it is large enough to press (${s.touch ? 'a finger' : 'a mouse'}); the card always opens`, async ({ browser }) => {
      const a = await fleet.ok<{ id: string }>('POST', '/api/accounts', { nodeId: await fleet.nodeId('alpha'), name: 'newcomer' });
      const ctx = await contextOf(browser, s);
      const page = await ctx.newPage();
      await login(page, fleet);
      const map = page.getByTestId('fleet-map'), button = page.getByTestId('card-login-newcomer');
      await expect(button).toBeAttached();
      await page.getByTestId('count-needs-you').click();
      await expect(map).toHaveAttribute('data-distance', 'near');
      const seen: Array<{ near: boolean; shown: boolean; high: number }> = [];
      for (let i = 0; i < 6; i++) {
        await atRest(page);
        seen.push(await button.evaluate((e) => ({ near: e.closest('[data-distance]')!.getAttribute('data-distance') === 'near', shown: e.checkVisibility({ visibilityProperty: true }), high: e.getBoundingClientRect().height })));
        await page.keyboard.press('-');
      }
      expect(seen.some((x) => x.shown) && seen.some((x) => !x.shown), JSON.stringify(seen)).toBe(true);
      for (const x of seen) { expect(x.shown).toBe(x.near); if (x.shown) expect(x.high).toBeGreaterThanOrEqual(s.touch ? 39.9 : 24); }
      await page.keyboard.press('0');
      await atRest(page);
      await page.getByTestId('account-card-newcomer').locator('.mc-open').click();
      await expect(page.getByTestId('accounts-panel')).toBeVisible();
      await fleet.ok('DELETE', `/api/accounts/${a.id}`);
      await ctx.close();
    });
  }

  test('zones are moved only in their own mode, by hand or with the arrow keys; they stay there, and go back', async ({ page }) => {
    await login(page, fleet);
    await atRest(page);
    const beta = page.locator('.react-flow__node[data-id]').filter({ has: page.getByTestId('map-computer-beta') });
    const place = () => beta.evaluate((e) => (e as HTMLElement).style.transform);
    const first = await place();
    const grab = async () => {
      const b = (await page.getByTestId('map-computer-beta').locator('.zone-head').boundingBox())!;
      const spot = { x: b.x + b.width * 0.55, y: b.y + b.height / 2 };
      await page.mouse.move(spot.x, spot.y);
      await page.mouse.down();
      await page.mouse.move(spot.x + 40, spot.y + 70, { steps: 8 });
      await page.mouse.up();
    };
    await grab();
    expect(await place(), 'not in that mode, nothing moves').toBe(first);
    await page.keyboard.press('0');
    await atRest(page);
    await page.getByTestId('map-arrange').click();
    await grab();
    await expect.poll(place).not.toBe(first);
    const dragged = await place();
    // The same with the keyboard, for whoever does not drag.
    await page.getByTestId('map-computer-beta').locator('.zone-title').focus();
    await page.keyboard.press('ArrowDown');
    await expect.poll(place).not.toBe(dragged);
    const put = await place();
    await page.getByTestId('map-arrange').click();
    await page.reload();
    await expect(page.getByTestId('map-computer-beta')).toBeAttached();
    await expect.poll(place, { message: 'kept through a reload' }).toBe(put);
    await page.getByTestId('map-arrange').click();
    await page.getByTestId('map-reset').click();
    await expect.poll(place).toBe(first);
    await expect.poll(async () => Object.entries((await fleet.ok<{ values: Record<string, unknown> }>('GET', '/api/state')).values).filter(([k]) => k.startsWith('canvas.wide.')).map(([, v]) => v), { message: 'and the hub knows' }).toEqual([false]);
  });

  test('the keyboard: every page has its letter, Esc goes back, "." walks what needs the owner, and typing is never a shortcut', async ({ page }) => {
    await login(page, fleet);
    for (const [key, name] of [['y', 'lysica'], ['e', 'list'], ['p', 'plugins'], ['c', 'accounts'], ['m', 'computers'], ['v', 'vault'], ['l', 'audit']]) {
      await page.keyboard.press(key);
      await expect(page.getByTestId(`nav-${name}`)).toHaveAttribute('aria-current', 'page');
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('panel')).toHaveCount(0);
    }
    await page.keyboard.press('?');
    await expect(page.getByRole('dialog', { name: 'Keyboard shortcuts' })).toBeVisible();
    await page.keyboard.press('Escape');
    for (const name of ['api', 'notes']) await fleet.ok('POST', `/api/sessions/${(await fleet.session(name)).id}/prompt`, { text: `create file ${name}.txt` });
    await expect(page.getByTestId('count-needs-you')).toContainText('2');
    // The card in the middle of the canvas. Waited for, not read once the camera rests: before its first frame it rests too.
    const { width, height } = page.viewportSize()!;
    const middle = async () => {
      for (const name of ['api', 'notes']) {
        const b = await page.getByTestId(`session-card-${name}`).boundingBox();
        if (b && Math.abs(b.y + b.height / 2 - height / 2) < 100 && b.x > 0 && b.x + b.width < width) return name;
      }
      return null;
    };
    await page.keyboard.press('.');
    await expect.poll(middle).toBe('api');
    await page.keyboard.press('.');
    await expect.poll(middle).toBe('notes');
    await page.getByTestId('new-session').click();
    await page.getByTestId('ns-name').fill('');
    await page.getByTestId('ns-name').pressSequentially('pvlem.');
    await expect(page.getByTestId('ns-name')).toHaveValue('pvlem.');
    await expect(page.getByTestId('panel')).toHaveCount(0);
    await page.keyboard.press('Escape');
    for (const name of ['api', 'notes']) await fleet.ok('POST', `/api/sessions/${(await fleet.session(name)).id}/answer`, { choice: 1 });
    await expect(page.getByTestId('count-needs-you')).toHaveCount(0);
  });

  test('on a phone what needs the owner is a sheet above the dock: the first one, then all; answered with a tap', async ({ browser }) => {
    for (const name of ['api', 'site', 'notes']) await fleet.ok('POST', `/api/sessions/${(await fleet.session(name)).id}/prompt`, { text: `create file ${name === 'api' ? 'deeper/'.repeat(50) : ''}${name}-2.txt` });
    await fleet.waitFor((st) => st.sessions.filter((s) => s.pendingPermission).length === 3, 20_000, 'three permissions');
    const ctx = await contextOf(browser, SIZES.find((s) => s.name === 'phone')!);
    const page = await ctx.newPage();
    await login(page, fleet);
    const tray = page.getByTestId('needs-you');
    await expect(tray.locator('.decision')).toHaveCount(1);
    await fits(page, { touch: true }, 'the sheet');
    await page.screenshot({ path: test.info().outputPath('phone-sheet.png'), animations: 'disabled' });
    await page.getByTestId('needs-you-toggle').tap();
    await expect(tray.locator('.decision')).toHaveCount(3);
    await expect(tray.locator('.decision').last()).toBeAttached();
    // What a yes allows is there to its end, however long it is, and its answers come after it.
    const asked = tray.locator('.decision', { hasText: 'deeper/' });
    await expect(asked.locator('.decision-what')).toContainText('api-2.txt');
    expect(await asked.evaluate((el) => {
      const what = el.querySelector('.decision-what')!;
      return [what.scrollHeight <= what.clientHeight + 1, what.getBoundingClientRect().bottom <= el.querySelector('.decision-options')!.getBoundingClientRect().top];
    }), 'nothing of it is cut').toEqual([true, true]);
    await page.screenshot({ path: test.info().outputPath('phone-sheet-open.png'), animations: 'disabled' });
    await fits(page, { touch: true }, 'the open sheet');
    for (const name of ['tablet', 'tablet-on-its-side', 'small-phone', 'phone-on-its-side', 'laptop']) {
      const other = SIZES.find((x) => x.name === name)!, c = await contextOf(browser, other), p = await c.newPage();
      await login(p, fleet);
      await expect(p.getByTestId('needs-you')).toBeVisible();
      await atRest(p);
      await p.screenshot({ path: test.info().outputPath(`tray-${name}.png`), animations: 'disabled' });
      if (!(await p.getByTestId('needs-you-toggle').getAttribute('aria-expanded'))?.includes('true')) await p.getByTestId('needs-you-toggle').click();
      await fits(p, other, `the tray on ${name}`);
      await p.screenshot({ path: test.info().outputPath(`tray-open-${name}.png`), animations: 'disabled' });
      await c.close();
    }
    for (let left = 2; left >= 0; left--) {
      const yes = tray.getByTestId('quick-approve').first();
      await yes.scrollIntoViewIfNeeded();
      const at = (await yes.boundingBox())!, x = at.x + at.width / 2, y = at.y + at.height / 2;
      await yes.tap();
      if (left === 2) {
        // Tapped again because nothing seemed to happen: the next question was never read, and is not answered by it.
        for (const ms of [150, 350, 500]) { await page.waitForTimeout(ms); await page.touchscreen.tap(x, y); }
        await page.waitForTimeout(1500);
        expect((await fleet.state()).sessions.filter((s) => s.pendingPermission).length, 'the two that were not read still ask').toBe(2);
        // The list is shorter now: a tap may have fallen on its head, which folds it.
        if ((await page.getByTestId('needs-you-toggle').getAttribute('aria-expanded')) !== 'true') await page.getByTestId('needs-you-toggle').tap();
      }
      if (left) await expect(tray.locator('.decision')).toHaveCount(left);
    }
    await expect(tray).toHaveCount(0);
    await ctx.close();
  });

  test('two fingers on a phone: pinched, the canvas comes nearer; the page itself is never zoomed', async ({ browser }) => {
    const ctx = await contextOf(browser, SIZES.find((s) => s.name === 'phone')!);
    const page = await ctx.newPage();
    await login(page, fleet);
    const before = await atRest(page);
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Input.synthesizePinchGesture', { x: 195, y: 420, scaleFactor: 2.5, relativeSpeed: 800, gestureSourceType: 'touch' });
    const after = await atRest(page);
    const scale = (v: string | null) => Number(/scale\(([\d.]+)\)/.exec(v ?? '')?.[1]);
    expect(scale(after)).toBeGreaterThan(scale(before) * 1.3);
    expect(await page.evaluate(() => visualViewport!.scale)).toBeCloseTo(1, 2);
    await page.getByTestId('map-fit').tap();
    await expect.poll(() => camera(page)).toBe(before);
    await ctx.close();
  });

  test('a computer goes away with a question on it: it cannot be answered there, so it asks and counts again only once it is back', async ({ page }) => {
    const s = await fleet.session('notes');
    await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'create file notes-3.txt' });
    await login(page, fleet);
    await expect(page.getByTestId('need-notes')).toBeVisible();
    await expect(page.getByTestId('count-needs-you')).toContainText('1');
    await fleet.endNode('beta', 'SIGKILL');
    await expect(page.getByTestId('map-computer-beta')).toHaveAttribute('data-tone', 'unknown', { timeout: 20_000 });
    await expect(page.getByTestId('needs-you')).toHaveCount(0);
    await expect(page.getByTestId('count-needs-you')).toHaveCount(0);
    await expect(page.getByTestId('session-card-notes')).toHaveAttribute('data-tone', 'unknown');
    await page.screenshot({ path: test.info().outputPath('computer-away.png'), animations: 'disabled' });
    await openPanel(page, 'list');
    await expect(page.getByTestId('session-row-notes').getByTestId('state-badge')).toHaveText('not known');
    await page.keyboard.press('Escape');
    await fleet.startNode('beta');
    await expect(page.getByTestId('map-computer-beta')).not.toHaveAttribute('data-tone', 'unknown', { timeout: 30_000 });
  });

  test('the hub away: the canvas and a panel over it keep the last of it and say since when, and nothing turns; it comes back by itself', async ({ page }) => {
    await login(page, fleet);
    await expect(page.getByTestId('ws-status')).toHaveText(/live/);
    await fleet.ok('POST', `/api/sessions/${(await fleet.session('api')).id}/prompt`, { text: 'sleep 60000' });
    await expect(page.getByTestId('session-card-api')).toHaveAttribute('data-tone', 'working');
    const turning = () => page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations === Infinity && !!((a.effect as KeyframeEffect).target?.closest('.mission'))).length);
    expect(await turning()).toBeGreaterThan(0);
    await page.keyboard.press('e');
    await expect(page.getByTestId('panel-lost')).toHaveCount(0);
    await fleet.stopHub();
    await expect(page.getByTestId('panel-lost')).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: test.info().outputPath('hub-away-panel.png'), animations: 'disabled' });
    await page.setViewportSize({ width: 360, height: 640 });
    await expect(page.getByTestId('panel-lost')).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: test.info().outputPath('hub-away-panel-phone.png'), animations: 'disabled' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.keyboard.press('Escape');
    expect(await turning(), 'what is shown is old: it does not move as if it were now').toBe(0);
    await expect(page.getByTestId('ws-status')).toHaveText(/last word/, { timeout: 15_000 });
    await expect(page.getByTestId('fleet-map')).toHaveAttribute('data-lost', 'true');
    await expect(page.getByTestId('session-card-notes')).toBeAttached();
    await atRest(page);
    for (const n of ['alpha', 'beta']) await expect(page.getByTestId(`map-computer-${n}`)).toBeInViewport({ ratio: .99 });
    await page.screenshot({ path: test.info().outputPath('hub-away.png'), animations: 'disabled' });
    await fleet.startHub();
    await expect(page.getByTestId('ws-status')).toHaveText(/live/, { timeout: 30_000 });
    await expect(page.getByTestId('fleet-map')).toHaveAttribute('data-lost', 'false');
  });
});

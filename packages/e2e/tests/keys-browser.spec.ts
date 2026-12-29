// Whose the keys are once a session's browser that the owner had them in went, or their hold of it ended, by itself: what they type on for its page goes nowhere on Fleet's
// (browser/spent.ts). Nor does a key held down since before lead into the terminal that is there again. Where a key is a word and where a shortcut: keys.spec.ts.
import { test, expect, type Page } from '@playwright/test';
import { Fleet } from '../src/harness.ts';
import { gone, hears, openSite } from '../src/shop.ts';
import { login, picture } from '../src/ui.ts';

// It answers a request itself, which a page the service worker has taken could slip past.
test.use({ serviceWorkers: 'block', viewport: { width: 1280, height: 800 } });
let fleet: Fleet, her: string;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  await fleet.loggedInAccount('alpha', 'main');
  her = (await fleet.readyLysica()).id;
});
test.afterAll(async () => { await fleet?.stop(); });

test('what the owner types on for a site as its browser goes, or their hold of it ends by itself, goes nowhere until they press something themselves, or F6: not into Lysica\'s own terminal, not to her and into no form; a key that is held down as a browser goes enters no terminal either', async ({ browser }) => {
  const site = await openSite(), hers = await fleet.session('Lysica'), ctx = await browser.newContext({ viewport: { width: 800, height: 900 }, reducedMotion: 'reduce', serviceWorkers: 'block' }), page = await ctx.newPage(), said: string[] = [], say = await hears(page, said), view = page.getByTestId('browser-view'), frame = page.getByTestId('terminal-frame'), posts: string[] = [];
  page.on('request', (q) => { if (/hunter/.test(q.postData() ?? '')) posts.push(q.url()); });
  const typed = () => said.filter((m) => m.includes('"t":"input"')), handBack = () => fleet.ok('POST', `/api/sessions/${her}/browser/hold`, { on: false });
  await fleet.typeLine(her, `browse ${site.at}`);
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === her && x.state === 'idle' && !!x.browsing && !!x.lastMessage?.startsWith('Opened')), 60_000, 'her browser is open');
  await login(page, fleet);
  for (const [width, ends, keys] of [[800, 'it goes', ['xz', 'Enter', 'hunter2', 'Enter']], [800, 'it goes', ['my hunter2', 'Enter']], [800, 'the hold ends', ['name', 'Tab', 'hunter2', 'Enter']], [1300, 'it goes', ['name', 'Tab', 'hunter2', 'Enter']], [1300, 'the hold ends', ['my hunter2', 'Enter']]] as const) {
    const what = `${width} px, ${ends}, ${keys.join(' ')}`;
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`${fleet.url}/#/session/${her}`);
    await expect(page.locator('.arriving')).toHaveCount(0);
    if (!await view.isVisible()) await page.getByTestId(width < 900 ? 'view-browser' : 'browser-chip').click();
    await expect(view).toHaveAttribute('data-phase', 'live');
    await page.getByTestId('view-take-over').click();
    await expect(view).toHaveAttribute('data-phase', 'held');
    await page.getByTestId('view-stage').focus();
    await page.keyboard.type('my ');
    if (ends === 'it goes') say(hers, gone); else await handBack();
    await expect(page.locator('[data-testid="browser-view"][data-phase="held"]')).toHaveCount(0);
    said.length = 0;
    for (const key of keys) if (/^[A-Z]/.test(key)) await page.keyboard.press(key); else await page.keyboard.type(key);
    await page.waitForTimeout(300);
    expect([typed(), posts, await page.locator('.modal').count(), new URL(page.url()).hash], what).toEqual([[], [], 0, `#/session/${her}`]);
    await expect(page.getByTestId('toast').filter({ hasText: 'What you typed went nowhere' }), what).toHaveCount(1);
    if (width === 800) await picture(page, `keys-are-nobodys-${ends.replaceAll(' ', '-')}.png`);
    // From here on they are theirs: by F6 where the focus is, and by a press where that is. Esc is nothing to her while she waits.
    if (width === 800) {
      await page.keyboard.press('F6');
      await expect(ends === 'it goes' ? frame : page.getByTestId('view-take-over')).toBeFocused();
      if (ends === 'it goes') { await page.keyboard.press('Enter'); await page.keyboard.press('Escape'); await expect.poll(() => typed().length, what).toBe(1); }
    } else await expect(async () => { await frame.click(); await page.keyboard.press('Escape'); expect(typed().length).toBeGreaterThan(0); }, 'a press that was on its way does not count').toPass();
    await expect(page.getByTestId('toast').filter({ hasText: 'What you typed went nowhere' })).toHaveCount(0);
    if (ends === 'it goes') await handBack();
    say(hers, {});
    await page.goto(`${fleet.url}/#/`);
  }
  // Where they did not drive it, the keys go on from where it stood: a new press of Enter goes into the terminal, one that is held down does not.
  await page.setViewportSize({ width: 800, height: 900 });
  await page.goto(`${fleet.url}/#/session/${her}`);
  await expect(page.getByTestId('view-browser')).toBeVisible();
  await page.getByTestId('view-browser').focus();
  await page.keyboard.down('Enter');
  say(hers, gone);
  await expect(frame).toBeFocused();
  said.length = 0;
  for (let i = 0; i < 3; i++) await page.keyboard.down('Enter');
  await page.waitForTimeout(300);
  await expect(frame, 'not in the terminal').toBeFocused();
  await page.keyboard.up('Enter');
  expect(typed()).toEqual([]);
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await expect.poll(() => typed().length).toBe(1);
  // Nor does one that was down before a click led in.
  await page.keyboard.press('F6');
  await expect(frame).toBeFocused();
  await page.keyboard.down('x');
  await frame.click();
  await expect(frame).not.toBeFocused();
  for (let i = 0; i < 3; i++) await page.keyboard.down('x');
  await page.waitForTimeout(300);
  await page.keyboard.up('x');
  expect(typed(), 'one that is held down').toHaveLength(1);
  // One that went down in there goes on repeating, with Shift pressed on top of it too.
  for (const key of ['Backspace', 'Backspace', 'Shift', 'Backspace', 'Backspace']) await page.keyboard.down(key);
  for (const key of ['Shift', 'Backspace']) await page.keyboard.up(key);
  await expect.poll(() => typed().length, 'all four').toBe(5);
  await ctx.close();
  site.close();
});

/** Lysica's browser is open at a page of its own, and its view on the page, watched. */
const watched = async (page: Page, at: string, opens: () => Promise<void>) => {
  await fleet.typeLine(her, `browse ${at}`);
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === her && x.state === 'idle' && !!x.browsing && !!x.lastMessage?.startsWith('Opened')), 60_000, 'her browser is open');
  await login(page, fleet);
  await opens();
  await expect(page.getByTestId('browser-view')).toHaveAttribute('data-phase', 'live');
  await expect(page.locator('.arriving')).toHaveCount(0);
  await expect(page.getByTestId('view-take-over')).not.toHaveAttribute('aria-disabled', 'true');
};
const nowhere = (page: Page) => page.getByTestId('toast').filter({ hasText: 'What you typed went nowhere' });

test('a hold that is refused was never the owner\'s: the keys go on from its button', async ({ page }) => {
  const site = await openSite();
  await watched(page, site.at, async () => { await page.goto(`${fleet.url}/#/session/${her}`); await page.getByTestId('browser-chip').click(); });
  await page.route('**/browser/hold', (route) => route.fulfill({ status: 409, json: { error: 'She works in it' } }));
  await page.getByTestId('view-take-over').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('toast').filter({ hasText: 'She works in it' })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('view-add-agent')).toBeFocused();
  await expect(nowhere(page)).toHaveCount(0);
  site.close();
});

test('a hold that goes on once Lysica\'s computer is back after a moment out of reach has its keys again: they go on to the site from the picture, without a click', async ({ page }) => {
  const site = await openSite(), view = page.getByTestId('browser-view'), typed: string[] = [];
  let say!: (online: boolean) => void;
  const node = (await fleet.state()).nodes[0]!;
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const hub = ws.connectToServer();
    say = (online) => ws.send(JSON.stringify({ t: 'node', node: { ...node, online } }));
    ws.onMessage((m) => { const said = JSON.parse(String(m)) as { t: string; ev?: { k: string; down?: boolean; key?: string } }; if (said.t === 'view.input' && said.ev?.k === 'key' && said.ev.down) typed.push(said.ev.key!); hub.send(m); });
    hub.onMessage((m) => ws.send(m));
  });
  await watched(page, site.at, async () => { await page.goto(`${fleet.url}/#/session/${her}`); await page.getByTestId('browser-chip').click(); });
  await page.getByTestId('view-take-over').click();
  await expect(view).toHaveAttribute('data-phase', 'held');
  await page.getByTestId('view-stage').focus();
  await page.keyboard.type('my ');
  say(false);
  await expect(view).toHaveAttribute('data-phase', 'away');
  await page.keyboard.type('hun');
  await expect(nowhere(page)).toHaveCount(1);
  say(true);
  await expect(view).toHaveAttribute('data-phase', 'held');
  await expect(nowhere(page), 'nothing false stands there').toHaveCount(0);
  await page.keyboard.type('ter');
  expect(typed.join('')).toBe('my ter');
  await expect(page.getByTestId('view-stage')).toBeFocused();
  await page.getByTestId('view-hand-back').click();
  await expect(view).toHaveAttribute('data-phase', 'live');
  site.close();
});

test('what is typed on for a site is nobody\'s too where the page hears in one word that the hub is there again and Lysica\'s computer is not, with her browser driven over the canvas', async ({ page }) => {
  const site = await openSite(), view = page.getByTestId('browser-view'), posts: string[] = [];
  page.on('request', (q) => { if (/hunter/.test(q.postData() ?? '')) posts.push(q.url()); });
  await watched(page, site.at, async () => { await page.goto(`${fleet.url}/#/`); await page.getByTestId('lys-tab-her').click(); await page.getByTestId('her-browser').click(); });
  await page.getByTestId('view-take-over').click();
  await expect(view).toHaveAttribute('data-phase', 'held');
  await page.getByTestId('view-stage').focus();
  await page.keyboard.type('my ');
  // Was her computer back before the page is, they would drive on. Nothing comes after this in here.
  await fleet.stopHub('SIGKILL');
  await fleet.stopNode('alpha', 'SIGKILL');
  await fleet.startHub();
  await expect(view, 'the page has heard from it').toHaveCount(0, { timeout: 30_000 });
  for (const key of ['name', 'Tab', 'hunter2 is it', 'Enter']) if (/^[A-Z]/.test(key)) await page.keyboard.press(key); else await page.keyboard.type(key);
  await expect(nowhere(page)).toHaveCount(1);
  await page.waitForTimeout(300);
  expect([posts, await page.locator('.modal').count(), await page.locator('input, textarea').evaluateAll((all) => all.map((e) => (e as HTMLInputElement).value).filter((v) => /hunter/.test(v))), new URL(page.url()).hash]).toEqual([[], 0, [], '#/']);
  site.close();
});

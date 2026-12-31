// What each account has used, on the main page with nobody asking for it (ADR-047): the node reads `/usage` by itself, and
// on a phone both figures of every account are large, on their level's colour, with when they were read.
import { test, expect, type Browser, type Page } from '@playwright/test';
import type { AccountInfo } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { login, widerLetters } from '../src/ui.ts';

let fleet: Fleet;
const accounts: Record<string, AccountInfo> = {};
/** Calm, a warning, near its limit, and out of usage. */
const USED = { calm: [38, 12], warned: [71, 45], near: [64, 93], spent: [100, 40] } as const;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'], nodeEnv: { FLEET_USAGE_CHECK_MS: '3000' } });
  for (const [name, [weekPct, sessionPct]] of Object.entries(USED)) {
    accounts[name] = await fleet.loggedInAccount('alpha', name);
    fleet.setFakeUsage(accounts[name], { weekPct, sessionPct });
  }
});
test.afterAll(async () => { await fleet?.stop(); });
test.describe.configure({ mode: 'serial' });

const figures = async (name: string) => { const u = (await fleet.account(name)).usage; return [u?.source, u?.weekPct, u?.sessionPct]; };

test('every account\'s usage is read by itself, again and again, beside a session that works there, and leaves nothing on the timeline', async () => {
  const w = await fleet.readyWorker('alpha', 'at-work', { accountId: accounts.calm.id });
  for (const [name, [week, session]] of Object.entries(USED)) await expect.poll(() => figures(name)).toEqual(['probe', week, session]);
  await expect.poll(async () => (await fleet.account('spent')).status).toBe('depleted');
  // What changed since is read too, and one that was out of usage is back.
  fleet.setFakeUsage(accounts.calm, { weekPct: 39, sessionPct: 14 });
  fleet.setFakeUsage(accounts.spent, { weekPct: 4, sessionPct: 1 });
  await expect.poll(() => figures('calm')).toEqual(['probe', 39, 14]);
  await expect.poll(async () => (await fleet.account('spent')).status).toBe('ready');
  const { events, sessions } = await fleet.state(), asked = sessions.find((s) => s.id === w.id)!;
  expect([asked.state, asked.lastPrompt, asked.accountId], 'its session was left alone').toEqual(['idle', null, accounts.calm.id]);
  expect(events.filter((e) => e.kind === 'session.started' && e.accountId === accounts.warned.id).length, 'on an account nobody works on its login alone').toBe(1);
  expect(events.filter((e) => e.kind === 'audit.account.probe'), 'nobody asked').toEqual([]);
  fleet.setFakeUsage(accounts.calm, { weekPct: 38, sessionPct: 12 });
  fleet.setFakeUsage(accounts.spent, { weekPct: 100, sessionPct: 40 });
  await expect.poll(async () => [await figures('calm'), (await fleet.account('spent')).status]).toEqual([['probe', 38, 12], 'depleted']);
});

/** Each figure that shows: its words, its level, how high its letters are on the screen, their contrast with its ground, and what of it is cut. */
const read = (page: Page, q: string) => page.locator(q).evaluateAll((all) => all.filter((e) => e.checkVisibility({ visibilityProperty: true })).map((e) => {
  const rgb = (c: string) => c.match(/[\d.]+/g)!.map(Number);
  const light = (c: string) => { const [r, g, b] = rgb(c).map((x) => { const v = x / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const st = getComputedStyle(e), [a, b] = [light(st.color), light(st.backgroundColor)].sort((x, y) => y - x);
  const n = e.querySelector('b') ?? e, box = e.getBoundingClientRect(), scale = box.width / (e as HTMLElement).offsetWidth;
  return { says: (e as HTMLElement).innerText.replace(/\s+/g, ' '), high: parseFloat(getComputedStyle(n).fontSize) * scale, contrast: (a + 0.05) / (b + 0.05), solid: rgb(st.backgroundColor).length === 3, ground: st.backgroundColor, cut: [e, ...e.children].some((x) => getComputedStyle(x).display !== 'inline' && x.scrollWidth > x.clientWidth + 1) || box.right > innerWidth || box.left < 0 };
}));

const phone = async (browser: Browser, width: number, height: number, colorScheme: 'light' | 'dark') => {
  const page = await (await browser.newContext({ viewport: { width, height }, colorScheme, hasTouch: true, isMobile: true, deviceScaleFactor: 2, reducedMotion: 'reduce' })).newPage();
  await login(page, fleet);
  return page;
};

for (const [width, height, scheme] of [[390, 844, 'dark'], [390, 844, 'light'], [360, 640, 'dark']] as const) {
  test(`on a phone of ${width}x${height} set to ${scheme}, each account says both its figures large, in its level's colour, and when they were read`, async ({ browser }) => {
    const page = await phone(browser, width, height, scheme);
    await expect(page.getByTestId('fleet-map')).toHaveAttribute('data-distance', 'mid');
    for (const wide of [false, true]) {
      // The letters of another phone may be wider.
      if (wide) await widerLetters(page);
      const grounds = new Set<string>();
      for (const [name, [week, session], levels] of [['calm', USED.calm, ['low', 'low']], ['warned', USED.warned, ['mid', 'low']], ['near', USED.near, ['low', 'high']], ['spent', USED.spent, ['high', 'low']]] as const) {
        const card = page.getByTestId(`account-card-${name}`), all = await read(page, `[data-testid="account-card-${name}"] .use`);
        expect(all.map((f) => f.says), name).toEqual([`Week ${week}%`, `5 h ${session}%`]);
        expect(await card.locator('.use').evaluateAll((e) => e.map((x) => (x as HTMLElement).dataset.level)), name).toEqual(levels);
        for (const f of all) {
          grounds.add(f.ground);
          expect(f.cut, `${name}: «${f.says}» whole on the screen`).toBe(false);
          expect(f.solid, `${name}: on a ground of its own`).toBe(true);
          expect(f.contrast, `${name}: the contrast of «${f.says}»`).toBeGreaterThanOrEqual(7);
          expect(f.high, `${name}: how large «${f.says}» is on the screen`).toBeGreaterThanOrEqual(11.5);
        }
        const outside = await card.evaluate((c) => { const b = c.getBoundingClientRect(); return [...c.querySelectorAll('.mc-mid-text > *')].filter((e) => { const r = e.getBoundingClientRect(); return r.top < b.top || r.bottom > b.bottom || r.right > b.right || e.scrollWidth > e.clientWidth + 1; }).map((e) => e.textContent); });
        expect(outside, `${name}: cut, or outside of its card`).toEqual([]);
        await expect(card.locator('.mc-mid small')).toHaveText(name === 'spent' ? 'out of usage' : /^read (just now|\d+[sm] ago)$/);
      }
      expect(grounds.size, 'three levels, three colours').toBe(3);
      await page.screenshot({ path: test.info().outputPath(`map${wide ? '-wide' : ''}.png`) });
    }
    await page.goto(`${fleet.url}/#/accounts`);
    await expect(page.getByTestId('accounts-panel')).toBeVisible();
    const rows = await read(page, '.account .meter-text');
    expect(rows).toHaveLength(8);
    for (const f of rows) { expect([f.cut, f.solid], f.says).toEqual([false, true]); expect(f.contrast, f.says).toBeGreaterThanOrEqual(7); expect(f.high, f.says).toBeGreaterThanOrEqual(18); }
    await expect(page.getByTestId('account-row-calm').getByTestId('account-foot')).toHaveText(/read (just now|\d+[sm] ago)/);
    await expect(page.getByTestId('account-row-spent').getByTestId('account-foot')).toHaveText(/resets Dec 16 at 10pm/);
    await page.screenshot({ path: test.info().outputPath('accounts.png') });
    await page.context().close();
  });
}

test('AUTO-USAGE: on a phone held on its side the accounts page says both figures as large, and nothing of them is cut', async ({ browser }) => {
  const page = await phone(browser, 740, 360, 'dark');
  await page.goto(`${fleet.url}/#/accounts`);
  await expect(page.getByTestId('accounts-panel')).toBeVisible();
  const rows = await read(page, '.account .meter-text');
  expect(rows).toHaveLength(8);
  for (const f of rows) { expect(f.cut, f.says).toBe(false); expect(f.contrast, f.says).toBeGreaterThanOrEqual(7); expect(f.high, f.says).toBeGreaterThanOrEqual(18); }
  await page.screenshot({ path: test.info().outputPath('accounts-side.png') });
  await page.context().close();
});

test('AUTO-USAGE: figures of hours ago, for their computer was off meanwhile, stand on a phone in no level\'s colour, with when they were read', async ({ browser }) => {
  const page = await phone(browser, 390, 844, 'dark');
  const old = <T extends { id: string; usage?: AccountInfo['usage'] }>(a: T): T => ({ ...a, usage: a.usage && { ...a.usage, observedAt: new Date(Date.now() - 3 * 3_600_000).toISOString() } });
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const hub = ws.connectToServer();
    hub.onMessage((m) => {
      const said = typeof m === 'string' ? JSON.parse(m) as { t: string; accounts?: AccountInfo[]; account?: AccountInfo } : null;
      if (said?.t === 'fleet') said.accounts = said.accounts!.map(old);
      if (said?.t === 'account') said.account = old(said.account!);
      ws.send(said ? JSON.stringify(said) : m);
    });
  });
  await page.reload();
  const levels = (name: string) => page.locator(`[data-testid="account-card-${name}"] .use`).evaluateAll((e) => e.map((x) => (x as HTMLElement).dataset.level));
  await expect.poll(() => levels('near')).toEqual(['none', 'none']);
  await expect(page.getByTestId('account-card-near').locator('.mc-mid small')).toHaveText('read 3h ago');
  for (const f of await read(page, '[data-testid="account-card-near"] .use')) { expect(f.contrast, f.says).toBeGreaterThanOrEqual(7); expect(f.cut, f.says).toBe(false); }
  await page.screenshot({ path: test.info().outputPath('map-old.png') });
  await page.goto(`${fleet.url}/#/accounts`);
  await expect(page.getByTestId('account-row-near').getByTestId('account-foot')).toHaveText(/read 3h ago/);
  const rows = await read(page, '[data-testid="account-row-near"] .meter-text');
  expect(new Set(rows.map((f) => f.ground)).size, 'no colour says how near its limit it is').toBe(1);
  for (const f of rows) expect(f.contrast, f.says).toBeGreaterThanOrEqual(7);
  await page.screenshot({ path: test.info().outputPath('accounts-old.png') });
  await page.context().close();
});

test('on a computer the card says from near when its usage was read, and both figures to who hears the page', async ({ page }) => {
  await login(page, fleet);
  const map = page.getByTestId('fleet-map');
  for (let i = 0; i < 8 && (await map.getAttribute('data-distance')) !== 'near'; i++) await page.keyboard.press('+');
  const near = page.getByTestId('account-card-near');
  await expect(near.locator('.mc-age')).toHaveText(/^read /);
  await expect(near.getByTestId('card-open')).toHaveAttribute('aria-label', /^near: Week 64% used, 5 h 93% used, near its limit, read .*\. Open$/);
  await page.screenshot({ path: test.info().outputPath('desktop.png') });
});

test('USAGE-PANEL: the page as Claude Code 2.1.358 draws it, higher than a terminal and scanning for ever, is read by itself; told to ask no more, «Check usage» says so in words, and nothing else of the account is another', async ({ page }) => {
  fleet.setFakeUsage(accounts.warned, { weekPct: 72, sessionPct: 45, tall: true });
  await expect.poll(async () => (await fleet.account('warned')).usage).toMatchObject({ source: 'probe', weekPct: 72, weekResetsText: 'Jan 5, 2027, 9pm (Etc/UTC)' });
  const at = new Date(Date.now() + 2 * 3_600_000), time = `${at.getHours() % 12 || 12}:${String(at.getMinutes()).padStart(2, '0')}${at.getHours() < 12 ? 'am' : 'pm'}`;
  fleet.setFakeUsage(accounts.warned, { weekPct: 80, sessionPct: 45, limitedUntil: time });
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/accounts`);
  const row = page.getByTestId('account-row-warned');
  await row.getByTestId('account-menu-warned').click();
  await row.getByTestId('account-probe-warned').click();
  await expect(page.getByText(`the usage page is rate limited until ${time}, by its computer's clock. It can be checked again once that is over`)).toBeVisible({ timeout: 60_000 });
  await page.screenshot({ path: test.info().outputPath('told-to-wait.png') });
  await expect(row.getByTestId('account-status')).toHaveAttribute('data-status', 'ready');
  await expect(row.getByTestId('account-week')).toContainText('72%');
  await expect(row.getByTestId('account-foot')).toHaveText(/read (just now|\d+[sm] ago)/);
  const { events } = await fleet.state();
  expect(events.filter((e) => e.accountId === accounts.warned.id && /^account\./.test(e.kind)).map((e) => e.kind).filter((k) => !/^account\.(created|login)/.test(k)), 'nothing for the owner to look at').toEqual([]);
});

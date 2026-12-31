// People who wrote are news and no decision (H-22; UX.md rules 2, 14 and 15), against the stand-in Slack, on a phone, a small
// phone and a desk: the page counts none of them and draws nothing of them in amber; the tray's last line says how many
// wrote, names at most four and opens to their messages with their answers; where no decision is counted the status line
// says so, names a computer that is stopped, and claims nothing while the hub is stopped; and on a phone the count opens
// the tray. A clash in the calendar stays amber among them (answered there in one tap: plugins.spec.ts).
import { test, expect, type Browser, type Page } from '@playwright/test';
import { everyProvider, FakeProviders } from '@fleet/fake-providers';
import type { CardItem, PluginState } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { login } from '../src/ui.ts';

const SIZES = [{ width: 390, height: 844 }, { width: 360, height: 640 }, { width: 1440, height: 900 }];
type Size = (typeof SIZES)[number];
const phone = (s: Size): boolean => s.width < 1000, at = (s: Size): string => `${s.width}x${s.height}`;

let fleet: Fleet;
let world: FakeProviders;
test.describe.configure({ mode: 'serial' });

/** The lines Slack's card marks as people who wrote, as the hub has them. */
const wrote = async (): Promise<CardItem[]> => (await fleet.ok<{ plugins: PluginState[] }>('GET', '/api/plugins')).plugins
  .flatMap((p) => p.cards).flatMap((c) => c.blocks).flatMap((b) => (b.type === 'list' ? b.items : [])).filter((i) => i.message === true);
/** What the tray's line says of them: how many, and the first four by name. */
const said = async (): Promise<string> => { const names = [...new Set((await wrote()).map((i) => i.who ?? i.title))]; return `${names.length} people wrote${names.slice(0, 4).join(', ')}`; };
const open = async (browser: Browser, viewport: Size): Promise<Page> => {
  const page = await (await browser.newContext({ reducedMotion: 'reduce', viewport, ...(phone(viewport) ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}) })).newPage();
  await login(page, fleet);
  return page;
};
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), animations: 'disabled' });
const press = (page: Page, id: string, size: Size) => (phone(size) ? page.getByTestId(id).tap() : page.getByTestId(id).click());
/** Whether it is the last thing the tray lists. */
const last = (page: Page) => page.getByTestId('people-wrote').evaluate((e) => e.parentElement!.lastElementChild === e);

/** A stand-in calendar, connected as the owner does it: Google's own page, which no test opens, says yes at once (plugins.spec.ts). */
async function calendar(browser: Browser, title: string, code: string): Promise<void> {
  // It routes requests, which a page the service worker has taken can slip past (README, «Boundary»).
  const page = await (await browser.newContext({ serviceWorkers: 'block' })).newPage();
  await login(page, fleet);
  await page.route('https://accounts.google.com/**', async (r) => {
    const u = new URL(r.request().url()), back = new URL(u.searchParams.get('redirect_uri')!);
    back.search = new URLSearchParams({ state: u.searchParams.get('state')!, code, scope: u.searchParams.get('scope')! }).toString();
    await r.fulfill({ status: 302, headers: { location: back.href } });
  });
  await page.goto(`${fleet.url}/#/plugins/new/calendar`);
  await page.getByTestId('pf-title').fill(title);
  await page.getByTestId('pf-clientId').fill(`${code}.apps.googleusercontent.com`);
  await page.getByTestId('pf-clientSecret').fill('stand-in-client-secret');
  await page.getByTestId('pf-submit').click();
  await expect(page.getByTestId('connection-panel'), `${title} is read`).toHaveAttribute('data-health', 'ok');
  await page.context().close();
}

test.beforeAll(async () => {
  world = await FakeProviders.start(everyProvider());
  fleet = await Fleet.start({ nodes: ['alpha', 'beta'], hubEnv: { FLEET_PLUGIN_UPSTREAM: world.url } });
  await fleet.loggedInAccount('alpha', 'main');
  await fleet.loggedInAccount('beta', 'spare');
  await fleet.readyWorker('alpha', 'one');
  await fleet.ok('POST', '/api/plugins/connections', { plugin: 'slack', title: 'Studio', values: { token: 'xoxp-stand-in' } });
  // More than a chat shows in the tray at once: its first three, and a line for the rest.
  await expect.poll(async () => (await wrote()).length, { message: 'Slack is read, and people wait in it' }).toBeGreaterThan(4);
});
test.afterAll(async () => { await fleet?.stop(); await world?.close(); });

test('H-22 AC-1: people who wrote in Slack are counted nowhere and amber nowhere, on the map and in the tray', async ({ browser }) => {
  expect((await wrote()).map((i) => i.tone).filter((t) => t !== 'quiet'), 'the hub sends every one of them quiet').toEqual([]);
  for (const size of SIZES) {
    const page = await open(browser, size);
    await expect(page.getByTestId('people-wrote'), at(size)).toBeVisible();
    await expect(page.getByTestId('count-needs-you'), `no count at ${at(size)}`).toHaveCount(0);
    await expect(page.getByTestId('plugin-card-slack'), at(size)).toHaveAttribute('data-tone', 'quiet');
    await expect(page.getByTestId('zone-life'), at(size)).toHaveAttribute('data-tone', 'quiet');
    await expect(page.locator('[data-tone="needs-you"]'), `nothing is amber at ${at(size)}`).toHaveCount(0);
    await expect(page.getByTestId('needs-you').locator('.decision'), `no card in the tray at ${at(size)}`).toHaveCount(0);
    await shot(page, `quiet-${at(size)}`);
    await page.context().close();
  }
});

test('H-22 AC-2: the tray\'s last line says how many people wrote and names at most four of them; on a phone it is the whole sheet, one line high', async ({ browser }) => {
  for (const size of SIZES) {
    const page = await open(browser, size), line = page.getByTestId('people-wrote');
    await expect(line).toBeVisible();
    await expect.poll(async () => { const [page, hub] = [await line.textContent(), await said()]; return page === hub ? 'the same' : `the page: ${page}, the hub: ${hub}`; }, { message: at(size) }).toBe('the same');
    expect((await line.textContent())!.split(',').length, `four names at ${at(size)}`).toBe(4);
    expect(await last(page), `the last of the tray at ${at(size)}`).toBe(true);
    expect(await line.locator('b').evaluate((e) => e.scrollWidth <= e.clientWidth + 1), `how many is whole at ${at(size)}`).toBe(true);
    if (phone(size)) expect((await page.getByTestId('needs-you').boundingBox())!.height, `the sheet at ${at(size)}`).toBeLessThanOrEqual(48);
    await shot(page, `line-${at(size)}`);
    await page.context().close();
  }
});

test('H-22 AC-3: a tap on that line opens the messages with their answers; «Seen» there answers one, and a slip is taken back', async ({ browser }) => {
  for (const size of SIZES) {
    const page = await open(browser, size), tray = page.getByTestId('needs-you'), line = page.getByTestId('people-wrote'), messages = tray.getByTestId('need-slack');
    await expect(line).toBeVisible();
    await expect(messages).toHaveCount(0);
    await press(page, 'people-wrote', size);
    await expect(line, at(size)).toHaveAttribute('aria-expanded', 'true');
    if (phone(size)) await expect(page.getByTestId('needs-you-toggle'), 'the sheet opens with them').toHaveAttribute('aria-expanded', 'true');
    // A chat's first three, and one line for the rest, which opens its card.
    await expect(messages, at(size)).toHaveCount(3);
    await expect(tray.getByTestId('need-more'), at(size)).toHaveCount(1);
    await expect(tray.locator('.decision:not(.decision-quiet)'), `none of them is amber at ${at(size)}`).toHaveCount(0);
    for (const one of await messages.all()) await expect(one.getByTestId('need-seen'), at(size)).toBeVisible();
    // Amber is the colour of what waits for a decision (kit/tokens.css, --warn): nothing of the line, of a message or of the tray's head is drawn in it.
    expect(await page.evaluate(() => {
      const probe = document.body.appendChild(document.createElement('i'));
      probe.style.color = 'var(--warn)';
      const warn = getComputedStyle(probe).color;
      probe.remove();
      return [...document.querySelectorAll('[data-testid="needs-you"], [data-testid="needs-you"] *')].filter((e) => { const s = getComputedStyle(e); return [s.color, s.backgroundColor, s.borderTopColor].includes(warn); }).map((e) => e.getAttribute('data-testid') ?? String(e.getAttribute('class') ?? e.tagName));
    }), `drawn in amber at ${at(size)}`).toEqual([]);
    await shot(page, `messages-${at(size)}`);
    if (!phone(size)) {
      const before = (await wrote()).length, seen = messages.first().getByTestId('need-seen');
      await expect(seen).not.toHaveAttribute('aria-disabled', 'true');
      await seen.click();
      await expect.poll(async () => (await wrote()).length).toBe(before - 1);
      await page.getByTestId('toast-undo').click();
      await expect.poll(async () => (await wrote()).length).toBe(before);
      // A second tap folds them.
      await line.click();
      await expect(messages).toHaveCount(0);
    }
    await page.context().close();
  }
});

test('H-22 AC-4: while nothing amber waits and every computer answers and has room, the page says «No decision waits.», whole and on one line', async ({ browser }) => {
  for (const size of SIZES) {
    const page = await open(browser, size), says = page.getByTestId('no-decision');
    await expect(says, at(size)).toHaveText('No decision waits.');
    await expect(says, at(size)).toBeVisible();
    expect(await says.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), `whole at ${at(size)}`).toBe(true);
    const status = (await page.getByTestId('status').boundingBox())!;
    expect(status.height, `the status line is one line at ${at(size)}`).toBeLessThanOrEqual(50);
    expect(status.x + status.width, `on the screen at ${at(size)}`).toBeLessThanOrEqual(size.width);
    // The head of the tray says it too: in sight where the tray stands open beside the canvas, for who hears the page on a phone's folded sheet.
    await expect(page.getByTestId('needs-you-toggle'), at(size)).toContainText('No decision waits.');
    await shot(page, `calm-${at(size)}`);
    await page.context().close();
  }
});

test('H-22 AC-5: with a computer stopped the page names it there and does not say that no decision waits; started again, it says so', async ({ browser }) => {
  await fleet.stopNode('beta');
  for (const size of SIZES) {
    const page = await open(browser, size), says = page.getByTestId('no-decision');
    await expect(says, at(size)).toHaveText('beta is offline.');
    expect(await says.evaluate((e) => e.scrollWidth <= e.clientWidth + 1), `whole at ${at(size)}`).toBe(true);
    await shot(page, `offline-${at(size)}`);
    if (size === SIZES.at(-1)) {
      await fleet.startNode('beta');
      await expect(says).toHaveText('No decision waits.');
    }
    await page.context().close();
  }
});

test('H-22 AC-7: on a phone a tap on the count opens the tray to all that waits, the people who wrote last; at a desk the count goes to what waits on the map', async ({ browser }) => {
  const one = await fleet.session('one');
  await fleet.ok('POST', `/api/sessions/${one.id}/prompt`, { text: 'create file a.txt' });
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === one.id && s.pendingPermission), 60_000, 'a permission');
  for (const size of SIZES) {
    const page = await open(browser, size), tray = page.getByTestId('needs-you'), toggle = page.getByTestId('needs-you-toggle'), count = page.getByTestId('count-needs-you');
    await expect(count, `the permission alone is counted at ${at(size)}`).toHaveText(/^1/);
    if (phone(size)) {
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(tray.locator('.decision')).toHaveCount(1);
      await expect(page.getByTestId('people-wrote'), 'the folded sheet shows the question alone').toHaveCount(0);
      const camera = () => page.locator('.react-flow__viewport').getAttribute('style'), before = await camera();
      await count.tap();
      await expect(toggle, at(size)).toHaveAttribute('aria-expanded', 'true');
      await expect(tray.locator('.decision')).toHaveCount(1);
      expect(await last(page), `the people who wrote stand last at ${at(size)}`).toBe(true);
      expect(await camera(), `the map stays where it was at ${at(size)}`).toBe(before);
      // Opened behind a question (AC-3), the line goes to the head of the list: the messages under it are in sight, not under the sheet's foot.
      await page.getByTestId('people-wrote').tap();
      await expect.poll(() => page.getByTestId('people-wrote').evaluate((e) => Math.round(e.getBoundingClientRect().top - e.parentElement!.getBoundingClientRect().top)), { message: `the line at the head of the list at ${at(size)}` }).toBeLessThan(2);
      await expect(tray.getByTestId('need-slack').first(), at(size)).toBeInViewport();
    } else {
      await count.click();
      await expect(page.getByTestId('fleet-map'), 'the map goes to the session that asks').toHaveAttribute('data-distance', 'near');
    }
    await shot(page, `count-${at(size)}`);
    await page.context().close();
  }
  await fleet.ok('POST', `/api/sessions/${one.id}/answer`, { choice: 3 });
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === one.id && !s.pendingPermission), 60_000, 'the permission answered');
});

test('H-22 AC-6: with the hub stopped the page makes no such claim, in the status line or at the head of the tray; it says it again once the hub is back and has told what waits', async ({ browser }) => {
  const pages: Page[] = [];
  for (const size of SIZES) {
    const page = await open(browser, size);
    await expect(page.getByTestId('no-decision'), at(size)).toHaveText('No decision waits.');
    pages.push(page);
  }
  await fleet.stopHub();
  for (const [i, page] of pages.entries()) {
    await expect(page.getByTestId('ws-status'), at(SIZES[i])).toContainText('as of');
    await expect(page.getByTestId('no-decision'), at(SIZES[i])).toHaveCount(0);
    await expect(page.getByTestId('needs-you-toggle'), at(SIZES[i])).not.toContainText('No decision');
    await expect(page.getByTestId('people-wrote'), 'who wrote was told before it went').toBeVisible();
    await shot(page, `away-${at(SIZES[i])}`);
  }
  await fleet.startHub();
  for (const [i, page] of pages.entries()) {
    await expect(page.getByTestId('no-decision'), at(SIZES[i])).toHaveText('No decision waits.');
    await page.context().close();
  }
});

test('H-22 AC-8: a clash between two calendars, tomorrow, is amber and counted among people who wrote: it is the tray\'s card, they are its last line, and nobody says that no decision waits', async ({ browser }) => {
  await calendar(browser, 'Job', 'stand-in');
  await calendar(browser, 'Home', 'stand-in-other');
  for (const size of SIZES) {
    const page = await open(browser, size), tray = page.getByTestId('needs-you'), clash = tray.getByTestId('need-calendar').filter({ hasText: /Budget review|Dentist/ });
    await expect(page.getByTestId('count-needs-you'), at(size)).toHaveText(/^[1-9]/);
    await expect(page.getByTestId('no-decision'), at(size)).toHaveCount(0);
    await expect(page.getByTestId('plugin-card-calendar'), at(size)).toHaveAttribute('data-tone', 'needs-you');
    await expect(page.getByTestId('plugin-card-slack'), at(size)).toHaveAttribute('data-tone', 'quiet');
    await expect(page.getByTestId('zone-life'), `the zone shows its most urgent at ${at(size)}`).toHaveAttribute('data-tone', 'needs-you');
    if (phone(size)) {
      // Folded, the sheet shows what is amber and not who wrote; the count opens it to both.
      await expect(tray.locator('.decision')).toHaveCount(1);
      await expect(tray.locator('.decision-quiet')).toHaveCount(0);
      await expect(page.getByTestId('people-wrote')).toHaveCount(0);
      await page.getByTestId('count-needs-you').tap();
    }
    await expect(clash, at(size)).toHaveCount(1);
    await expect(clash, at(size)).not.toHaveClass(/decision-quiet/);
    await expect(clash.getByTestId('need-fine'), at(size)).toBeVisible();
    expect(await last(page), `the people who wrote stand last at ${at(size)}`).toBe(true);
    await shot(page, `clash-${at(size)}`);
    await page.context().close();
  }
});

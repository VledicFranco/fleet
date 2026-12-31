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

/** Every line of every card, as the hub has them. */
const lines = async (): Promise<CardItem[]> => (await fleet.ok<{ plugins: PluginState[] }>('GET', '/api/plugins')).plugins.flatMap((p) => p.cards).flatMap((c) => c.blocks).flatMap((b) => (b.type === 'list' ? b.items : []));
/** The lines Slack's card marks as people who wrote. */
const wrote = async (): Promise<CardItem[]> => (await lines()).filter((i) => i.message === true);
/**
 * What the tray's line says of the stand-in workspace (fake-providers, slack.ts), written here by hand and not by the page's rule: Ana wrote in a direct
 * chat and in a group and is one person; Priya, Tomas, Leo and Noor wrote too, and the fifth is counted and not named.
 */
const SAID = '5 people wroteAna, Priya, Tomas, Leo';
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
    await expect(line, at(size)).toHaveText(SAID);
    expect((await wrote()).filter((i) => (i.who || i.title) === 'Ana').length, 'Ana waits in more than one chat, as the hub has it').toBeGreaterThan(1);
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

/** Whether what stands where no decision is counted says it in words, none of them cut: on one line, or a computer's on the two it may take on a phone. */
const WHOLE = (e: Element): boolean => { const words = e.firstElementChild!; return words.getBoundingClientRect().width > 1 && words.scrollWidth <= words.clientWidth + 1 && words.scrollHeight <= words.clientHeight + 1 && e.scrollWidth <= e.clientWidth + 1; };

test('H-22 AC-4: while nothing amber waits and every computer answers and has room, the page says «No decision waits.», whole and on one line', async ({ browser }) => {
  for (const size of SIZES) {
    const page = await open(browser, size), says = page.getByTestId('no-decision');
    await expect(says, at(size)).toHaveText('No decision waits.');
    await expect(says, at(size)).toBeVisible();
    expect(await says.evaluate(WHOLE), `in words, whole, at ${at(size)}`).toBe(true);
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
    await expect(says, at(size)).toHaveText('Offline: beta.');
    expect(await says.evaluate(WHOLE), `in words, whole, at ${at(size)}`).toBe(true);
    await shot(page, `offline-${at(size)}`);
    if (size === SIZES.at(-1)) {
      await fleet.startNode('beta');
      await expect(says).toHaveText('No decision waits.');
    }
    await page.context().close();
  }
});

/** What the status line holds on a phone: the words where no decision is counted (`says`; null: something is, and they are not there), and what is counted beside them. */
const LINES: Array<{ says: string | null; counts: string[] }> = [
  { says: 'No decision waits.', counts: ['working'] }, { says: 'No decision waits.', counts: ['working', 'unknown'] }, { says: 'No decision waits.', counts: ['broken', 'working', 'unknown'] },
  { says: 'Offline: beta.', counts: ['unknown'] }, { says: 'Offline: beta.', counts: ['working', 'unknown'] }, { says: 'Offline: beta.', counts: ['broken', 'working', 'unknown'] },
  { says: null, counts: ['needs-you', 'broken', 'working', 'unknown'] },
];
const WIDTHS = [{ width: 320, height: 568 }, { width: 360, height: 640 }, { width: 390, height: 844 }];
type Told = { sessions?: Array<{ state: string }>; session?: { state: string }; accounts?: Array<{ name: string; status: string }>; account?: { name: string; status: string }; nodes?: Array<{ name: string; online: boolean }>; node?: { name: string; online: boolean }; plugins?: PluginState[]; plugin?: PluginState };
/**
 * A phone's page that is told another fleet than there is, the hub's words changed on their way: a session at work, accounts that are not known (one to log
 * in where a decision is counted), a connection that cannot be read, beta away. And Lysica drives every worker, so the note that says so stands under the bar.
 */
async function told(browser: Browser, line: (typeof LINES)[number]): Promise<Page> {
  const page = await (await browser.newContext({ reducedMotion: 'reduce', viewport: WIDTHS[0], hasTouch: true, isMobile: true, deviceScaleFactor: 2, serviceWorkers: 'block' })).newPage();
  const has = (tone: string) => line.counts.includes(tone), away = line.says?.startsWith('Offline') ?? false;
  const as = (m: Told): Told => {
    for (const s of [...(m.sessions ?? []), ...(m.session ? [m.session] : [])]) if (has('working')) s.state = 'busy';
    for (const a of [...(m.accounts ?? []), ...(m.account ? [m.account] : [])]) if (has('unknown') && !away) a.status = has('needs-you') && a.name === 'main' ? 'needs-login' : 'unknown';
    for (const n of [...(m.nodes ?? []), ...(m.node ? [m.node] : [])]) if (away && n.name === 'beta') n.online = false;
    for (const p of [...(m.plugins ?? []), ...(m.plugin ? [m.plugin] : [])]) if (has('broken')) for (const i of p.instances) i.health = 'error';
    return m;
  };
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const hub = ws.connectToServer();
    ws.onMessage((m) => hub.send(m));
    hub.onMessage((m) => ws.send(typeof m === 'string' ? JSON.stringify(as(JSON.parse(m) as Told)) : m));
  });
  await page.route('**/api/lysica', async (r) => { const answer = await r.fetch(); await r.fulfill({ response: answer, json: { ...(await answer.json()) as object, driveAll: true } }); });
  await login(page, fleet);
  return page;
}

/**
 * How the line says it at this width beside so many counts (mission.css, where the numbers come from): in words, by the decision's shape with 0 where the
 * words have no room, or not at all where the shape has none either. A computer's name is never a shape, and its line is never left out: it is whole where the
 * row has 95 px for it, and where it has not it takes two lines, after which it may be cut: the tap goes to the computer. What is wrong stands first in it
 * (decisions/calm.ts), so the cut takes the end of a name.
 */
const drawn = (line: (typeof LINES)[number], width: number): string[] => {
  const beside = line.counts.length;
  if (!line.says) return ['none'];
  if (line.says === 'No decision waits.') return [beside === 3 && width < 353 ? 'left out' : width < [0, 340, 384, 440][beside] ? 'a shape' : 'whole'];
  return width - 158 - 44 * (beside - gone(line, width).length) - 19 >= 95 ? ['whole'] : ['whole', 'cut'];
};
/** The count that gives way to a computer's line beside three of them under 353 px: the least urgent, of what is not known. Who hears the page still hears it. */
const gone = (line: (typeof LINES)[number], width: number): string[] => (line.says?.startsWith('Offline') && line.counts.length === 3 && width < 353 ? ['unknown'] : []);

test('H-22 AC-4, AC-5: on a phone 320, 360 and 390 px wide the status line stays one line beside one, two or three counts: its words are whole, or the decision\'s shape with 0 stands for them, no count is under the note below the bar, and four counts stand as before', async ({ browser }) => {
  const rows: string[] = [], amiss: string[] = [];
  for (const line of LINES) {
    const page = await told(browser, line);
    for (const size of WIDTHS) {
      await page.setViewportSize(size);
      for (const tone of line.counts) {
        if (gone(line, size.width).includes(tone)) await expect(page.getByTestId(`count-${tone}`), `${tone} is counted beside «${line.says}» for who hears the page`).toBeAttached();
        else await expect(page.getByTestId(`count-${tone}`), `${tone} is counted beside «${line.says}»`).toBeVisible();
      }
      // Whatever the eye gets, who hears the page hears the words.
      if (line.says) await expect(page.getByTestId('no-decision')).toHaveText(line.says); else await expect(page.getByTestId('no-decision')).toHaveCount(0);
      await expect(page.getByTestId('lys-drive-warning')).toBeVisible();
      const seen = await page.evaluate(() => {
        const box = (e: Element) => e.getBoundingClientRect(), status = document.querySelector('[data-testid="status"]')!, says = document.querySelector<HTMLElement>('[data-testid="no-decision"]');
        const cut = (e: HTMLElement) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1, inside = (e: Element) => box(e).width > 1 && box(e).left >= box(says!).left - 1 && box(e).right <= box(says!).right + 1;
        const under = [...status.querySelectorAll('button')].filter((b) => { const r = box(b); return r.width > 1 && !b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }).map((b) => b.getAttribute('data-testid'));
        const text = says?.querySelector<HTMLElement>('span') ?? null, shape = says?.querySelector<HTMLElement>('.hud-short') ?? null;
        const words = !says ? 'none' : box(says).width <= 1 ? 'left out'
          : shape && box(shape).width > 1 ? (inside(shape) && box(text!).width <= 1 ? 'a shape' : 'a shape that is cut, or beside its words')
            : cut(says) || cut(text!) || !inside(text!) ? 'cut' : 'whole';
        const counts = [...status.querySelectorAll('.hud-count')].filter((b) => box(b).width > 1).map((b) => b.getAttribute('data-testid')!.replace('count-', ''));
        return { high: Math.round(box(status).height), wide: Math.round(box(status).width), words, under, counts, note: Math.round(box(document.querySelector('[data-testid="lys-drive-warning"]')!).top - box(status).bottom) };
      });
      const row = `${size.width} px, «${line.says ?? 'a decision'}» beside ${line.counts.length}: ${seen.high} px high, ${seen.wide} wide, said: ${seen.words}, counts drawn: ${seen.counts.join(', ') || 'none'}, the note ${seen.note} px under it, not to be pressed: ${seen.under.join(', ') || 'none'}`;
      rows.push(row);
      // Four counts have had the line's width since before H-22: under 353 px they take a second line, which the note lies over. That is not H-22's, and stands as it was.
      if (line.says === null && size.width < 353) continue;
      if (seen.under.length || seen.note < 0 || seen.high > 50 || !drawn(line, size.width).includes(seen.words)) amiss.push(`${row} (to be said: ${drawn(line, size.width).join(' or ')})`);
      // Every count is drawn but the one that gives way to a computer's line.
      const stay = line.counts.filter((tone) => !gone(line, size.width).includes(tone));
      if (seen.counts.join() !== stay.join()) amiss.push(`${row} (counts to be drawn: ${stay.join(', ')})`);
    }
    // The line that names a computer goes to it: a name that a phone cuts stands whole on the map.
    if (line.says?.startsWith('Offline') && line.counts.length === 1) {
      const view = () => page.locator('.react-flow__viewport').evaluate((e) => (e as HTMLElement).style.transform);
      const whole = await view();
      await page.getByTestId('count-unknown').tap();
      await expect.poll(view, 'the map goes to what is not known').not.toBe(whole);
      const near = await view();
      await page.getByTestId('no-decision').tap();
      await expect.poll(view, 'the map goes to the computer the line names').not.toBe(near);
      await expect(page.getByTestId('map-computer-beta')).toBeInViewport({ ratio: 0.9 });
    }
    await shot(page, `line-${line.counts.length}-${line.says ? line.says.split(' ')[0] : 'counted'}`);
    await page.context().close();
  }
  console.log(`the status line on a phone:\n${rows.join('\n')}`);
  expect(amiss, rows.join('\n')).toEqual([]);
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
    // Counted: the page's count is the hub's amber lines, of which the clash is one beside what Google asks about a calendar, and none is somebody who wrote.
    const waits = (await lines()).filter((i) => i.tone === 'needs-you');
    expect(waits.filter((i) => /Budget review|Dentist/.test(i.title) && i.message !== true), `the clash among ${waits.map((i) => i.title).join('; ')}`).toHaveLength(1);
    await expect.poll(() => page.getByTestId('count-needs-you').evaluateAll((all) => Number(all[0]?.querySelector('b')?.textContent ?? 0)), { message: at(size) }).toBe(waits.length);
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

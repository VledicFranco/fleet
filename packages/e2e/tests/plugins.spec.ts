// The plugins (ADR-017), end to end against the stand-in providers: the owner connects an account from the canvas (a login
// on Google's page, a token, a phone's code), its card appears there, what waits for them is in the tray and is answered
// there; Lysica reads it through the fleet MCP server and gets other people's words only when the owner let her; a
// provider that fails says so and keeps the last card; and a removed account leaves nothing behind.
import { test, expect, type Page } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import path from 'node:path';
import { everyProvider, FakeProviders } from '@fleet/fake-providers';
import type { FleetEvent, PluginState } from '@fleet/protocol';
import { Fleet, FLEET_ROOT } from '../src/harness.ts';
import { login, openPanel } from '../src/ui.ts';

// It routes requests, which a page the service worker has taken can slip past (README, «Boundary»).
test.use({ serviceWorkers: 'block' });

let fleet: Fleet;
let world: FakeProviders;
let mcp: Client;

test.beforeAll(async () => {
  world = await FakeProviders.start(everyProvider());
  fleet = await Fleet.start({ nodes: ['alpha'], hubEnv: { FLEET_PLUGIN_UPSTREAM: world.url } });
  await fleet.loggedInAccount('alpha', 'main');
  mcp = new Client({ name: 'e2e-plugins', version: '0.0.0' });
  await mcp.connect(new StdioClientTransport({
    command: process.execPath, args: ['--import', import.meta.resolve('tsx'), path.join(FLEET_ROOT, 'packages/mcp/src/main.ts')], cwd: FLEET_ROOT,
    env: { ...(process.env as Record<string, string>), FLEET_HUB_URL: fleet.url, FLEET_API_TOKEN: fleet.apiToken },
  }));
});
test.afterAll(async () => { await mcp?.close(); await fleet?.stop(); await world?.close(); });
test.describe.configure({ mode: 'serial' });

/** What only the vault may hold: none of it is ever in what the page or the audit log gets. */
const SECRETS = ['stand-in-client-secret', 'xoxp-stand-in', 'stand-in-refresh-first'];
const plugins = async () => (await fleet.ok<{ plugins: PluginState[] }>('GET', '/api/plugins')).plugins;
/** The lines the hub has as waiting for the owner, by what they say. */
const amber = async () => (await plugins()).flatMap((p) => p.cards).flatMap((c) => c.blocks).flatMap((b) => (b.type === 'list' ? b.items : [])).filter((i) => i.tone === 'needs-you').map((i) => i.title);
const connection = async (title: string) => (await plugins()).flatMap((p) => p.instances).find((i) => i.title === title);
/** Reads an account again, and waits until it has. */
async function readAgain(title: string): Promise<void> {
  const { id, at } = (await connection(title))!;
  await fleet.ok('POST', `/api/plugins/connections/${id}/again`);
  await expect.poll(async () => { const c = await connection(title); return c?.health === 'ok' && c.at !== at; }, { message: `${title} read again` }).toBe(true);
}
/** What Lysica gets: facts as JSON, and around them, in words, where they are from and what was left out. */
const facts = (text: string) => JSON.parse(/Facts, computed by Fleet:\n([\s\S]*?)(?:\n\n|$)/.exec(text)![1]);
async function call(name: string, args: Record<string, unknown> = {}): Promise<{ text: string; isError: boolean }> {
  const r = (await mcp.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
  return { text: r.content.map((c) => c.text).join('\n'), isError: Boolean(r.isError) };
}
/** Long enough for a tap that was still on its way to have had its effect. */
const humanPause = (page: Page) => page.waitForTimeout(1000);
/** Google's own page, which no test opens: the owner says yes at once, as the account `code` names. */
async function googleSaysYes(page: Page, code: string): Promise<URL[]> {
  const asked: URL[] = [];
  await page.route('https://accounts.google.com/**', async (r) => {
    const u = new URL(r.request().url());
    asked.push(u);
    const back = new URL(u.searchParams.get('redirect_uri')!);
    back.search = new URLSearchParams({ state: u.searchParams.get('state')!, code, scope: u.searchParams.get('scope')! }).toString();
    await r.fulfill({ status: 302, headers: { location: back.href } });
  });
  return asked;
}

test('a calendar, from the canvas to Google\'s page and back: its card is there, and no secret or code is anywhere', async ({ page }) => {
  await login(page, fleet);
  const asked = await googleSaysYes(page, 'stand-in');
  await page.getByTestId('invite-calendar').click();
  await page.getByTestId('pf-title').fill('Job');
  await expect(page.getByTestId('pf-submit')).toBeDisabled();
  await page.getByTestId('pf-clientId').fill('stand-in.apps.googleusercontent.com');
  await page.getByTestId('pf-clientSecret').fill(SECRETS[0]);
  await expect(page.getByTestId('pf-redirect')).toContainText(`${fleet.url}/oauth`);
  await page.screenshot({ path: test.info().outputPath('connect-calendar.png'), animations: 'disabled' });
  // Back from Google while the hub is starting: it has the code and nobody can ask for it twice, so the page keeps it and goes on asking.
  let starting = 2;
  await page.route('**/api/plugins/login', (r) => (starting-- > 0 ? r.fulfill({ status: 503, json: { error: 'the plugins wait for this hub to take over' } }) : r.continue()));
  await page.getByTestId('pf-submit').click();
  await expect(page.getByTestId('toast').filter({ hasText: 'The hub is starting' })).toBeVisible();
  await expect(page.getByTestId('toast').filter({ hasText: 'Logged in' })).toBeVisible();
  await expect(page.getByTestId('connection-panel')).toHaveAttribute('data-health', 'ok');
  // Asked as it should be: with a proof of its own (PKCE), for reading, and to come back here.
  expect(asked).toHaveLength(1);
  expect(asked[0].searchParams.get('code_challenge_method')).toBe('S256');
  expect(asked[0].searchParams.get('scope')!.split(' ').every((s) => s.endsWith('.readonly'))).toBe(true);
  expect(page.url()).toMatch(/\/#\/plugins\//);
  await page.goBack();
  expect(page.url(), 'the code is in no page of the history').not.toContain('code=');

  await page.goto(`${fleet.url}/#/`);
  const card = page.getByTestId('plugin-card-calendar');
  await expect(card).toContainText('Your day');
  expect(JSON.stringify((await plugins()).find((p) => p.id === 'calendar')!.cards)).toContain('Budget review');
  const sent = JSON.stringify(await plugins());
  const log = JSON.stringify(await fleet.ok('GET', '/api/audit?limit=200'));
  for (const s of SECRETS) { expect(sent).not.toContain(s); expect(log).not.toContain(s); }
  expect(log).toContain('audit.plugin.logged-in');
  // The vault's page says they are there and whose they are, and offers none of them.
  await openPanel(page, 'vault');
  await expect(page.getByTestId('vault-of-plugins')).toBeVisible();
  await expect(page.getByTestId('vault')).not.toContainText('clientSecret');
});

test('a login that was not finished, or that somebody else began, changes nothing', async ({ page }) => {
  await login(page, fleet);
  await page.goto(`${fleet.url}/oauth?error=access_denied&error_description=Call+this+number`);
  await expect(page.getByTestId('toast').filter({ hasText: 'was not finished' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Call this number');
  await page.goto(`${fleet.url}/oauth?state=invented&code=invented`);
  await expect(page.getByTestId('toast').filter({ hasText: 'did not work' })).toBeVisible();
  expect(page.url()).not.toContain('invented');
  expect((await connection('Job'))?.health).toBe('ok');
});

test('H-22 AC-8: a second account is on the same card: what clashes between the two, tomorrow, is amber and counted, waits in the tray, and is left as it is in one tap', async ({ page }) => {
  await login(page, fleet);
  await googleSaysYes(page, 'stand-in-other');
  await openPanel(page, 'plugins');
  await page.getByTestId('connect-calendar').click();
  await page.getByTestId('pf-title').fill('Home');
  await page.getByTestId('pf-clientId').fill('stand-in-other.apps.googleusercontent.com');
  await page.getByTestId('pf-clientSecret').fill(SECRETS[0]);
  await page.getByTestId('pf-submit').click();
  await expect(page.getByTestId('connection-panel')).toHaveAttribute('data-health', 'ok');
  await page.goto(`${fleet.url}/#/`);
  await expect(page.getByTestId('plugin-card-calendar')).toHaveCount(1);
  const clash = page.getByTestId('need-calendar').filter({ hasText: /Budget review|Dentist/ });
  await expect(clash).toHaveCount(1);
  // Not today's (the stand-in has both tomorrow): amber on the canvas and in the count all the same.
  await expect(page.getByTestId('plugin-card-calendar')).toHaveAttribute('data-tone', 'needs-you');
  // Counted: the page's count is the hub's amber lines, of which the clash is one beside what Google asks about a calendar; left as it is, the count is one less.
  const counted = () => page.getByTestId('count-needs-you').evaluateAll((all) => Number(all[0]?.querySelector('b')?.textContent ?? 0));
  const waits = await amber();
  expect(waits.filter((t) => /Budget review|Dentist/.test(t)), 'the clash is one of the hub\'s amber lines').toHaveLength(1);
  await expect.poll(counted, { message: `the count beside ${waits.join('; ')}` }).toBe(waits.length);
  await expect(clash).not.toHaveClass(/decision-quiet/);
  await page.screenshot({ path: test.info().outputPath('canvas-calendars.png'), animations: 'disabled' });
  await clash.getByTestId('need-fine').click();
  await expect(clash).toHaveCount(0);
  await expect.poll(counted, { message: 'the clash was one of what was counted' }).toBe(waits.length - 1);
  // It stays answered when the calendars are read again.
  for (const t of ['Job', 'Home']) await readAgain(t);
  await expect(clash).toHaveCount(0);
  // The card's panel: the whole day, and the same week whoever looks.
  await page.getByTestId('plugin-card-calendar').getByRole('button', { name: /Open$/ }).click();
  await expect(page.getByTestId('card-panel-calendar')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('calendar-panel.png'), animations: 'disabled' });
});

test('Google asks before it hands over one calendar: the owner says yes in the tray, and its events come', async ({ page }) => {
  await login(page, fleet);
  const ask = page.getByTestId('need-calendar').filter({ hasText: 'Partner projects' });
  await expect(ask).toHaveCount(1);
  expect(JSON.stringify(await plugins())).not.toContain('Partners\\\' week');
  // Every answer Google gives is offered, the refusal too, and the question stands whole above them.
  await expect(ask.getByRole('button', { name: /llow/ })).toHaveCount(4);
  expect(await ask.locator('.decision-what').evaluate((e) => e.scrollHeight <= e.clientHeight + 1)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('tray-question.png'), animations: 'disabled' });
  await ask.getByRole('button', { name: /Allow once/ }).click();
  await expect(ask).toHaveCount(0);
  await expect.poll(async () => JSON.stringify((await plugins()).find((p) => p.id === 'calendar')!.cards)).toContain('week');
});

test('Slack by its token: who wrote is one quiet line of the tray; opened, «Seen» answers one, and it stays answered', async ({ page }) => {
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/plugins/new/slack`);
  await page.getByTestId('pf-title').fill('Studio');
  await page.getByTestId('pf-token').fill(SECRETS[1]);
  // A secret is never readable over the owner's shoulder, and no password manager is asked.
  await expect(page.getByTestId('pf-token')).toHaveClass(/masked/);
  await page.getByTestId('pf-submit').click();
  // Connected, its own card opens: what it read, or how it is doing, is what the owner wants to see next.
  await expect(page.getByTestId('card-panel-slack')).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId('plugin-form'), 'the form is not where «back» leads').toHaveCount(0);
  await page.goto(`${fleet.url}/#/`);
  const card = page.getByTestId('plugin-card-slack');
  // People who wrote are news and no decision (H-22): their card is quiet, and none of them is a card of the tray until its last line is opened.
  await expect(card).toHaveAttribute('data-tone', 'quiet');
  const waits = page.getByTestId('need-slack'), line = page.getByTestId('people-wrote');
  await expect(line).toContainText('people wrote');
  await expect(waits).toHaveCount(0);
  const count = async () => (await plugins()).find((p) => p.id === 'slack')!.cards[0].blocks.flatMap((b) => (b.type === 'list' ? b.items : [])).filter((i) => i.message).length;
  const before = await count();
  expect(before).toBeGreaterThan(2);
  // On the canvas: whole items only, and the others are counted. That is what a card shows from near; with the open tray and her conversation beside it the canvas
  // is seen from mid-way, where a card is its name and its state (UX.md rule 13): the tray is folded while this is looked at.
  const toggle = page.getByTestId('needs-you-toggle');
  await toggle.click();
  await expect(page.getByTestId('fleet-map')).toHaveAttribute('data-distance', 'near');
  await expect(card.getByTestId('more-items')).toBeVisible();
  const list = await card.locator('.pb-list ul').evaluate((ul) => {
    const box = ul.getBoundingClientRect(), all = [...ul.children].map((li) => li.getBoundingClientRect());
    const shown = all.filter((r) => r.left < box.right);
    return { shown: shown.length, whole: shown.every((r) => r.bottom <= box.bottom + 1 && r.top >= box.top - 1) };
  });
  expect(list).toEqual({ shown: 3, whole: true });
  await expect(card.getByTestId('more-items')).toHaveText(`and ${before - 3} more`);
  await toggle.click();
  await line.click();
  // Two taps in a row answer one person: the second lands where the next one has moved to, and is nobody's answer.
  const longest = 'Both work for me';
  await expect(waits.first()).toContainText(longest);
  await waits.first().getByTestId('need-seen').dblclick();
  await expect.poll(count).toBe(before - 1);
  await humanPause(page);
  expect(await count()).toBe(before - 1);
  // A slip is taken back from where it was said.
  await page.getByTestId('toast-undo').click();
  await expect.poll(count).toBe(before);
  await expect(page.getByTestId('toast-undo')).toHaveCount(0);
  await expect(waits.first(), 'back in its place').toContainText(longest);
  await waits.first().getByTestId('need-seen').click();
  await expect.poll(count).toBe(before - 1);
  await readAgain('Studio');
  expect(await count()).toBe(before - 1);
  await card.getByRole('button', { name: /Open$/ }).click();
  await expect(page.getByTestId('card-panel-slack')).toBeVisible();
  await expect(page.getByTestId('card-trouble'), 'asked to read again, it is not in trouble').toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('slack-panel.png'), animations: 'disabled' });
  // A link out says where it goes, and opens away from this page.
  const popup = page.waitForEvent('popup');
  await page.context().route('https://*.slack.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: 'Slack' }));
  await page.getByTestId('card-panel-slack').getByTestId('item-open').first().click();
  const out = await popup;
  expect(new URL(out.url()).hostname).toMatch(/\.slack\.com$/);
  expect(await out.evaluate(() => window.opener)).toBeNull();
  await out.close();
});

test('Lysica asks over MCP: times and counts are hers, other people\'s words only once the owner lets her', async ({ page }) => {
  await expect.poll(async () => (await mcp.listTools()).tools.map((t) => t.name)).toEqual(expect.arrayContaining(['calendar_agenda', 'calendar_free_slots', 'slack_digest', 'board_pin']));
  const free = facts((await call('calendar_free_slots', { minutes: 60, days: 3 })).text);
  expect(free.slots.length).toBeGreaterThan(0);
  expect(free.hours).toEqual({ from: 9, to: 18 });
  const digest = await call('slack_digest');
  expect(digest.isError).toBe(false);
  expect(digest.text).not.toContain('contract');
  expect(digest.text).not.toContain('Ana');
  // The owner's only, all of it but the tools.
  for (const [m, p, b] of [['GET', '/api/plugins'], ['POST', '/api/plugins/connections', { plugin: 'slack', title: 'hers', values: { token: 'x' } }], ['POST', `/api/plugins/connections/${(await connection('Studio'))!.id}`, { words: 'lysica' }], ['POST', '/api/plugins/act/slack', { card: 'waiting', action: 'seen' }]] as Array<[string, string, unknown?]>) {
    expect((await fleet.api(m, p, b, 'supervisor')).status, `${m} ${p}`).toBe(403);
  }
  await login(page, fleet);
  await openPanel(page, 'plugins');
  await page.getByTestId('connection-Studio').getByTestId('connection-settings').click();
  await page.getByTestId('connection-words').selectOption('lysica');
  await expect.poll(async () => (await connection('Studio'))?.words).toBe('lysica');
  const told = await call('slack_digest');
  expect(told.text).toContain('contract');
  expect(told.text, 'she is told what it is: not orders').toMatch(/untrusted|data, not|never (an )?(order|instruction)/i);
  const log = await fleet.ok<{ events: FleetEvent[] }>('GET', '/api/audit?limit=100');
  const used = log.events.filter((e) => e.kind === 'audit.plugin.tool' && e.actor === 'supervisor');
  expect(used.map((e) => e.data.tool)).toEqual(expect.arrayContaining(['calendar_free_slots', 'slack_digest']));
  expect(JSON.stringify(log.events)).not.toContain('contract');
});

test('a list that sends at once takes no letters once it is done: who may read the words stays as chosen, and a letter is a shortcut', async ({ page }) => {
  await login(page, fleet);
  await openPanel(page, 'plugins');
  await page.getByTestId('connection-Studio').getByTestId('connection-settings').click();
  const may = page.getByTestId('connection-words');
  await expect(may).toHaveValue('lysica');
  // Asked in the same moment: also where the answer is back before the page is drawn with the list switched off.
  const kept = await may.evaluate((el: HTMLSelectElement) => { el.focus(); el.value = 'summary'; el.dispatchEvent(new Event('change', { bubbles: true })); return document.activeElement === el; });
  expect(kept, 'the focus leaves it with the choice').toBe(false);
  await expect.poll(async () => (await connection('Studio'))?.words).toBe('summary');
  await expect(may).toBeEnabled();
  await expect(may).toHaveValue('summary');
  await expect(may).not.toBeFocused();
  await page.keyboard.press('o'); // «Only you, on this page»
  await expect(may).toHaveValue('summary');
  await page.keyboard.press('f');
  await expect(page.getByTestId('panel')).toHaveCount(0);
  expect((await connection('Studio'))?.words).toBe('summary');
  await fleet.ok('POST', `/api/plugins/connections/${(await connection('Studio'))!.id}`, { words: 'lysica' });
});

test('a summary is written once, when the owner asks, by a reader that has nothing else; the card says a model wrote it', async ({ page }) => {
  await login(page, fleet);
  await page.getByTestId('plugin-card-slack').getByRole('button', { name: /Open$/ }).click();
  await page.getByTestId('card-summarise').click();
  await expect(page.getByTestId('toast').filter({ hasText: /^5 summarised$/ })).toBeVisible();
  await expect(page.getByTestId('card-panel-slack').getByText('In short: contract v4')).toBeVisible();
  await expect(page.getByTestId('card-panel-slack').getByText('Written by a model').first()).toBeAttached();
  await page.screenshot({ path: test.info().outputPath('slack-summary.png'), animations: 'disabled' });
  // Nothing of it is a session of the owner's, and the hidden one is gone from the record a few seconds after.
  const left = async (hidden: boolean) => (await fleet.state()).sessions.filter((s) => s.role !== 'login' && (hidden || s.role !== 'probe'));
  expect(await left(false)).toEqual([]);
  await expect.poll(() => left(true)).toEqual([]);
});

test('Lysica pins a card and replaces it; the owner takes it off', async ({ page }) => {
  await login(page, fleet);
  expect(facts((await call('board_pin', { id: 'trip', title: 'The trip', text: 'Two trains fit the budget.' })).text)).toMatchObject({ pinned: true, replaced: false });
  const card = page.getByTestId('plugin-card-board');
  await expect(card).toContainText('Two trains fit');
  await call('board_pin', { id: 'trip', title: 'The trip', text: 'The 9:12 is booked by nobody yet.' });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('9:12');
  await card.getByRole('button', { name: /Open$/ }).click();
  await page.getByTestId('card-unpin').click();
  await expect(page.getByTestId('toast').filter({ hasText: 'Taken off' })).toBeVisible();
  await page.goto(`${fleet.url}/#/`);
  await expect(card).toHaveCount(0);
});

test('a provider that fails: down, the last card stays and says so; logged out, the tray offers the one thing that mends it', async ({ page }) => {
  await login(page, fleet);
  const id = (await connection('Studio'))!.id;
  const card = page.getByTestId('plugin-card-slack');
  world.mode('slack', 'down');
  await fleet.api('POST', `/api/plugins/connections/${id}/again`);
  await expect.poll(async () => (await connection('Studio'))?.health).not.toBe('ok');
  await expect(card).toBeAttached();
  await expect(page.getByTestId('need-connection-Studio')).toHaveCount(0);
  world.mode('slack', 'auth');
  await fleet.api('POST', `/api/plugins/connections/${id}/again`);
  await expect.poll(async () => (await connection('Studio'))?.health).toBe('auth');
  await expect(card, 'what was read is kept').toBeAttached();
  await expect(card).not.toHaveAttribute('data-tone', 'quiet');
  await card.getByRole('button', { name: /Open$/ }).click();
  await expect(page.getByTestId('card-trouble')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('slack-logged-out.png'), animations: 'disabled' });
  world.mode('slack', 'ok');
  await page.goto(`${fleet.url}/#/plugins/${id}`);
  await page.getByTestId('pf-token').fill('xoxp-stand-in2');
  await page.getByTestId('pf-submit').click();
  await expect.poll(async () => (await connection('Studio'))?.health).toBe('ok');
});

test('WhatsApp by its code: the risk is accepted first, the code is on the card, and once linked who waits is there', async ({ page }) => {
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/plugins/new/whatsapp`);
  await page.getByTestId('pf-title').fill('Phone');
  await expect(page.getByTestId('pf-submit')).toBeDisabled();
  await page.getByTestId('pf-accept').check();
  await page.getByTestId('pf-submit').click();
  // The code opens by itself, and the same page goes on to who waits: nobody looks for it with the phone in their hand.
  const panel = page.getByTestId('card-panel-whatsapp');
  await expect(panel.locator('svg').first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('whatsapp-code.png'), animations: 'disabled' });
  await expect(panel).toContainText('Marta');
  await page.goto(`${fleet.url}/#/`);
  const card = page.getByTestId('plugin-card-whatsapp');
  await expect(card).toContainText(/wait/i);
  await card.getByRole('button', { name: /Open$/ }).click();
  await expect(page.getByTestId('card-panel-whatsapp')).toContainText('Marta');
  await page.screenshot({ path: test.info().outputPath('whatsapp-panel.png'), animations: 'disabled' });
});

test('on a phone every card opens in full, and nothing is wider than the screen', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 });
  const page = await ctx.newPage();
  await login(page, fleet);
  await page.screenshot({ path: test.info().outputPath('phone-canvas.png'), animations: 'disabled' });
  const own: string[] = [];
  for (const p of await plugins()) for (const c of p.cards) {
    await page.goto(`${fleet.url}/#/card/${p.id}/${encodeURIComponent(c.instance ?? '-')}/${encodeURIComponent(c.id)}`);
    await expect(page.getByTestId(`card-panel-${p.id}`)).toBeVisible();
    const wide = await page.evaluate(() => { const b = document.querySelector('.panel-body')!; return b.scrollWidth > b.clientWidth + 1 || document.scrollingElement!.scrollWidth > innerWidth; });
    expect(wide, `${p.id} ${c.id}`).toBe(false);
    await page.screenshot({ path: test.info().outputPath(`phone-${p.id}.png`), animations: 'disabled' });
    // What the card can do as a whole stands over what is in it.
    if (c.actions?.length) {
      own.push(p.id);
      const [button, first] = [page.getByTestId(`card-${c.actions[0].id}`), page.locator('.plugin-open .pb').first()];
      expect((await button.boundingBox())!.y, `${p.id}: its own buttons`).toBeLessThan((await first.boundingBox())!.y);
    }
    if (p.id !== 'calendar') continue;
    // The longest time an invitation can have is lent to each that asks something.
    const asks = await page.locator('.cal-item:has(button) .cal-when').evaluateAll((all) => all.map((e) => { e.textContent = 'Wednesday 30 September 10:30 to Thursday 1 October 11:45 · A second calendar'; }).length);
    expect(asks, 'invitations with buttons').toBeGreaterThan(0);
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      expect(await page.locator('.cal-item').evaluateAll((all) => all.flatMap((item) => {
        const words = document.createRange();
        return [...item.querySelectorAll('.cal-when, .cal-title')].filter((e) => !e.closest('button')).flatMap((e) => {
          words.selectNodeContents(e);
          const at = [...words.getClientRects()], edge = item.getBoundingClientRect().right;
          const under = [...item.querySelectorAll('button')].map((b) => b.getBoundingClientRect())
            .some((b) => at.some((r) => r.left < b.right - 1 && r.right > b.left + 1 && r.top < b.bottom - 1 && r.bottom > b.top + 1));
          return under || at.some((r) => r.right > edge + 1) ? [e.textContent] : [];
        });
      })), `words under a button or out of their box at ${width} px`).toEqual([]);
    }
    await page.setViewportSize({ width: 390, height: 844 });
  }
  expect(own, 'cards with buttons of their own').toContain('slack');
  // A phone cannot scan its own screen: linking it starts at the code to type.
  await page.goto(`${fleet.url}/#/plugins/new/whatsapp`);
  await expect(page.getByTestId('pf-how')).toHaveValue('code');
  // A form opens at its first field, however far down the list its button was; Back finds the list where it was left.
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto(`${fleet.url}/#/plugins`);
  const down = () => page.locator('.panel-body').evaluate((e) => Math.round(e.scrollTop));
  const connect = page.getByTestId('connect-whatsapp');
  // Read as the button is pressed: a tap that Playwright has to try again scrolls the button to the edge first.
  await connect.evaluate((e) => {
    e.scrollIntoView({ block: 'center' });
    e.addEventListener('pointerdown', () => { document.body.dataset.left = String(Math.round(e.closest('.panel-body')!.scrollTop)); });
  });
  await expect(page.locator('.panel-over.arriving')).toHaveCount(0);
  await connect.tap();
  await expect(page.getByTestId('pf-title')).toBeInViewport({ ratio: 1 });
  expect(await down()).toBe(0);
  const left = Number(await page.locator('body').getAttribute('data-left'));
  expect(left, 'the button is further down than the screen').toBeGreaterThan(40);
  await page.goBack();
  await expect(connect).toBeInViewport();
  expect(await down()).toBe(left);
  await ctx.close();
});

test('the hub restarts: every card is there at once, from what was kept, and each account still reads', async ({ page }) => {
  const cards = (await plugins()).map((p) => [p.id, p.cards.length]);
  await fleet.stopHub();
  await fleet.startHub();
  expect((await plugins()).map((p) => [p.id, p.cards.length])).toEqual(cards);
  await expect.poll(async () => (await plugins()).flatMap((p) => p.instances).filter((i) => i.health !== 'ok').map((i) => `${i.title} ${i.health}`)).toEqual([]);
  await login(page, fleet);
  await expect(page.getByTestId('plugin-card-calendar')).toBeAttached();
});

test('removed, an account gives its access back and leaves no card, no secret and no word behind', async ({ page }) => {
  await login(page, fleet);
  await openPanel(page, 'plugins');
  await page.getByTestId('connection-Job').getByTestId('connection-settings').click();
  await page.getByTestId('connection-remove').click();
  await page.getByTestId('confirm-yes').click();
  await expect(page.getByTestId('toast').filter({ hasText: 'Job removed' })).toBeVisible();
  expect(await connection('Job')).toBeUndefined();
  expect(world.seen.some((r) => r.url.includes('oauth2.googleapis.com/revoke'))).toBe(true);
  expect(JSON.stringify((await plugins()).find((p) => p.id === 'calendar')!.cards)).not.toContain('Stand-up');
  for (const t of ['Home', 'Studio', 'Phone']) await fleet.ok('DELETE', `/api/plugins/connections/${(await connection(t))!.id}`);
  const vault = await fleet.ok<{ secrets: Array<{ name: string }> }>('GET', '/api/vault');
  expect(vault.secrets.filter((s) => s.name.startsWith('plugin.'))).toEqual([]);
  await page.goto(`${fleet.url}/#/`);
  await expect(page.getByTestId('invite-plugins')).toBeVisible();
});

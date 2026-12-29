// A worker's session page as a conversation: what it was told, what it did and what it answered, a permission answered beside it, the terminal and back, on a computer and on a phone;
// a question that only the terminal can answer; a long conversation read from its answer; one that ended, one that did not load, and what one looks like as the hub is away.
import { test, expect, type Page } from '@playwright/test';
import type { SessionInfo } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { covered, expectScreen, login, picture, showTerminal } from '../src/ui.ts';

let fleet: Fleet;
test.beforeAll(async () => { fleet = await Fleet.start({ nodes: ['alpha'] }); await fleet.loggedInAccount('alpha', 'main'); });
test.afterAll(async () => { await fleet?.stop(); });

const open = async (page: Page, s: SessionInfo) => { await login(page, fleet); await page.goto(`${fleet.url}/#/session/${s.id}`); await expect(page.getByTestId('chat')).toBeVisible(); };
const send = async (page: Page, words: string) => { await page.getByTestId('composer').fill(words); await page.getByTestId('composer-send').click(); };
const prompt = (s: SessionInfo, text: string) => fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text });
const said = async (name: string, words: RegExp) => { await expect.poll(async () => (await fleet.session(name)).lastMessage).toMatch(words); };

for (const [on, width, height] of [['a computer', 1440, 1000], ['a phone', 390, 844]] as const) {
  test(`${on}: a prompt, its permission, its steps and its answer stand in the conversation; the terminal shows the same turn, and back`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width, height }, ...(width < 700 ? { hasTouch: true, isMobile: true } : {}) }), page = await ctx.newPage(), name = `chat-${width}`;
    const s = await fleet.readyWorker('alpha', name);
    await open(page, s);
    await expect(page.getByTestId('chat-empty')).toHaveText('Nothing has been said yet.');
    await expect(page.locator('.term-pane, .keybar')).toHaveCount(0);
    await send(page, `create file ${name}.txt`);
    await expect(page.getByTestId('chat-told')).toContainText(`create file ${name}.txt`);
    // The hub cannot tell who sent a worker its prompt, and the page does not claim to know.
    await expect(page.getByTestId('chat-told')).not.toContainText('You');
    // What it asks stands over the conversation, with the prompt box still in sight.
    await expect(page.getByTestId('permission-panel')).toBeVisible();
    await expect(page.getByTestId('chat-now')).toContainText('It waits for your answer, above.');
    await expect.poll(() => covered(page), { message: 'the answers and the prompt box, wholly in sight, once it takes a tap where the question moved it' }).toEqual([]);
    await picture(page, `asks-${width}.png`);
    await page.getByTestId('perm-1').click();
    await expect(page.getByTestId('chat-answer')).toContainText(`Created ${name}.txt`);
    await expect(page.getByTestId('chat-now')).toHaveCount(0);
    const steps = page.getByTestId('chat-steps');
    await expect(steps.locator('summary')).toHaveText('1 step');
    await expect(steps.locator('li')).toBeHidden();
    await steps.locator('summary').click();
    await expect(steps.locator('li')).toHaveText(`Wrote a file ${name}.txt`);
    await expect(page.getByTestId('session-last-message')).toHaveCount(0);
    await picture(page, `answered-${width}.png`);
    // One box for both views, in the same place; the terminal has the same turn.
    await expect(page.getByTestId('permission-panel')).toHaveCount(0);
    const foot = () => page.getByTestId('composer').evaluate((e) => { e.closest('.panel-body')!.scrollTop = 0; return Math.round(e.getBoundingClientRect().bottom); });
    await page.getByTestId('composer').fill('and then');
    const at = await foot();
    await showTerminal(page);
    await expectScreen(page, new RegExp(`Created ${name}\\.txt`));
    await expect(page.getByTestId('composer')).toHaveValue('and then');
    expect(Math.abs((await foot()) - at), 'how far the prompt box moves').toBeLessThanOrEqual(2);
    await expect(page.getByTestId('view-terminal')).toHaveAttribute('aria-pressed', 'true');
    await page.reload();
    await expect(page.locator('.term-pane')).toBeVisible();
    await page.getByTestId('view-chat').click();
    await expect(page.getByTestId('chat-answer')).toContainText(`Created ${name}.txt`);
    expect(await page.locator('.panel-body').evaluate((e) => e.scrollWidth - e.clientWidth), 'how far the page goes sideways').toBeLessThanOrEqual(0);
    await ctx.close();
  });
}

test('a question that only the terminal can answer: a page that is open says so, changes nothing by itself and leads there; one opened then is the terminal', async ({ page, browser }) => {
  const s = await fleet.readyWorker('alpha', 'gated');
  await prompt(s, 'hello');
  await said('gated', /Echo: hello/);
  await open(page, s);
  await expect(page.getByTestId('chat-answer')).toContainText('Echo: hello');
  await prompt(s, '/cd /w/some-cloned-repo');
  await expect(page.getByTestId('gate-terminal')).toBeVisible();
  await expect(page.getByTestId('chat')).toBeVisible();
  await picture(page, 'only-the-terminal.png');
  const ctx = await browser.newContext(), then = await ctx.newPage();
  await login(then, fleet);
  await then.goto(`${fleet.url}/#/session/${s.id}`);
  await expect(then.locator('.term-pane')).toBeVisible();
  await ctx.close();
  await expect(page.getByTestId('gate-terminal')).not.toHaveAttribute('aria-disabled', 'true');
  await page.getByTestId('gate-terminal').click();
  await expectScreen(page, /some-cloned-repo/);
  await expect(page.getByTestId('view-terminal')).toBeFocused();
  await page.getByTestId('view-chat').click();
  await fleet.ok('DELETE', `/api/sessions/${s.id}`);
  await expect(page.getByTestId('chat-now')).toHaveText('This session has ended.');
  await expect(page.getByTestId('chat-answer')).toContainText('Echo: hello');
});

test('an offer of Claude Code\'s own over the prompt box: the session asks in its terminal, on the page and in the tray, no prompt goes in and nothing picks an answer; once it is gone all is as before', async ({ page, browser }) => {
  const s = await fleet.readyWorker('alpha', 'offered');
  await open(page, s);
  await prompt(s, 'hello then offer');
  await expect(page.getByTestId('gate-terminal')).toBeVisible();
  await expect(page.getByTestId('chat-answer')).toContainText('Echo: hello');
  expect([(await fleet.session('offered')).state, (await fleet.session('offered')).gate]).toEqual(['gate', 'other']);
  await expect(page.locator('[data-testid^="perm-"]')).toHaveCount(0);
  await page.getByTestId('composer').fill('go on');
  await expect(page.getByTestId('composer-send')).toBeDisabled();
  const refused = await fleet.api('POST', `/api/sessions/${s.id}/prompt`, { text: 'go on' });
  expect(refused.status).toBe(409);
  await picture(page, 'offer-over-the-box.png');
  const ctx = await browser.newContext(), then = await ctx.newPage();
  await login(then, fleet);
  const card = then.getByTestId('needs-you').locator('.decision').filter({ hasText: 'offered' });
  await expect(card).toContainText(/in its terminal/);
  await expect(card.getByRole('button', { name: /approve|yes|deny|not now/i })).toHaveCount(0);
  await then.goto(`${fleet.url}/#/session/${s.id}`);
  await expect(then.locator('.term-pane')).toBeVisible();
  await ctx.close();
  await page.getByTestId('gate-terminal').click();
  await expectScreen(page, /❯ 1\. Yes/); // nothing of what was refused moved or took it
  await page.getByTestId('key-2').click();
  await expectScreen(page, /Took the offer: Not now/);
  await expect.poll(async () => (await fleet.session('offered')).state).toBe('idle');
  await prompt(s, 'and hello again');
  await said('offered', /Echo: and hello again/);
});

test('a long conversation opens at its last answer and says when something came while the owner reads further up; an answer is set as words, and holds no HTML of its own', async ({ page }) => {
  const s = await fleet.readyWorker('alpha', 'long');
  for (let i = 1; i <= 8; i++) { await prompt(s, `turn ${i}\n\n${'one more line\n'.repeat(12)}`); await said('long', new RegExp(`Echo: turn ${i}\\n`)); }
  await prompt(s, '## What changed\n\n- **one** <img src=x onerror="window.hit=1">\n- `two`');
  await said('long', /What changed/);
  await open(page, s);
  const last = page.getByTestId('chat-answer').last(), lines = page.getByTestId('chat');
  await expect(last.locator('b')).toHaveText('one');
  await expect(last).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => (window as unknown as { hit?: number }).hit), 'a tag in an answer is only its letters').toBeUndefined();
  await expect(last).toContainText('<img src=x');
  await picture(page, 'long.png');
  // From the narrowest phone to a tablet the page never goes sideways, and what is said last can be brought over the prompt box.
  for (const [width, height] of [[320, 568], [360, 640], [768, 1024], [844, 390]]) {
    await page.setViewportSize({ width, height });
    expect(await page.locator('.panel-body').evaluate((e) => [e.scrollWidth - e.clientWidth, document.scrollingElement!.scrollWidth - innerWidth]), `sideways at ${width}x${height}`).toEqual([0, 0]);
    await expect.poll(() => last.evaluate((e) => {
      const lines = e.closest<HTMLElement>('[role="log"]')!, body = e.closest('.panel-body')!;
      lines.scrollTop = lines.scrollHeight;
      body.scrollTop += lines.getBoundingClientRect().bottom - document.querySelector('.session-foot')!.getBoundingClientRect().top;
      const r = e.lastElementChild!.lastElementChild!.getBoundingClientRect();
      return e.contains(document.elementFromPoint(r.x + 30, r.bottom - 4));
    }), { message: `the end of the answer over the prompt box at ${width}x${height}` }).toBe(true);
    await picture(page, `long-${width}.png`);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await lines.focus();
  await page.keyboard.press('Home');
  await expect(page.getByTestId('chat-told').first()).toBeInViewport();
  await expect.poll(() => lines.evaluate((e) => e.scrollTop)).toBe(0);
  await prompt(s, 'one thing more');
  await expect(page.getByTestId('chat-new')).toBeVisible();
  expect(await lines.evaluate((e) => e.scrollTop), 'the reader is left where they are').toBe(0);
  await page.getByTestId('chat-new').click();
  await expect(page.getByTestId('chat-answer').last()).toContainText('Echo: one thing more');
  await expect(page.getByTestId('chat-answer').last()).toBeInViewport();
});

test('on a phone a question that comes while the page is scrolled a little stands in sight; read down to the timeline, «Show it» goes to it', async ({ browser }) => {
  const s = await fleet.readyWorker('alpha', 'scrolled'), ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), page = await ctx.newPage();
  await prompt(s, `hello\n${'one more line\n'.repeat(30)}`);
  await said('scrolled', /Echo: hello/);
  await open(page, s);
  await expect(page.getByTestId('chat-answer')).toBeVisible();
  const scrolled = (to: number) => page.locator('.panel-body').evaluate((e, to) => { e.scrollTop = to; return new Promise<number>((r) => { requestAnimationFrame(() => requestAnimationFrame(() => r(e.scrollTop))); }); }, to);
  expect(await scrolled(40)).toBe(40);
  await prompt(s, 'create file scrolled.txt');
  await expect(page.getByTestId('perm-1')).toBeInViewport({ ratio: 1 });
  await expect.poll(() => covered(page)).toEqual([]);
  await scrolled(5000);
  await expect(page.getByTestId('perm-1')).not.toBeInViewport();
  await page.getByTestId('chat-to-asked').tap();
  await expect(page.getByTestId('perm-1')).toBeInViewport({ ratio: 1 });
  await ctx.close();
});

test('on a phone on its side what a worker asks is answered with nothing scrolled as its page opens: its settings are behind one button there too, with the switch beside it', async ({ browser }) => {
  const s = await fleet.readyWorker('alpha', 'low');
  await prompt(s, 'create file low.txt');
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.pendingPermission), 60_000, 'it asks');
  for (const [width, height] of [[740, 360], [844, 390]] as const) {
    const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, reducedMotion: 'reduce' }), page = await ctx.newPage(), size = `${width}x${height}`;
    await open(page, s);
    await expect(page.locator('.panel-over.arriving')).toHaveCount(0);
    await picture(page, `low-${size}.png`);
    for (const id of ['perm-1', 'perm-3']) await expect(page.getByTestId(id), `${id} at ${size}`).toBeInViewport({ ratio: 1 });
    const settings = page.getByTestId('session-settings'), sort = page.getByTestId('view-switch');
    const beside = async () => { const [a, b] = [(await settings.boundingBox())!, (await sort.boundingBox())!]; return [a.x + a.width <= b.x, Math.abs(a.y + a.height / 2 - b.y - b.height / 2) <= 3]; };
    expect(await beside(), `beside «Settings» at ${size}`).toEqual([true, true]);
    await settings.tap();
    await expect(page.getByTestId('grant-select')).toBeVisible();
    expect(await beside(), `opened, they stand under both at ${size}`).toEqual([true, true]);
    expect((await page.getByTestId('grant-select').boundingBox())!.y).toBeGreaterThanOrEqual((await sort.boundingBox())!.y + (await sort.boundingBox())!.height);
    await picture(page, `low-settings-${size}.png`);
    await ctx.close();
  }
  await fleet.ok('DELETE', `/api/sessions/${s.id}`);
});

test('on a phone on its side both buttons of a question of Claude\'s own stand whole in sight as its session\'s page opens, with its browser open too', async ({ browser }) => {
  const s = await fleet.readyWorker('alpha', 'supplier'), summary = 'Which supplier shall the shop use from now on? It decides what the prices are read from.\n1. The one we have\n2. The cheaper one\n3. Both';
  const page = await (await browser.newContext({ viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, reducedMotion: 'reduce', serviceWorkers: 'block' })).newPage();
  let tell!: (more: object) => void;
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const hub = ws.connectToServer();
    // No stand-in for Claude Code draws such a question: this page alone is told of it, and of nothing the hub says of a session meanwhile.
    tell = (more) => { ws.send(JSON.stringify({ t: 'session', session: { ...s, state: 'awaiting-permission', pendingPermission: { tool: 'AskUserQuestion', summary, at: new Date().toISOString() }, ...more } })); };
    ws.onMessage((m) => hub.send(m));
    hub.onMessage((m) => { if (typeof m !== 'string' || (JSON.parse(m) as { t: string }).t !== 'session') ws.send(m); });
  });
  await login(page, fleet);
  await expect(page.getByTestId('session-card-supplier'), 'what the hub says of everything is there first').toBeAttached();
  for (const [width, height, chip] of [[740, 360, false], [667, 360, false], [844, 390, false], [844, 390, true], [740, 390, true], [1000, 360, false], [1000, 390, true], [740, 360, true], [667, 360, true], [1000, 360, true]] as const) {
    const size = `${width}x${height}${chip ? ', its browser open' : ''}`;
    await page.goto(`${fleet.url}/#/`);
    await page.setViewportSize({ width, height });
    tell(chip ? { browser: { profile: null }, browsing: { site: 'example.com', held: false } } : {});
    await page.goto(`${fleet.url}/#/session/${s.id}`);
    await expect(page.locator('.term-pane')).toBeVisible();
    await expect(page.locator('.panel-over.arriving')).toHaveCount(0);
    await expect(page.getByTestId('browser-chip')).toHaveCount(chip ? 1 : 0);
    await picture(page, `low-chooses-${width}${chip ? '-chip' : ''}.png`);
    for (const id of ['perm-asked', 'perm-terminal', 'perm-dismiss']) await expect(page.getByTestId(id), `${id} at ${size}`).toBeInViewport({ ratio: 1, timeout: 5000 });
  }
  await page.context().close();
  await fleet.ok('DELETE', `/api/sessions/${s.id}`);
});

test('a conversation that does not load says so, and «Try again» brings it', async ({ page }) => {
  const s = await fleet.readyWorker('alpha', 'unread');
  await prompt(s, 'hello');
  await said('unread', /Echo: hello/);
  const path = `**/api/sessions/${s.id}/events*`;
  await page.route(path, (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"no"}' }));
  await open(page, s);
  await expect(page.getByTestId('chat-failed')).toBeVisible();
  await page.unroute(path);
  await page.getByTestId('chat-retry').click();
  await expect(page.getByTestId('chat-failed')).toHaveCount(0);
  await expect(page.getByTestId('chat-answer')).toContainText('Echo: hello');
});

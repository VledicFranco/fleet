// The one switch of a session's page: its chat, its terminal and, where the page has room for one of them, its browser (ADR-040), with a real browser on a page of this file's own.
// What waits for the owner while the browser stands over the rest, and what is there once it closes.
import { test, expect, type Page } from '@playwright/test';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NodeResources, SessionInfo } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { login, picture } from '../src/ui.ts';

// It routes requests, which a page the service worker has taken can slip past (README, «Boundary»).
test.use({ serviceWorkers: 'block' });

let fleet: Fleet, site: http.Server, s: SessionInfo;

test.beforeAll(async () => {
  site = http.createServer((_q, a) => { a.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>The shop</title><body style="background:#1478dc"><h1>Open today</h1>'); });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
  fleet = await Fleet.start({ nodes: ['alpha'] });
  await fleet.loggedInAccount('alpha', 'main');
  s = await fleet.readyWorker('alpha', 'shop');
  await fleet.typeLine(s.id, `browse ${at}`);
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.state === 'idle' && !!x.browsing && !!x.lastMessage?.startsWith('Opened')), 60_000, 'its browser is open');
  s = await fleet.session('shop');
});
test.afterAll(async () => { await fleet?.stop(); site?.close(); site?.closeAllConnections(); });
test.describe.configure({ mode: 'serial' });

/** What the page hears of a session is what the hub says and `say` on top: its browser gone and back in a moment, which no real one does when a test asks. What the session takes stands still: the page asks for
 * that every ten seconds, and as its gauge comes or grows the line it is in can wrap, which moves all that is under it whatever the browser does. */
async function hears(page: Page): Promise<(of: SessionInfo, more: Partial<SessionInfo>) => void> {
  const over = new Map<string, Partial<SessionInfo>>(), as = (x: SessionInfo) => ({ ...x, ...over.get(x.id) });
  let send!: (m: string) => void;
  const takes: NodeResources = { nodeId: s.nodeId, at: '2026-01-01T00:00:00Z', tookMs: 1, node: { memMb: 4000, totalMb: 16000, cpuPct: 3, cores: 4, sessionsMb: 250, limitMb: null }, sessions: [{ sessionId: s.id, memMb: 250, cpuPct: 3, procs: 4 }] };
  await page.route('**/api/resources', (r) => r.fulfill({ json: { nodes: [takes] } }));
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const hub = ws.connectToServer();
    send = (m) => ws.send(m);
    ws.onMessage((m) => hub.send(m));
    hub.onMessage((m) => {
      if (typeof m !== 'string') { ws.send(m); return; }
      const said = JSON.parse(m) as { session?: SessionInfo; sessions?: SessionInfo[] };
      if (said.session) said.session = as(said.session);
      if (said.sessions) said.sessions = said.sessions.map(as);
      ws.send(JSON.stringify(said));
    });
  });
  return (of, more) => { over.set(of.id, more); send(JSON.stringify({ t: 'session', session: as(of) })); };
}
const gone = { browsing: null }, there = { browsing: { site: 'shop.example', held: false } };
const PHONE = { reducedMotion: 'reduce', hasTouch: true, isMobile: true, deviceScaleFactor: 2 } as const;

test('up to 700 px, and on a phone on its side, «Settings», «Chat» and «Terminal» stand where they stood as the browser opens, is chosen and closes by itself, with nothing cut, in wider letters too', async ({ browser }) => {
  const ctx = await browser.newContext({ ...PHONE, viewport: { width: 375, height: 812 } }), page = await ctx.newPage(), say = await hears(page), button = page.getByTestId('view-browser');
  const places = () => page.locator('.session-tools').evaluate((e) => ['session-settings', 'view-chat', 'view-terminal'].map((id) => { const r = e.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect(); return [r.left, r.right, r.top - e.closest('.session-header')!.getBoundingClientRect().top].map((x) => Math.round(x * 10) / 10); }));
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/session/${s.id}`);
  await expect(page.locator('.session-header').getByTestId('session-takes')).toHaveText('250 MB · 3% CPU');
  for (const letters of ['normal', '.09em']) for (const width of [320, 350, 351, 360, 375, 380, 381, 389, 390, 430, 431, 600, 700]) {
    await page.setViewportSize({ width, height: 812 });
    say(s, gone);
    await expect(button).toHaveCount(0);
    await page.addStyleTag({ content: `.session-tools * { letter-spacing: ${letters} !important; }` });
    const stood = await places(), at = `${width} px, letters ${letters}`;
    say(s, there);
    await expect(button).toBeVisible();
    expect(await places(), `it opens, ${at}`).toEqual(stood);
    expect(await page.locator('.session-tools').evaluate((e) => {
      const at = (what: string) => e.querySelector(what)!.getBoundingClientRect();
      return [at('.session-set > summary').right <= at('.view-switch').left, at('.view-browser').right <= e.getBoundingClientRect().right + .5, at('.bv-chip').top >= at('.view-switch').bottom, [...e.querySelectorAll('.view-switch > .pill')].filter((b) => b.scrollWidth > b.clientWidth || b.getBoundingClientRect().width < 43).length];
    }), `beside «Settings», inside its card, no word cut, its chip under them, ${at}`).toEqual([true, true, true, 0]);
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    expect(await places(), `it is chosen, ${at}`).toEqual(stood);
    if (letters === 'normal' && [320, 375, 700].includes(width)) await page.screenshot({ path: test.info().outputPath(`chosen-${width}.png`) });
    say(s, gone);
    await expect(button).toHaveCount(0);
    expect(await places(), `it closes, ${at}`).toEqual(stood);
  }
  // On its side it has no height to spare: the chip stands between them, in their line, and what is under them does not move either.
  const under = () => page.locator('.session-header').evaluate((e) => Math.round(e.getBoundingClientRect().height));
  for (const letters of ['normal', '.09em']) for (const [width, height] of [[600, 360], [667, 360], [740, 360], [844, 390]] as const) for (const site of ['shop.example', 'a-long-name-of-a-site-that-no-phone-has-room-for-in-one-line.shop.example']) {
    await page.setViewportSize({ width, height });
    say(s, gone);
    await expect(button).toHaveCount(0);
    await page.addStyleTag({ content: `.session-tools * { letter-spacing: ${letters} !important; }` });
    const stood = [await places(), await under()], at = `${width}x${height}, letters ${letters}, ${site}`;
    say(s, { browsing: { site, held: false } });
    await expect(button).toBeVisible();
    expect([await places(), await under()], `it opens, ${at}`).toEqual(stood);
    expect(await page.locator('.session-tools').evaluate((e) => {
      const at = (what: string) => e.querySelector(what)!.getBoundingClientRect(), chip = at('.bv-chip');
      return [chip.left >= at('.session-set > summary').right, chip.right <= at('.view-switch').left, chip.width >= 44, at('.view-browser').right <= e.getBoundingClientRect().right + .5];
    }), `its chip between them, ${at}`).toEqual([true, true, true, true]);
    await page.getByTestId('session-settings').focus();
    for (const next of ['browser-chip', 'view-chat', 'view-terminal', 'view-browser']) { await page.keyboard.press('Tab'); await expect(page.getByTestId(next), `by keyboard as it is seen, ${at}`).toBeFocused(); }
    if (letters === 'normal' && width !== 600) await page.screenshot({ path: test.info().outputPath(`on-its-side-${width}-${site.length}.png`) });
  }
  await ctx.close();
});

test('on a phone a browser that is out of reach for a moment has its place again, unless the owner pressed something since; a toast says why it went', async ({ browser }) => {
  const ctx = await browser.newContext({ ...PHONE, viewport: { width: 375, height: 812 } }), page = await ctx.newPage(), say = await hears(page), view = page.getByTestId('browser-view'), toast = page.getByTestId('toast');
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/session/${s.id}`);
  await page.getByTestId('view-browser').click();
  await expect(view).toHaveAttribute('data-phase', 'live');
  say(s, gone);
  await expect(page.getByTestId('chat')).toBeVisible();
  await expect(toast).toHaveText(/shop has no page open now.*Its browser starts when it next needs the web\./);
  await picture(page, 'the-browser-went.png');
  say(s, {});
  await expect(view).toHaveAttribute('data-phase', 'live');
  await expect(toast).toHaveCount(0);
  await page.getByTestId('view-browser').focus();
  say(s, gone);
  await expect(page.getByTestId('view-chat'), 'the keys are where the page is').toBeFocused();
  await page.getByTestId('chat-answer').last().tap();
  say(s, {});
  await expect(page.getByTestId('view-browser')).toBeVisible();
  await expect(view, 'they are at something else').toHaveCount(0);
  await expect(toast, 'nor is it said to be gone').toHaveCount(0);
  // With the keys in the prompt box already, and with a wheel over the conversation.
  for (const act of ['type', 'wheel'] as const) {
    await page.getByTestId('view-browser').click();
    await expect(view).toHaveAttribute('data-phase', 'live');
    await page.getByTestId('composer').focus();
    say(s, gone);
    const chat = page.getByTestId('chat');
    await expect(chat).toBeVisible();
    if (act === 'type') await page.keyboard.type('and the prices'); else { await chat.hover(); await page.mouse.wheel(0, -40); }
    say(s, {});
    await expect(page.getByTestId('view-browser')).toBeVisible();
    await expect(view, act).toHaveCount(0);
  }
  await page.getByTestId('composer').fill('');
  await ctx.close();
});

test('a tap that was on its way to the conversation as the browser came back over it holds no browser and opens no form', async ({ browser }) => {
  const ctx = await browser.newContext({ ...PHONE, viewport: { width: 375, height: 812 } }), page = await ctx.newPage(), say = await hears(page), view = page.getByTestId('browser-view'), holds: string[] = [];
  page.on('request', (q) => { if (q.url().endsWith('/browser/hold')) holds.push(q.postData() ?? ''); });
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/session/${s.id}`);
  await page.getByTestId('view-browser').click();
  await expect(view).toHaveAttribute('data-phase', 'live');
  for (const id of ['view-take-over', 'view-add-agent']) {
    const b = (await page.getByTestId(id).boundingBox())!;
    say(s, gone);
    await expect(page.getByTestId('chat')).toBeVisible();
    say(s, {});
    await expect(view).toBeVisible();
    // As soon as it takes a press at all.
    await page.waitForFunction((what) => document.querySelector<HTMLButtonElement>(`[data-testid="${what}"]`)?.disabled === false, id, { polling: 'raf' });
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await page.waitForTimeout(300);
    expect([holds, await page.getByTestId('new-session-dialog').count()], id).toEqual([[], 0]);
    await expect(view).toHaveAttribute('data-phase', 'live');
  }
  await page.getByTestId('view-take-over').tap();
  await expect(view, 'one that is meant does').toHaveAttribute('data-phase', 'held');
  await page.getByTestId('view-hand-back').tap();
  await expect(view).toHaveAttribute('data-phase', 'live');
  await ctx.close();
});

test('the keys never fall out of the page with «Browser» or the browser\'s chip: they go on from the view that is there, also in a window that grows, and of Lysica\'s own session from her terminal; her «Settings» stands still too', async ({ browser }) => {
  const her = await fleet.readyLysica(), ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, reducedMotion: 'reduce' }), page = await ctx.newPage(), say = await hears(page), button = page.getByTestId('view-browser');
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/session/${her.id}`);
  await expect(page.getByTestId('terminal-frame')).toBeVisible();
  const settings = () => page.getByTestId('session-settings').evaluate((e) => { const r = e.getBoundingClientRect(), h = e.closest('.session-header')!.getBoundingClientRect(); return [r.left, r.right, r.top - h.top].map(Math.round); });
  for (const width of [320, 375, 700]) {
    await page.setViewportSize({ width, height: 812 });
    say(her, { browser: { profile: null }, ...gone });
    await expect(button).toHaveCount(0);
    const stood = await settings();
    say(her, { browser: { profile: null }, ...there });
    await expect(button).toBeVisible();
    expect(await settings(), `${width} px`).toEqual(stood);
  }
  const chip = page.getByTestId('browser-chip'), focused = () => page.evaluate(() => document.activeElement?.getAttribute('data-testid'));
  for (const width of [375, 800, 1300]) for (const [of, goesOn] of [[s, 'view-chat'], [her, 'terminal-frame']] as const) for (const opened of width < 900 ? [false, true] : [false]) {
    await page.setViewportSize({ width, height: 812 });
    // Not open as its page opens, which would show it at once where it was left open.
    say(of, { browser: { profile: null }, ...gone });
    await page.goto(`${fleet.url}/#/session/${of.id}`);
    await expect(page.locator(`[data-session="${of.id}"]`)).toBeVisible();
    say(of, { browser: { profile: null }, ...there });
    await chip.focus();
    if (opened) { await page.keyboard.press('Enter'); await expect(page.getByTestId('browser-view')).toBeVisible(); }
    say(of, { browser: { profile: null }, ...gone });
    await expect(chip).toHaveCount(0);
    await expect.poll(focused, { message: `the chip, ${width} px, ${goesOn}, ${opened ? 'opened by it' : 'not opened'}` }).toBe(goesOn);
  }
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`${fleet.url}/#/session/${her.id}`);
  for (const chosen of [false, true]) {
    say(her, { browser: { profile: null }, ...there });
    if (chosen) await button.click(); else await button.focus();
    await expect(button).toBeFocused();
    say(her, { browser: { profile: null }, ...gone });
    await expect(button).toHaveCount(0);
    await expect(page.getByTestId('terminal-frame'), chosen ? 'chosen' : 'not chosen').toBeFocused();
  }
  for (const [id, goesOn] of [[her.id, 'terminal-frame'], [s.id, 'view-chat']] as const) {
    await page.goto(`${fleet.url}/#/session/${id}`);
    say(id === her.id ? her : s, { browser: { profile: null }, ...there });
    await button.click();
    await expect(button).toBeFocused();
    await page.setViewportSize({ width: 1300, height: 900 });
    await expect(button).toBeHidden();
    await expect(page.getByTestId(goesOn)).toBeFocused();
    await page.setViewportSize({ width: 375, height: 812 });
  }
  await ctx.close();
});

test('by keyboard «Take over» and «Hand back» are one button that keeps the keys, and an Enter held down is one act; «Add an agent» has them again after its form, and the chip on both sides of 700 px', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 1300, height: 812 }, reducedMotion: 'reduce' }), page = await ctx.newPage(), view = page.getByTestId('browser-view'), holds: string[] = [];
  page.on('request', (q) => { if (q.url().endsWith('/browser/hold')) holds.push(q.postData() ?? ''); });
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/session/${s.id}`);
  await page.getByTestId('browser-chip').click();
  for (const width of [1300, 375]) {
    await page.setViewportSize({ width, height: 812 });
    await expect(view).toHaveAttribute('data-phase', 'live');
    await page.waitForTimeout(600); // the window's new width moved the button, which takes no press for a moment then
    holds.length = 0;
    for (const [id, then, phase] of [['view-take-over', 'view-hand-back', 'held'], ['view-hand-back', 'view-take-over', 'live']] as const) {
      await expect(page.getByTestId(id), 'it takes a press').toBeEnabled();
      await page.getByTestId(id).focus();
      // Held down for longer than the button takes no press after it changed.
      for (let i = 0; i < 16; i++) { await page.keyboard.down('Enter'); await page.waitForTimeout(50); }
      await page.keyboard.up('Enter');
      await expect(view, `${id}, ${width} px`).toHaveAttribute('data-phase', phase);
      await expect(page.getByTestId(then), `${id}, ${width} px`).toBeFocused();
      if (phase !== 'held') continue;
      await page.getByTestId('view-stage').focus();
      await page.keyboard.press('F6');
      await expect(page.getByTestId(then), 'F6 leaves the picture for it').toBeFocused();
    }
    expect(holds, `${width} px`).toEqual(['{"on":true}', '{"on":false}']);
    await expect(page.getByTestId('view-add-agent')).toBeEnabled();
    await page.getByTestId('view-add-agent').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('new-session-dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('new-session-dialog')).toHaveCount(0);
    await expect(page.getByTestId('view-add-agent')).toBeFocused();
  }
  await page.getByTestId('browser-chip').focus();
  for (const height of [400, 812]) {
    await page.setViewportSize({ width: 700, height });
    await expect(page.getByTestId('browser-chip'), `${height} px high`).toBeFocused();
  }
  for (const width of [740, 700, 701]) {
    await page.setViewportSize({ width, height: 812 });
    await expect(page.locator('.session-tools .bv-chip')).toHaveCount(width > 700 ? 0 : 1);
    await expect(page.getByTestId('browser-chip'), `${width} px`).toBeFocused();
  }
  await ctx.close();
});

for (const [on, width, height] of [['a computer', 1440, 1000], ['a phone', 375, 812], ['the smallest phone', 320, 568]] as const) {
  test(`ADR-040: on ${on} a session's conversation and its browser are on one page: side by side where there is room, else one behind the other, and «Chat», «Terminal» and «Browser» each bring what they name`, async ({ browser }) => {
    const small = width < 700, ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', ...(small ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}) });
    const page = await ctx.newPage(), chat = page.getByTestId('chat'), view = page.getByTestId('browser-view'), sort = page.getByTestId('view-switch'), now = (v: string) => expect(sort.locator('[aria-pressed="true"]')).toHaveText(v);
    try {
      await login(page, fleet);
      await page.goto(`${fleet.url}/#/session/${s.id}`);
      await expect(page.locator('.arriving')).toHaveCount(0);
      await expect(chat, 'it opens on its conversation, and watches nothing').toBeVisible();
      await expect(view).toHaveCount(0);
      await expect(page.getByTestId('chat-answer').last()).toContainText('Opened');
      // One switch: it has the browser where the page has room for one view, whole, beside what stands at its left, and nowhere twice.
      await expect(sort.locator('button:visible')).toHaveText(small ? ['Chat', 'Terminal', 'Browser'] : ['Chat', 'Terminal']);
      await now('Chat');
      if (small) expect(await sort.evaluate((e) => {
        const r = e.getBoundingClientRect(), set = document.querySelector('[data-testid="session-settings"]')!.getBoundingClientRect(), head = e.closest('.session-header')!.getBoundingClientRect();
        return [set.right + 4 <= r.left && Math.abs((set.top + set.bottom) / 2 - (r.top + r.bottom) / 2) <= 3, r.right <= head.right, [...e.children].filter((b) => b.scrollWidth > b.clientWidth || b.clientHeight < 40 || b.getBoundingClientRect().width < 43)];
      }), 'beside «Settings», inside its card, no word cut').toEqual([true, true, []]);
      await page.getByTestId(small ? 'view-browser' : 'browser-chip').click();
      await now(small ? 'Browser' : 'Chat');
      await expect(view).toHaveAttribute('data-phase', 'live');
      await expect(chat).toBeVisible({ visible: !small });
      if (!small) {
        const c = (await chat.boundingBox())!;
        expect(c.x + c.width, 'the browser is at its right').toBeLessThanOrEqual((await view.boundingBox())!.x);
      }
      await picture(page, `both-${width}.png`);
      expect(await page.locator('.panel-body').evaluate((e) => e.scrollWidth - e.clientWidth), 'how far the page goes sideways').toBeLessThanOrEqual(0);
      await page.getByTestId('view-terminal').click();
      await expect(page.locator('.term-pane')).toBeVisible();
      await expect(view).toHaveCount(small ? 0 : 1);
      await now('Terminal');
      await picture(page, `terminal-${width}.png`);
      if (small) await page.getByTestId('view-browser').click();
      await expect(view).toHaveAttribute('data-phase', 'live');
      await page.getByTestId('view-chat').click();
      await expect(chat).toBeVisible();
      await expect(page.getByTestId('chat-answer').last(), 'read to its last answer, as it opens').toBeInViewport();
      await expect(view).toHaveCount(small ? 0 : 1);
      if (!small) return;
      await page.getByTestId('view-browser').click();
      await expect(view).toBeVisible();
      await page.setViewportSize({ width: 1200, height: 900 });
      await expect(chat, 'a window that grew has both').toBeVisible();
      await now('Chat');
    } finally { await ctx.close(); }
  });
}

test('a page opened for what only its terminal can answer is on its terminal, also where this device left the browser open last, at every size with room for one of them; beside it where both have room; the next page has the browser again', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce', hasTouch: true, isMobile: true, deviceScaleFactor: 2 }), page = await ctx.newPage(), view = page.getByTestId('browser-view');
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/session/${s.id}`);
  await page.getByTestId('view-browser').click();
  await expect(view).toHaveAttribute('data-phase', 'live');
  await page.goto(`${fleet.url}/#/`);
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: '/cd /w/some-cloned-repo' });
  const card = page.getByTestId('needs-you').getByTestId('need-shop');
  await expect(card).toContainText('trust');
  await expect(card.getByTestId('need-open')).toBeEnabled();
  await expect(async () => { if (!(await page.getByTestId('view-switch').isVisible())) await card.getByTestId('need-open').click({ timeout: 20_000 }); await expect(page.getByTestId('view-switch')).toBeVisible({ timeout: 1000 }); }, 'a tap on what has just come does not count').toPass(); // 20 s: as in chat-pane.spec, two frames of a busy computer
  await expect(page.locator('.term-pane')).toBeVisible();
  await expect(view).toHaveCount(0);
  await expect(page.getByTestId('view-terminal')).toHaveAttribute('aria-pressed', 'true');
  await picture(page, 'opened-for-its-terminal.png');
  // By the room the page has, which is less than the window's: a large phone and a tablet on their sides, and a computer's window.
  for (const [width, height, both] of [[932, 430, false], [1024, 768, false], [1440, 900, true]] as const) {
    await page.goto(`${fleet.url}/#/`);
    await page.setViewportSize({ width, height });
    await page.goto(`${fleet.url}/#/session/${s.id}`);
    await expect(page.locator('.term-pane'), `the terminal at ${width}x${height}`).toBeVisible();
    await expect(page.locator('.panel-over.arriving')).toHaveCount(0);
    await picture(page, `opened-for-its-terminal-${width}.png`);
    await expect(view, `the browser at ${width}x${height}`).toHaveCount(both ? 1 : 0);
    await expect(page.locator('.term-pane')).toBeVisible();
    await expect(page.getByTestId('view-terminal')).toHaveAttribute('aria-pressed', 'true');
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${fleet.url}/#/`);
  await fleet.ok('POST', `/api/sessions/${s.id}/keys`, { keys: ['esc'] });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.state === 'idle'), 60_000, 'that question is gone');
  await page.goto(`${fleet.url}/#/session/${s.id}`);
  await expect(view, 'what this device remembers is still the owner\'s word').toBeVisible();
  await ctx.close();
});

test('on a phone the keys and the prompt box lie over nothing of a browser the owner drives, and stay at the screen\'s foot while they only look', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 640 }, reducedMotion: 'reduce', hasTouch: true, isMobile: true, deviceScaleFactor: 2 }), page = await ctx.newPage(), view = page.getByTestId('browser-view');
  try {
    await login(page, fleet);
    await page.goto(`${fleet.url}/#/session/${s.id}`);
    await expect(page.locator('.arriving')).toHaveCount(0);
    await page.getByTestId('view-browser').tap();
    await expect(view).toHaveAttribute('data-phase', 'live');
    /** With the page at its top: whether the prompt box stands at the screen's foot, whole, and how many px of the view (its picture, the line that types into the page) it lies over. */
    const foot = () => view.evaluate((v) => {
      for (let e = v.parentElement; e; e = e.parentElement) e.scrollTop = 0;
      const [f, all] = [document.querySelector('.session-foot')!.getBoundingClientRect(), v.getBoundingClientRect()];
      return { atFoot: f.top < innerHeight && f.bottom <= innerHeight + 12, over: Math.max(0, Math.round(Math.min(f.bottom, all.bottom) - Math.max(f.top, all.top))) };
    });
    expect((await foot()).atFoot, 'looking: the prompt box stays in sight').toBe(true);
    // Driving, their hands are on the watched page (seen on a phone this low, with the box at the screen's foot: the line that types into the page was under it, whole).
    await view.getByTestId('view-take-over').tap();
    await expect(view).toHaveAttribute('data-phase', 'held');
    await expect(view.getByPlaceholder('Type into the page')).toBeVisible();
    expect((await foot()).over, 'driving: how many px of the view the prompt box lies over').toBe(0);
    await view.getByTestId('view-hand-back').tap();
    await expect(view).toHaveAttribute('data-phase', 'live');
    expect((await foot()).atFoot, 'handed back: in sight again').toBe(true);
    await expect.poll(async () => (await fleet.session('shop')).browsing?.held, { message: 'the hub has it back before the next journey' }).toBe(false);
  } finally { await ctx.close(); }
});

test('on a phone a question that comes while the browser stands there is in sight over it and answered there; as the browser closes by itself the view under it is there again, and so is the keyboard', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, reducedMotion: 'reduce', hasTouch: true, isMobile: true, deviceScaleFactor: 2 }), page = await ctx.newPage();
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/session/${s.id}`);
  await page.getByTestId('view-browser').click();
  await expect(page.getByTestId('browser-view')).toHaveAttribute('data-phase', 'live');
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'create file prices.txt' });
  await expect(page.getByTestId('perm-1')).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('view-browser'), 'nothing changed under a finger').toHaveAttribute('aria-pressed', 'true');
  await picture(page, 'asks-over-the-browser.png');
  await page.getByTestId('perm-1').click();
  await expect.poll(async () => (await fleet.session('shop')).lastMessage).toContain('Created prices.txt');
  // Scrolled a little, with a finger on the picture: the next question comes in over it and moves it nowhere.
  const top = async () => Math.round((await page.getByTestId('view-canvas').boundingBox())!.y);
  await expect(page.locator('.permission'), 'an answered one stands a moment more').toHaveCount(0);
  await page.locator('.panel-body').evaluate((e) => { e.scrollTop += document.querySelector('.session-main')!.getBoundingClientRect().top - e.getBoundingClientRect().top; });
  const stood = await top();
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'create file hours.txt' });
  await expect(page.getByTestId('permission-panel')).toBeAttached();
  expect(Math.abs((await top()) - stood), 'how far the picture moves').toBeLessThanOrEqual(1);
  await fleet.ok('POST', `/api/sessions/${s.id}/answer`, { choice: 3 });
  await expect(page.getByTestId('permission-panel')).toHaveCount(0);
  await page.getByTestId('view-browser').focus();
  await fleet.ok('DELETE', `/api/sessions/${s.id}`);
  await expect(page.getByTestId('view-browser')).toHaveCount(0);
  await expect(page.getByTestId('browser-view')).toHaveCount(0);
  await expect(page.getByTestId('chat')).toBeVisible();
  await expect(page.getByTestId('view-chat')).toBeFocused();
  await ctx.close();
});

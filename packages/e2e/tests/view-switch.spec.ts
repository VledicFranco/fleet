// The one switch of a session's page: its chat, its terminal and, where the page has room for one of them, its browser (ADR-040), with a real browser on a page of this file's own.
// What waits for the owner while the browser stands over the rest, and what is there once it closes.
import { test, expect } from '@playwright/test';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { SessionInfo } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { login, picture } from '../src/ui.ts';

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
});
test.afterAll(async () => { await fleet?.stop(); site?.close(); site?.closeAllConnections(); });
test.describe.configure({ mode: 'serial' });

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
  await expect(async () => { await card.getByTestId('need-open').click({ timeout: 1000 }); await expect(page.getByTestId('view-switch')).toBeVisible({ timeout: 1000 }); }, 'a tap on what has just come does not count').toPass();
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

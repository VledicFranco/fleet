// A session's browser on a phone, in the place of its conversation or its terminal: the picture comes before the prompt box and the terminal's keys, and a tap that was
// on its way to it as it went by itself is none on them. With a real browser on a page of this file's own.
import { test, expect } from '@playwright/test';
import type { SessionInfo } from '@fleet/protocol';
import type { Fleet } from '../src/harness.ts';
import { gone, hears, openShop, PHONE, type Shop } from '../src/shop.ts';
import { login, picture } from '../src/ui.ts';

let shop: Shop, fleet: Fleet, s: SessionInfo;

test.beforeAll(async () => { shop = await openShop(); ({ fleet, s } = shop); });
test.afterAll(async () => { await shop?.stop(); });
test.describe.configure({ mode: 'serial' });

for (const [width, height] of [[320, 568], [360, 640], [390, 664], [412, 732], [390, 844]] as const) {
  test(`ADR-040: on a phone the prompt box and the terminal's keys wait right under a session's browser, watched or driven, and lie over nothing of it: the picture is whole in sight with «Zoom», and they are at the screen's foot again with «Chat» and «Terminal» (${width}x${height})`, async ({ browser }) => {
    const ctx = await browser.newContext({ ...PHONE, viewport: { width, height } }), page = await ctx.newPage(), view = page.getByTestId('browser-view');
    /** With the page at its top: whether they stand at the screen's foot, whole; how many px of the view they lie over and how far under it they are; how much of the picture and of «Zoom» is out of sight (the lowest phone has room for it only under a head of one line: its last px are a swipe away). */
    const look = () => page.evaluate((high) => {
      document.querySelector('.panel-body')!.scrollTop = 0;
      const at = (q: string) => document.querySelector(q)?.getBoundingClientRect(), foot = at('.session-foot')!, all = at('.bv'), past = (q: string) => Math.max(0, Math.round(at(q)!.bottom - innerHeight));
      return { atFoot: Math.abs(foot.bottom - innerHeight) <= 12, ...(all ? { over: Math.max(0, Math.round(all.bottom - foot.top)), under: Math.round(foot.top - all.bottom) < 40, ...(high ? { picture: past('.bv-place'), zoom: past('.bv-zoom') } : {}) } : {}) };
    }, height > 600);
    try {
      await login(page, fleet);
      await page.goto(`${fleet.url}/#/session/${s.id}`);
      await expect(page.locator('.arriving')).toHaveCount(0);
      for (const under of ['chat', 'terminal']) {
        await page.getByTestId(`view-${under}`).tap();
        expect(await look(), `«${under}»`).toEqual({ atFoot: true });
        await page.getByTestId('view-browser').tap();
        await expect(view).toHaveAttribute('data-phase', 'live');
        const { atFoot, ...watched } = await look();
        await picture(page, `watched-over-${under}-${width}x${height}.png`);
        expect(watched, `watched over «${under}», at the screen's foot: ${atFoot}`).toEqual({ over: 0, under: true, ...(height > 600 ? { picture: 0, zoom: 0 } : {}) });
        await view.getByTestId('view-take-over').tap();
        await expect(view).toHaveAttribute('data-phase', 'held');
        await expect(view.getByPlaceholder('Type into the page')).toBeVisible();
        const { over, under: right } = await look();
        expect([over, right], `driven over «${under}», the line that types into the page is free too`).toEqual([0, true]);
        await view.getByTestId('view-hand-back').tap();
        await expect(view).toHaveAttribute('data-phase', 'live');
        await page.getByTestId(`view-${under}`).tap();
        await expect(view).toHaveCount(0);
        expect(await look(), `«${under}» again`).toEqual({ atFoot: true });
      }
      await expect.poll(async () => (await fleet.session('shop')).browsing?.held, { message: 'the hub has it back before the next journey' }).toBe(false);
    } finally { await ctx.close(); }
  });
}

test('a tap that was on its way to a browser as it went by itself, to its picture or to «Enter» under that, sends nothing of what is written in the prompt box, which is there at the screen\'s foot again, and presses no key of the terminal', async ({ browser }) => {
  const ctx = await browser.newContext({ ...PHONE, viewport: { width: 320, height: 568 } }), page = await ctx.newPage(), sent: string[] = [], say = await hears(page, sent), view = page.getByTestId('browser-view'), send = page.getByTestId('composer-send'), prompts: string[] = [], toTop = () => page.locator('.panel-body').evaluate((e) => { e.scrollTop = 0; });
  page.on('request', (q) => { if (q.method() === 'POST' && q.url().endsWith('/prompt')) prompts.push(q.postData() ?? ''); });
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/session/${s.id}`);
  for (const under of ['chat', 'terminal']) for (const driven of [false, true]) {
    const what = `over «${under}», ${driven ? 'driven' : 'watched'}`;
    await page.getByTestId(`view-${under}`).tap();
    await page.getByTestId('composer').fill('and the prices');
    await toTop();
    const spots = await Promise.all([send, ...(under === 'terminal' ? [page.getByTestId('key-1')] : [])].map(async (b) => { const r = (await b.boundingBox())!; return [r.x + r.width / 2, r.y + r.height / 2] as const; }));
    for (const spot of spots) {
      await page.getByTestId('view-browser').tap();
      await expect(view).toHaveAttribute('data-phase', 'live');
      if (driven) { await page.getByTestId('view-take-over').tap(); await expect(view).toHaveAttribute('data-phase', 'held'); }
      await expect(page.locator('.arriving'), 'it has stood there for a while').toHaveCount(0);
      await toTop();
      expect(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.bv'), spot), `${what}: the finger is on the view`).toBe(true);
      // The page's own clock stands still from here to the tap: on a busy computer that comes later than a finger that was on its way.
      await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 1000);
      say(s, gone);
      await expect(view).toHaveCount(0);
      sent.length = 0;
      await page.touchscreen.tap(...spot);
      await page.clock.resume();
      await page.waitForTimeout(300);
      expect([prompts, sent.filter((m) => m.includes('"t":"input"')), await page.getByTestId('composer').inputValue()], what).toEqual([[], [], 'and the prices']);
      // The real one never went: it is handed back as if it had.
      if (driven) await fleet.ok('POST', `/api/sessions/${s.id}/browser/hold`, { on: false });
      say(s, {});
    }
  }
  await send.tap();
  await expect.poll(() => prompts.length, 'one that is meant does').toBe(1);
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.state === 'idle' && x.lastPrompt === 'and the prices'), 60_000, 'it is done with that');
  await ctx.close();
});

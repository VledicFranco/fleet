// A session's browser on a phone, in the place of its conversation or its terminal: the picture comes before the prompt box and the terminal's keys, and a tap that was
// on its way to it as it went, or a hold ended, by itself is none on them. With a real browser on a page of this file's own.
import { test, expect, type Locator } from '@playwright/test';
import type { SessionInfo } from '@fleet/protocol';
import type { Fleet } from '../src/harness.ts';
import { gone, hears, openShop, PHONE, type Shop } from '../src/shop.ts';
import { login, picture } from '../src/ui.ts';

let shop: Shop, fleet: Fleet, s: SessionInfo;
const middle = async (what: Locator) => { const r = (await what.boundingBox())!; return [r.x + r.width / 2, r.y + r.height / 2] as const; }, bottom = async (what: Locator) => { const r = (await what.boundingBox())!; return r.y + r.height; };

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

test('a permission that comes while the owner drives over «Terminal» brings neither the keys nor the prompt box over the view, and a tap that was on its way to the picture as the hold ends or the browser goes by itself does not approve it: the key that does is under the finger by then', async ({ browser }) => {
  const ctx = await browser.newContext({ ...PHONE, viewport: { width: 390, height: 844 } }), page = await ctx.newPage(), sent: string[] = [], say = await hears(page, sent), view = page.getByTestId('browser-view'), yes = page.getByTestId('key-1'), foot = page.locator('.session-foot');
  const now = () => fleet.session('shop');
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/session/${s.id}`);
  await page.getByTestId('view-terminal').tap();
  const low = await bottom(foot);
  for (const how of ['the hold ends', 'the browser goes'] as const) {
    const file = `${how.replaceAll(' ', '-')}.txt`;
    await page.getByTestId('view-browser').tap();
    await expect(view).toHaveAttribute('data-phase', 'live');
    await view.getByTestId('view-take-over').tap();
    await expect(view).toHaveAttribute('data-phase', 'held');
    await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: `create file ${file}` });
    await expect(page.getByTestId('permission-panel')).toBeVisible();
    await expect(page.getByTestId('composer-waits')).toBeAttached();
    expect(Math.max(0, Math.round(await bottom(view) - (await foot.boundingBox())!.y)), `px of the view that they lie over, before ${how}`).toBe(0);
    // Where the key will be, at the screen's foot, with the picture there now.
    const [x, y] = await middle(yes), spot = [x, y + low - await bottom(foot)] as const;
    await page.locator('.panel-body').evaluate((e, by) => { e.scrollTop += by; }, (await middle(view.getByTestId('view-canvas')))[1] - spot[1]);
    await expect(page.locator('.arriving'), 'all of it has stood for a while').toHaveCount(0);
    expect(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.bv-picture'), spot), 'the finger is on the picture').toBe(true);
    await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 1000);
    if (how === 'the hold ends') { await fleet.ok('POST', `/api/sessions/${s.id}/browser/hold`, { on: false }); await expect(view).toHaveAttribute('data-phase', 'live'); }
    else { say(await now(), gone); await expect(view).toHaveCount(0); }
    const key = (await yes.boundingBox())!;
    expect([Math.abs(key.x + key.width / 2 - spot[0]) < key.width / 2, Math.abs(key.y + key.height / 2 - spot[1]) < key.height / 2], 'the key is under it').toEqual([true, true]);
    sent.length = 0;
    await page.touchscreen.tap(...spot);
    await page.clock.resume();
    await page.waitForTimeout(300);
    expect([sent.filter((m) => m.includes('"t":"input"')), (await now()).state], how).toEqual([[], 'awaiting-permission']);
    await expect(page.locator('.arriving')).toHaveCount(0);
    await page.touchscreen.tap(...spot);
    await expect.poll(async () => (await now()).lastMessage, 'one that is meant does').toContain(`Created ${file}`);
    if (how === 'the browser goes') await fleet.ok('POST', `/api/sessions/${s.id}/browser/hold`, { on: false });
  }
  await ctx.close();
});

test('a tap that was on its way to a browser presses no key that waits under it before and after either: to the line that types into the page as a hold ends with nothing asked, and to a high picture that the owner only looks at, scrolled down to it, as it goes by itself while a permission waits', async ({ browser }) => {
  const ctx = await browser.newContext({ ...PHONE, viewport: { width: 390, height: 844 } }), page = await ctx.newPage(), sent: string[] = [], say = await hears(page, sent), view = page.getByTestId('browser-view'), yes = page.getByTestId('key-1'), foot = page.locator('.session-foot'), body = page.locator('.panel-body');
  const on = (at: readonly [number, number], what: string) => page.evaluate(([x, y, q]) => !!document.elementFromPoint(x, y)?.closest(q), [...at, what] as const);
  /** What is on its way to `spot` lands there as `ends` has moved the key under it, on the page's own clock. */
  const lands = async (spot: readonly [number, number], ends: () => Promise<void>) => {
    await expect(page.locator('.arriving'), 'all of it has stood for a while').toHaveCount(0);
    await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 1000);
    await ends();
    const key = (await yes.boundingBox())!;
    expect([Math.abs(key.x + key.width / 2 - spot[0]) < key.width / 2, Math.abs(key.y + key.height / 2 - spot[1]) < key.height / 2], 'the key is under it').toEqual([true, true]);
    sent.length = 0;
    await page.touchscreen.tap(...spot);
    await page.clock.resume();
    await page.waitForTimeout(300);
    expect(sent.filter((m) => m.includes('"t":"input"'))).toEqual([]);
  };
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/session/${s.id}`);
  await page.getByTestId('view-terminal').tap();
  await page.getByTestId('view-browser').tap();
  await expect(view).toHaveAttribute('data-phase', 'live');
  await view.getByTestId('view-take-over').tap();
  await expect(view).toHaveAttribute('data-phase', 'held');
  // The keys come up by the height of the line that goes, and the first of them then lie under its lower edge, by a few px: tapped in the middle, for those depend on the letters.
  const line = view.locator('.bv-type'), [x, y] = await middle(yes);
  await lands([x, y - (await line.boundingBox())!.height], async () => { await fleet.ok('POST', `/api/sessions/${s.id}/browser/hold`, { on: false }); await expect(line).toHaveCount(0); });

  await page.getByTestId('view-terminal').tap();
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'create file watched.txt' });
  await expect(page.getByTestId('permission-panel')).toBeVisible();
  // Where the key is with the page at its end, which is as far as it is scrolled once the high picture is gone.
  const far = await body.evaluate((e) => { e.scrollTop = e.scrollHeight; return e.scrollTop; }), spot = await middle(yes);
  await page.addStyleTag({ content: '.bv-stage { --bv-shape: .46 !important; }' });
  await page.getByTestId('view-browser').tap();
  await expect(view).toHaveAttribute('data-phase', 'live');
  await body.evaluate((e, to) => { e.scrollTop = to; }, far + 20);
  expect([await on(spot, '.bv-picture'), Math.round((await foot.boundingBox())!.y - await bottom(view)) >= 0], 'the finger is on the picture, and the keys are under that').toEqual([true, true]);
  await lands(spot, async () => { say(await fleet.session('shop'), gone); await expect(view).toHaveCount(0); });
  expect((await fleet.session('shop')).state).toBe('awaiting-permission');
  await expect(page.locator('.arriving')).toHaveCount(0);
  await page.touchscreen.tap(...spot);
  await expect.poll(async () => (await fleet.session('shop')).lastMessage, 'one that is meant does').toContain('Created watched.txt');
  await ctx.close();
});

test('whatever moves the prompt box and the terminal\'s keys by itself, a tap that was on its way then is none in them: a question answered over the watched picture folds a moment later, that page gets another shape, the browser is back in its place, a question goes with no browser there; what the owner scrolled by hand takes a tap at once, and so does what stood', async ({ browser }) => {
  const ctx = await browser.newContext({ ...PHONE, viewport: { width: 390, height: 844 } }), page = await ctx.newPage(), sent: string[] = [], say = await hears(page, sent), view = page.getByTestId('browser-view'), key = page.getByTestId('key-1'), send = page.getByTestId('composer-send'), esc = page.getByTestId('key-esc'), body = page.locator('.panel-body'), prompts: string[] = [];
  page.on('request', (q) => { if (q.method() === 'POST' && q.url().endsWith('/prompt')) prompts.push(q.postData() ?? ''); });
  const typed = () => sent.filter((m) => m.includes('"t":"input"')), asks = async (file: string) => {
    await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: `create file ${file}.txt` });
    await expect(page.getByTestId('permission-panel')).toBeVisible();
    await expect(page.getByTestId('composer-waits')).toBeAttached();
  }, answered = async () => { await expect(page.getByTestId('composer-waits')).toHaveCount(0); }, idle = () => fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.state === 'idle'), 60_000, 'it is done with that');
  /** On the page's own clock, which stands still but for what `moves` needs: on a busy computer a tap of this test comes later than a finger that was on its way. */
  const still = async () => { await expect(page.locator('.arriving'), 'all of it has stood for a while').toHaveCount(0); await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 1000); };
  const lands = async (on: Locator, how: string, moves: () => Promise<number | void>) => {
    await body.evaluate((e) => { e.scrollTop = 0; });
    await still();
    const [, stood] = await middle(on), from = (await moves()) ?? stood, spot = await middle(on);
    expect(Math.abs(spot[1] - from), `${how}: how far it moved`).toBeGreaterThan(8);
    expect(await on.evaluate((e, [x, y]) => { const at = document.elementFromPoint(x, y); return !!at && (e.contains(at) || at.contains(e)); }, spot), `${how}: nothing is over it`).toBe(true);
    sent.length = 0;
    await page.touchscreen.tap(...spot);
    await page.clock.resume();
    await page.waitForTimeout(300);
    expect([typed(), prompts, await page.getByTestId('composer').inputValue()], how).toEqual([[], [], 'and the prices']);
  };
  await page.clock.install();
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/session/${s.id}`);
  await page.getByTestId('view-terminal').tap();
  await page.getByTestId('composer').fill('and the prices');
  await page.getByTestId('view-browser').tap();
  await expect(view).toHaveAttribute('data-phase', 'live');
  for (const [name, on] of [['key', key], ['send', send]] as const) {
    await asks(`folds-${name}`);
    await lands(on, `the answered question folds, ${name}`, async () => {
      const top = (await view.boundingBox())!.y;
      await page.getByTestId('perm-1').tap();
      await answered();
      for (let i = 0; i < 60 && (await view.boundingBox())!.y === top; i++) await page.clock.runFor(50);
      expect((await view.boundingBox())!.y, 'the picture has moved').toBeLessThan(top);
    });
    await idle();
  }
  for (const [name, on, shape] of [['key', key, 1.4], ['send', send, 1.9]] as const) await lands(on, `another shape, ${name}`, async () => { await page.addStyleTag({ content: `.bv-stage { --bv-shape: ${shape} !important; }` }); });
  await lands(send, 'the browser is back', async () => {
    say(s, gone);
    await expect(view).toHaveCount(0);
    await page.clock.runFor(1000);
    await expect(page.locator('.arriving')).toHaveCount(0);
    const [, stood] = await middle(send);
    say(s, {});
    await expect(view).toBeVisible();
    return stood;
  });
  // By hand, under the browser and at the screen's foot: nothing holds it up, and nothing that was written does.
  for (const where of ['browser', 'terminal']) {
    await page.getByTestId(`view-${where}`).tap();
    await body.evaluate((e) => { e.scrollTop = 0; });
    await still();
    await page.getByTestId('composer').fill('and the prices, please');
    await body.evaluate((e) => { e.scrollTop += 60; });
    sent.length = 0;
    await page.touchscreen.tap(...await middle(esc));
    await expect.poll(() => typed().length, `scrolled by hand, «${where}»`).toBe(1);
    await page.clock.resume();
    await page.getByTestId('composer').fill('and the prices');
  }
  await asks('goes');
  await lands(send, 'a question goes, no browser', async () => { await fleet.ok('POST', `/api/sessions/${s.id}/answer`, { choice: 3 }); await answered(); });
  await idle();
  await ctx.close();
});

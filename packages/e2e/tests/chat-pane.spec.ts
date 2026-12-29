// The conversation with Lysica is always on the screen beside the canvas (UX.md rule 10, app/Chat.tsx): at its right on a desk, a
// tablet and a phone on its side, under it on a phone held upright. The owner drags the line between the two, by pointer or by keys,
// and the size stays in this browser; the canvas keeps clear of it and is still moved and zoomed. The talk button stands where her
// line begins. What the canvas brings into view beside it: mission-room.spec.ts. What is said in it: lysica.spec.ts, conversation.spec.ts.
import { test, expect, type Browser, type Locator, type Page } from '@playwright/test';
import { FakeGemini, FAKE_GEMINI_KEY } from '../src/fake-gemini.ts';
import { Fleet } from '../src/harness.ts';
import { lineStands, login, picture } from '../src/ui.ts';

const DESK = { width: 1440, height: 900 }, TABLET = { width: 820, height: 1100 }, PHONE = { width: 390, height: 800 };
type Size = typeof DESK;
const named = (s: Size) => `${s.width}x${s.height}`;

/** A page of its own for each test: what one drags is kept in its browser, and no other test's. A phone is touched. */
const open = async (browser: Browser, fleet: Fleet, viewport: Size, at = ''): Promise<Page> => {
  const phone = viewport.width < 700;
  const page = await (await browser.newContext({ reducedMotion: 'reduce', viewport, ...(phone ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}) })).newPage();
  await login(page, fleet);
  if (at) await page.goto(`${fleet.url}/${at}`);
  for (const id of ['chat-pane', 'lys-input']) await expect(page.getByTestId(id)).toBeVisible();
  await expect(page.getByTestId('session-card-one')).toBeAttached();
  await lineStands(page);
  return page;
};
const box = async (l: Locator) => (await l.boundingBox())!;
const camera = (page: Page) => page.locator('.react-flow__viewport').getAttribute('style');
const grip = (page: Page) => page.getByTestId('chat-grip');
/** How large the conversation is, as the line between the two says it to whoever cannot see it. */
const size = async (page: Page) => Number(await grip(page).getAttribute('aria-valuenow'));
const limits = async (page: Page) => [Number(await grip(page).getAttribute('aria-valuemin')), Number(await grip(page).getAttribute('aria-valuemax'))];
/** What this browser keeps of it: null where nobody chose a size, or took the choice back. */
const kept = (page: Page, what: 'width' | 'height') => page.evaluate((k) => JSON.parse(localStorage.getItem(`fleet.chat.${k}`) ?? 'null') as number | null, what);
/** A place on the canvas's own ground, with no card, zone or control on it: where a hand takes hold to move it. */
const ground = (page: Page, within: { x: number; y: number; width: number; height: number }) => page.evaluate((w) => {
  for (let y = w.y + 12; y < w.y + w.height - 12; y += 12) for (let x = w.x + 12; x < w.x + w.width - 12; x += 12) {
    if (document.elementFromPoint(x, y)?.classList.contains('react-flow__pane')) return { x, y };
  }
  return null;
}, within);
/** Drags the canvas by its ground, inside `within`, and says whether its view moved. */
const pans = async (page: Page, within: { x: number; y: number; width: number; height: number }) => {
  const from = await ground(page, within);
  expect(from, 'some of the canvas\'s ground is free to take hold of').not.toBeNull();
  const before = await camera(page);
  await page.mouse.move(from!.x, from!.y);
  await page.mouse.down();
  await page.mouse.move(from!.x - 30, from!.y + 20, { steps: 4 });
  await page.mouse.move(from!.x - 60, from!.y + 40, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => camera(page), { message: 'the canvas goes with the hand' }).not.toBe(before);
};
/** Drags the line between the two to a place on the screen. */
const drags = async (page: Page, to: { x?: number; y?: number }) => {
  const g = await box(grip(page)), from = { x: g.x + g.width / 2, y: g.y + g.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + (to.x ?? from.x)) / 2, (from.y + (to.y ?? from.y)) / 2, { steps: 3 });
  await page.mouse.move(to.x ?? from.x, to.y ?? from.y, { steps: 3 });
  await page.mouse.up();
};
const meet = (a: { x: number; y: number; width: number; height: number }, b: typeof a) => a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;

test.describe('with a hub that has no voice', () => {
  let fleet: Fleet;
  test.beforeAll(async () => {
    fleet = await Fleet.start({ nodes: ['alpha'] });
    await fleet.loggedInAccount('alpha', 'main');
    for (const name of ['one', 'two', 'three']) await fleet.readyWorker('alpha', name);
    const her = await fleet.readyLysica();
    // Something said, and something that needs the owner: the conversation and the tray both have what they are for.
    await fleet.ok('POST', `/api/sessions/${her.id}/prompt`, { text: 'How many workers are there?' });
    await fleet.waitFor((st) => st.sessions.some((s) => s.id === her.id && s.state === 'idle' && !!s.lastMessage), 60_000, 'her answer');
    await fleet.ok('POST', `/api/sessions/${(await fleet.session('one')).id}/prompt`, { text: 'create file prices.txt' });
    await fleet.waitFor((st) => st.sessions.some((s) => s.name === 'one' && s.state === 'awaiting-permission'), 60_000, 'a question for the owner');
  });
  test.afterAll(async () => { await fleet?.stop(); });

  for (const viewport of [DESK, TABLET]) {
    test(`at ${named(viewport)} the conversation is at the right of the canvas, both on the screen at the fleet's address and at hers, and the canvas is still moved by its ground`, async ({ browser }) => {
      const page = await open(browser, fleet, viewport);
      for (const at of ['#/', '#/lysica']) {
        await page.goto(`${fleet.url}/${at}`);
        await expect(page.locator('.app')).toHaveAttribute('data-split', 'side');
        await expect(page.getByTestId('panel'), 'nothing covers the two').toHaveCount(0);
        await expect(page.getByTestId('lys-thread')).toBeVisible();
        // With a mouse, her own address gives the keys to her line.
        if (at === '#/lysica') await expect(page.getByTestId('lys-input')).toBeFocused();
        const pane = await box(page.getByTestId('chat-pane')), map = await box(page.getByTestId('fleet-map'));
        expect(pane.x + pane.width, `${at}: all of it on the screen`).toBeLessThanOrEqual(viewport.width);
        expect(pane.y + pane.height).toBeLessThanOrEqual(viewport.height);
        expect(pane.x, `${at}: it is the right part of the page`).toBeGreaterThan(viewport.width / 2 - 1);
        expect(pane.width).toBeGreaterThanOrEqual(320);
        expect(map.x, `${at}: the canvas begins at the left`).toBeLessThanOrEqual(0);
        // What the canvas shows is beside the conversation, never under it.
        await expect(page.getByTestId('session-card-one')).toBeInViewport();
        const card = await box(page.getByTestId('session-card-one'));
        expect(card.x + card.width, `${at}: a card of the canvas is clear of the conversation`).toBeLessThanOrEqual(pane.x);
        await pans(page, { x: 0, y: 70, width: pane.x, height: viewport.height - 70 });
        await picture(page, `side-${named(viewport)}-${at === '#/' ? 'fleet' : 'lysica'}.png`);
      }
      await page.context().close();
    });
  }

  test('the line between the two is dragged and moved by the arrow keys; the canvas\'s own controls stay clear of the conversation; the width is kept over a reload, and a double click sets it back', async ({ browser }) => {
    const page = await open(browser, fleet, DESK), pane = page.getByTestId('chat-pane');
    const first = (await box(pane)).width;
    expect([await size(page), await kept(page, 'width')], 'the first size, which nobody chose').toEqual([Math.round(first), null]);
    await expect(grip(page)).toHaveAttribute('role', 'separator');
    await expect(grip(page)).toHaveAttribute('aria-orientation', 'vertical');
    /** The camera's buttons, the line of counts and the tray of what needs the owner: none under the conversation, each on the screen. */
    const clear = async (when: string) => {
      const p = await box(pane);
      for (const what of [page.locator('.hud-controls'), page.getByTestId('status'), page.getByTestId('needs-you')]) {
        await expect(what).toBeVisible();
        await expect.poll(async () => { const b = await box(what); return b.x >= 0 && b.x + b.width <= p.x ? 'clear' : `from ${Math.round(b.x)} to ${Math.round(b.x + b.width)}, the conversation begins at ${Math.round(p.x)}`; }, { message: `${when}: ${what} is on the screen, beside the conversation` }).toBe('clear');
      }
    };
    await clear('at first');

    const g = await box(grip(page));
    await drags(page, { x: g.x + g.width / 2 - 160 });
    // By as much as the hand went, to the pixel the pointer was on: a mouse stands between two.
    await expect.poll(async () => Math.abs((await box(pane)).width - first - 160), { message: 'dragged towards the canvas, it is wider by as much' }).toBeLessThanOrEqual(1);
    const wide = await size(page);
    expect(Math.round((await box(pane)).width), 'the line says the width it has').toBe(wide);
    await clear('dragged wider');
    await pans(page, { x: 0, y: 70, width: (await box(pane)).x, height: DESK.height - 70 });

    await grip(page).focus();
    await page.keyboard.press('ArrowLeft');
    await expect.poll(() => size(page), { message: 'the arrow that points at the canvas makes it wider' }).toBe(wide + 24);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => size(page)).toBe(wide - 24);
    await expect.poll(async () => Math.round((await box(pane)).width)).toBe(wide - 24);
    const [least, most] = await limits(page);
    await page.keyboard.press('End');
    await expect.poll(() => size(page), { message: 'its most leaves the canvas a zone\'s width' }).toBe(most);
    expect((await box(pane)).x, 'some of the canvas is left').toBeGreaterThanOrEqual(300);
    await clear('at its most');
    await page.keyboard.press('Home');
    await expect.poll(() => size(page)).toBe(least);
    await clear('at its least');
    await page.keyboard.press('ArrowLeft');
    await expect.poll(() => size(page)).toBe(least + 24);
    expect(await kept(page, 'width')).toBe(least + 24);

    await page.reload();
    await expect(pane).toBeVisible();
    await expect.poll(async () => Math.round((await box(pane)).width), { message: 'the same after a reload' }).toBe(least + 24);
    await clear('after a reload');
    await grip(page).dblclick();
    await expect.poll(async () => Math.round((await box(pane)).width), { message: 'a double click sets it back' }).toBe(Math.round(first));
    expect(await kept(page, 'width')).toBeNull();
    await clear('set back');
    for (const id of ['map-zoom-in', 'map-zoom-out', 'map-arrange', 'map-fit']) await expect(page.getByTestId(id), 'a wide canvas has all of the camera\'s buttons').toBeVisible();
    await page.context().close();
    // On a tablet the canvas beside the conversation is as narrow as a phone's, and has a phone's one button of the camera: the others would stand on her.
    const tablet = await open(browser, fleet, TABLET);
    expect((await box(tablet.getByTestId('chat-pane'))).x, 'the canvas, at the left of the conversation').toBeLessThanOrEqual(700);
    await expect(tablet.getByTestId('map-fit')).toBeVisible();
    for (const id of ['map-zoom-in', 'map-zoom-out', 'map-arrange']) await expect(tablet.getByTestId(id)).toBeHidden();
    await tablet.context().close();
  });

  test('on a phone held upright the conversation is under the canvas, her line alone at first: the line between them is tapped open and dragged from its least to its most, the canvas over it is still moved and zoomed, the height is kept over a reload, and at her address it is the page until that line is tapped', async ({ browser }) => {
    const page = await open(browser, fleet, PHONE), pane = page.getByTestId('chat-pane');
    await expect(page.locator('.app')).toHaveAttribute('data-split', 'foot');
    await expect(grip(page)).toHaveAttribute('aria-orientation', 'horizontal');
    const at = await box(pane);
    expect([at.x, Math.round(at.width), Math.round(at.y + at.height)], 'across the foot of the screen').toEqual([0, PHONE.width, PHONE.height]);
    // At first it is her line alone, and the map has the screen: no more than that line needs.
    await expect(pane).toHaveAttribute('data-short', 'true');
    expect(at.height, 'her line alone').toBeLessThan(130);
    await expect(page.getByTestId('lys-thread')).toBeHidden();
    await expect(page.getByTestId('lys-input')).toBeInViewport({ ratio: 1 });
    const [least, most] = await limits(page);
    expect(least, 'between a least and a most').toBeLessThan(most);
    expect([await size(page), await kept(page, 'height')]).toEqual([least, null]);
    // A tap on the line between the two opens the conversation over her line; another folds it again.
    await grip(page).click();
    await expect(pane).not.toHaveAttribute('data-short', 'true');
    await expect(page.getByTestId('lys-thread')).toBeVisible();
    expect((await box(pane)).y, 'the canvas keeps the upper part').toBeGreaterThan(PHONE.height / 3);
    await grip(page).click();
    await expect(pane).toHaveAttribute('data-short', 'true');

    await drags(page, { y: 0 });
    // A permission waits folded over it, whose answers are whole first (pane-phone.spec.ts): its most is the window's, less the little those lack.
    await expect.poll(async () => Math.round((await box(pane)).height) - (await limits(page))[1], { message: 'dragged up: its most' }).toBe(0);
    expect(Math.floor((most - (await limits(page))[1]) / 40), 'the window\'s most, less the little that the permission\'s answers lack').toBe(0);
    expect((await box(pane)).y, 'a strip of the canvas is left under the bar').toBeGreaterThanOrEqual(64 + 170);
    await expect(page.getByTestId('lys-input')).toBeInViewport({ ratio: 1 });
    await drags(page, { y: PHONE.height - 2 });
    await expect.poll(() => size(page), { message: 'dragged down as far as it goes: its least' }).toBe(least);
    await expect(pane, 'which is her line alone').toHaveAttribute('data-short', 'true');
    await expect(page.getByTestId('lys-input'), 'her line is still whole').toBeInViewport({ ratio: 1 });
    await drags(page, { y: PHONE.height - 300 });
    await expect.poll(async () => Math.abs(await size(page) - 300), { message: 'as high as where the hand let go' }).toBeLessThanOrEqual(1);
    const high = await size(page);
    expect(await kept(page, 'height')).toBe(high);
    // Folded by a tap and opened by another, it is as high as the owner made it.
    await grip(page).click();
    await expect(pane).toHaveAttribute('data-short', 'true');
    await grip(page).click();
    await expect.poll(() => size(page), { message: 'opened again at the height it was dragged to' }).toBe(high);

    // The canvas over it: moved by its ground, and zoomed (the keys of the camera: a pinch is not this fixture's).
    const above = { x: 0, y: 70, width: PHONE.width, height: (await box(pane)).y - 70 };
    await pans(page, above);
    const before = await camera(page);
    await page.keyboard.press('+');
    await expect.poll(() => camera(page), { message: 'nearer' }).not.toBe(before);
    expect((await camera(page))!.match(/scale\(([\d.]+)\)/)?.[1], 'it is another scale').not.toBe(before!.match(/scale\(([\d.]+)\)/)?.[1]);
    await picture(page, 'foot-phone.png');

    await page.reload();
    await expect(pane).toBeVisible();
    await expect.poll(async () => Math.round((await box(pane)).height), { message: 'the same after a reload' }).toBe(high);
    await grip(page).focus();
    await page.keyboard.press('ArrowUp');
    await expect.poll(() => size(page), { message: 'the arrow that points at the canvas makes it higher' }).toBe(high + 24);
    // At her own address it is the page: all under the bar. A tap on its line leads back to the canvas, where it is as high as it was.
    await page.goto(`${fleet.url}/#/lysica`);
    await expect.poll(async () => { const b = await box(pane); return [Math.round(b.y), Math.round(b.y + b.height)]; }, { message: 'all under the bar' }).toEqual([64, PHONE.height]);
    await expect(page.getByTestId('needs-you'), 'no tray over the page').toHaveCount(0);
    await grip(page).click();
    await expect.poll(() => new URL(page.url()).hash || '#/', { message: 'back at the canvas' }).toBe('#/');
    await expect.poll(async () => Math.round((await box(pane)).height), { message: 'as high as it was on the canvas' }).toBe(high + 24);
    await page.context().close();
  });

  test('in a window too low for the two, a phone on its side, the conversation is her line under the canvas: a tap on the line between them, or the key that would make it higher, makes it the page at her address, and a tap there leads back', async ({ browser }) => {
    const SIDE = { width: 844, height: 390 };
    const page = await open(browser, fleet, SIDE), pane = page.getByTestId('chat-pane');
    await expect(page.locator('.app')).toHaveAttribute('data-split', 'foot');
    await expect(pane).toHaveAttribute('data-short', 'true');
    const [least, most] = await limits(page);
    expect(most, 'no drag makes it higher here').toBe(least);
    const at = await box(pane);
    expect([at.x, Math.round(at.width), Math.round(at.y + at.height)], 'across the foot').toEqual([0, SIDE.width, SIDE.height]);
    await expect(page.getByTestId('lys-input')).toBeInViewport({ ratio: 1 });
    for (const opens of ['a tap', 'ArrowUp', 'a drag up'] as const) {
      if (opens === 'a tap') await grip(page).click();
      else if (opens === 'ArrowUp') { await grip(page).focus(); await page.keyboard.press('ArrowUp'); }
      else await drags(page, { y: 120 });
      await expect(page, opens).toHaveURL(/#\/lysica$/);
      await expect.poll(async () => { const b = await box(pane); return [Math.round(b.y), Math.round(b.y + b.height)]; }, { message: `${opens}: all under the bar` }).toEqual([64, SIDE.height]);
      await expect(pane).not.toHaveAttribute('data-short', 'true');
      await expect(page.getByTestId('lys-thread')).toBeVisible();
      await expect(page.getByTestId('lys-input')).toBeInViewport({ ratio: 1 });
      // Back to the canvas: her line alone again, and nothing was kept as a height the owner chose.
      await grip(page).click();
      await expect.poll(() => new URL(page.url()).hash || '#/', { message: 'back at the canvas' }).toBe('#/');
      await expect(pane).toHaveAttribute('data-short', 'true');
      expect(await kept(page, 'height')).toBeNull();
    }
    // A wide window as low: any page, a narrow one on its right end too, takes her line's place. Out of sight it takes no key and is read to nobody.
    await page.setViewportSize({ width: 1100, height: 440 });
    await expect(pane).toBeVisible();
    await expect(pane).not.toHaveAttribute('inert', '');
    await page.goto(`${fleet.url}/#/accounts`);
    await expect(page.getByTestId('panel')).toBeVisible();
    await expect(pane).toBeHidden();
    await expect(pane).toHaveAttribute('inert', '');
    await page.goto(`${fleet.url}/#/`);
    await expect(pane).toBeVisible();
    await expect(pane).not.toHaveAttribute('inert', '');
    await page.context().close();
  });

  test('with no voice on the hub the talk button still stands where her line begins: off, and it says why; there is no moon', async ({ browser }) => {
    for (const viewport of [DESK, PHONE]) {
      const page = await open(browser, fleet, viewport), pane = page.getByTestId('chat-pane');
      const off = page.getByTestId('lys-mic-off');
      await expect(off).toBeVisible();
      await expect(off).toBeDisabled();
      await expect(off).toHaveAttribute('title', 'Talking to her needs GEMINI_API_KEY on the hub.');
      await expect(off).toHaveAttribute('aria-label', 'Talking to her needs GEMINI_API_KEY on the hub.');
      await expect(page.getByTestId('lys-mic')).toHaveCount(0);
      const b = await box(off), line = await box(page.getByTestId('lys-input')), row = await box(pane.locator('.lys-inputrow'));
      expect(b.x + b.width, `${named(viewport)}: before her line`).toBeLessThanOrEqual(line.x);
      expect(b.x - row.x, 'the first thing in its row').toBeLessThan(16);
      expect(b.y < line.y + line.height && line.y < b.y + b.height, 'on the line\'s own row').toBe(true);
      await expect(pane.locator('.lys-mic-moon, .lys-moon')).toHaveCount(0);
      await page.context().close();
    }
  });

  for (const viewport of [DESK, TABLET, PHONE]) {
    test(`with letters 15% wider nothing of the conversation or of the canvas's controls is cut or lies over another at ${named(viewport)}, and the page has no scroll bar sideways`, async ({ browser }) => {
      const page = await open(browser, fleet, viewport), pane = page.getByTestId('chat-pane');
      // The suite has no helper for another font: every letter gets 0.075em more, which is 15% of a letter half an em wide.
      await page.addStyleTag({ content: '*, *::before, *::after { letter-spacing: .075em !important; }' });
      if (viewport === PHONE) {
        // A phone shows her line alone at first: that is whole and on the screen too, before a tap on the line between the two opens the conversation.
        await expect(pane).toHaveAttribute('data-short', 'true');
        const p = await box(pane);
        expect([p.x >= 0, p.x + p.width <= viewport.width, p.y >= 0, p.y + p.height <= viewport.height], 'her line alone is on the screen').toEqual([true, true, true, true]);
        for (const id of ['lys-mic-off', 'lys-input']) {
          const b = await box(page.getByTestId(id));
          expect([b.x >= p.x - 1, b.x + b.width <= p.x + p.width + 1, b.y >= p.y - 1, b.y + b.height <= p.y + p.height + 1], `her line alone: ${id} is inside it`).toEqual([true, true, true, true]);
        }
        expect(await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - innerWidth)), 'her line alone: nothing wider than the window').toBe(0);
        await grip(page).click();
        await expect(pane).not.toHaveAttribute('data-short', 'true');
      }
      for (const tab of ['chat', 'her']) {
        await page.getByTestId(`lys-tab-${tab}`).click();
        await expect(page.getByTestId(tab === 'chat' ? 'lys-thread' : 'lys-her')).toBeVisible();
        expect(await page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, document.body.scrollWidth - innerWidth].map((d) => Math.max(0, d))), `${tab}: nothing wider than the window`).toEqual([0, 0]);
        const p = await box(pane);
        expect([p.x >= 0, p.x + p.width <= viewport.width, p.y >= 0, p.y + p.height <= viewport.height], `${tab}: the conversation is on the screen`).toEqual([true, true, true, true]);
        // What scrolls inside it scrolls up and down only, and what does not scroll shows all it has.
        expect(await pane.evaluate((e) => [e, ...e.querySelectorAll('.lys, .lys-top, .lys-tabs, .lys-panel, .lys-thread, .lys-lines, .lys-composer, .lys-inputrow, .lys-shelf')]
          .filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => `${x.className}: ${x.scrollWidth} in ${x.clientWidth}`)), `${tab}: a part wider than its place`).toEqual([]);
        // Words that stand on one line are whole: her name, what she is doing, the tabs, the buttons.
        expect(await pane.evaluate((e) => [...e.querySelectorAll('[data-testid="lys-name"], [data-testid="lys-status"], .lys-tabs button, .lys-controls button, .lys-steps-sum')]
          .filter((x) => x.scrollWidth > x.clientWidth + 1 || x.scrollHeight > x.clientHeight + 1).map((x) => x.textContent)), `${tab}: words that are cut`).toEqual([]);
        // The controls of the conversation are inside it, and none lies over another.
        const own = tab === 'chat' ? ['lys-name', 'lys-status', 'lys-tab-chat', 'lys-tab-studio', 'lys-tab-stickers', 'lys-tab-her', 'lys-mic-off', 'lys-input'] : ['lys-name', 'lys-status', 'lys-tab-chat', 'lys-tab-studio', 'lys-tab-stickers', 'lys-tab-her'];
        const boxes: Array<[string, Awaited<ReturnType<typeof box>>]> = [];
        for (const id of own) { await expect(page.getByTestId(id)).toBeVisible(); boxes.push([id, await box(page.getByTestId(id))]); }
        for (const [id, b] of boxes) expect([b.x >= p.x - 1, b.x + b.width <= p.x + p.width + 1, b.y >= p.y - 1, b.y + b.height <= p.y + p.height + 1], `${tab}: ${id} is inside the conversation`).toEqual([true, true, true, true]);
        expect(boxes.flatMap(([a, x], i) => boxes.slice(i + 1).filter(([, y]) => meet(x, y)).map(([b]) => `${a} over ${b}`)), `${tab}: what lies over another`).toEqual([]);
        // The canvas's own: on the screen, clear of the conversation and of each other.
        const hud: Array<[string, Awaited<ReturnType<typeof box>>]> = [];
        for (const [name, what] of [['the counts', page.getByTestId('status')], ['the camera', page.locator('.hud-controls')], ['the tray', page.getByTestId('needs-you')]] as const) {
          await expect(what, name).toBeVisible();
          hud.push([name, await box(what)]);
        }
        for (const [name, b] of hud) {
          expect([b.x >= 0, b.x + b.width <= viewport.width, b.y >= 0, b.y + b.height <= viewport.height], `${tab}: ${name} is on the screen`).toEqual([true, true, true, true]);
          expect(meet(b, p), `${tab}: ${name} lies under the conversation`).toBe(false);
        }
        expect(hud.flatMap(([a, x], i) => hud.slice(i + 1).filter(([, y]) => meet(x, y)).map(([b]) => `${a} over ${b}`)), `${tab}: what of the canvas lies over another`).toEqual([]);
        await picture(page, `wide-letters-${named(viewport)}-${tab}.png`);
      }
      await page.context().close();
    });
  }
});

test.describe('with a hub that has a voice', () => {
  let fleet: Fleet, gem: FakeGemini;
  test.beforeAll(async () => {
    gem = await FakeGemini.start();
    fleet = await Fleet.start({ nodes: ['alpha'], hubEnv: { GEMINI_API_KEY: FAKE_GEMINI_KEY, FLEET_GEMINI_BASE_URL: `${gem.url}/v1beta` } });
    await fleet.loggedInAccount('alpha', 'main');
    await fleet.readyWorker('alpha', 'one');
    await fleet.readyLysica();
  });
  test.afterAll(async () => { await fleet?.stop(); await gem?.close(); });

  test('the talk button stands where her line begins, beside the canvas and under it, and there is no moon in the conversation', async ({ browser }) => {
    for (const viewport of [DESK, PHONE]) {
      const page = await open(browser, fleet, viewport), pane = page.getByTestId('chat-pane');
      const mic = page.getByTestId('lys-mic');
      await expect(mic).toBeVisible();
      await expect(mic).toBeEnabled();
      await expect(mic).toHaveAttribute('aria-label', 'Talk to Lysica');
      await expect(page.getByTestId('lys-mic-off')).toHaveCount(0);
      const b = await box(mic), line = await box(page.getByTestId('lys-input')), row = await box(pane.locator('.lys-inputrow'));
      expect(b.x + b.width, `${named(viewport)}: before her line`).toBeLessThanOrEqual(line.x);
      expect(b.x - row.x, 'the first thing in its row').toBeLessThan(16);
      expect(b.y < line.y + line.height && line.y < b.y + b.height, 'on the line\'s own row').toBe(true);
      expect(await mic.locator('svg').count(), 'drawn as a microphone').toBe(1);
      await expect(pane.locator('.lys-mic-moon, .lys-moon')).toHaveCount(0);
      // Nothing to send yet: no button for it beside the line.
      await expect(page.getByTestId('lys-send')).toBeHidden();
      await page.getByTestId('lys-input').fill('hello');
      await expect(page.getByTestId('lys-send')).toBeVisible();
      await expect(page.getByTestId('lys-send')).toHaveText('');
      await page.getByTestId('lys-input').fill('');
      await page.context().close();
    }
  });

  test('she offers what to answer with: a tap sends exactly those words as the owner\'s; under an older answer, in what the owner wrote and in what she quotes they are words that send nothing', async ({ page }) => {
    await login(page, fleet);
    const her = await fleet.session('Lysica'), line = page.getByTestId('lys-input'), thread = page.getByTestId('lys-thread'), hers = thread.getByTestId('lys-her');
    const prompts = async () => (await fleet.ok<{ events: Array<{ kind: string; data: { prompt?: string; sentBy?: string } }> }>('GET', `/api/sessions/${her.id}/events?limit=500`)).events.filter((e) => e.kind === 'hook.UserPromptSubmit').map((e) => [e.data.prompt, e.data.sentBy]);
    // fake-claude says back what it is told: an element, on lines of its own, as her newest words.
    await line.fill('Shall I?\n```ui-choices\nShip it\nShow me the diff\n```');
    await page.getByTestId('lys-send').click();
    const choice = hers.last().getByTestId('el-choice');
    await expect(choice).toHaveText(['Ship it', 'Show me the diff']);
    await expect(thread.getByTestId('lys-you').last().getByTestId('el-choice'), 'what the owner wrote offers nothing').toHaveCount(0);
    // A tap counts once the button stood a moment (UX.md rule 2). Once one did, she offers nothing while it is on its way.
    await expect(async () => { if (await choice.count()) await choice.first().click({ timeout: 20_000 }); await expect(thread.getByTestId('lys-you').last().locator('.lys-bubble')).toHaveText('Ship it', { timeout: 1000 }); }).toPass(); // 20 s: it presses what stood still for two frames, seconds on a busy computer
    await expect(hers.last()).toContainText('Echo: Ship it');
    expect((await prompts()).at(-1), 'the words it showed, as the owner\'s').toEqual(['Ship it', 'human']);
    // Her older answer keeps its words; nothing in it is pressed any more.
    await expect(thread.getByTestId('el-choice')).toHaveCount(0);
    await expect(hers.filter({ hasText: 'Shall I?' }).getByTestId('el-choices-plain')).toContainText('Show me the diff');
    // What she quotes from elsewhere is no element, however it is fenced.
    const sent = (await prompts()).length;
    await line.fill('The mail says:\n> ```ui-choices\n> Yes, send it\n> ```');
    await page.getByTestId('lys-send').click();
    await expect(hers.last()).toContainText('Yes, send it');
    await expect(thread.getByTestId('el-choice')).toHaveCount(0);
    expect(await prompts()).toHaveLength(sent + 1);
  });

  test('on a phone, upright and on its side: her conversation shows what she said and its line, at the canvas and at her own address, and never lies over a decision', async ({ browser }) => {
    const worker = await fleet.readyWorker('alpha', 'asker');
    await fleet.ok('POST', `/api/sessions/${worker.id}/prompt`, { text: 'create file asked.txt' });
    await fleet.waitFor((st) => st.sessions.some((s) => s.pendingPermission), 60_000, 'a permission to answer');
    for (const [name, width, height] of [['upright', 360, 640], ['side', 844, 390]] as const) {
      const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
      const page = await ctx.newPage();
      await login(page, fleet);
      const text = `one line\n${'and some more of it '.repeat(8)}`;
      await page.getByTestId('lys-input').fill(text);
      await page.getByTestId('lys-send').tap();
      // Her line is alone under the canvas, and what she answers stands over it: the map keeps the screen.
      const said = page.getByTestId('lys-said');
      await expect(said).toContainText('and some more');
      await expect(said).toBeInViewport();
      await expect(page.getByTestId('chat-pane')).toHaveAttribute('data-short', 'true');
      await expect(page.getByTestId('lys-input'), 'her line is under her answer, whole').toBeInViewport({ ratio: 1 });
      expect((await said.boundingBox())!.y, 'her answer is clear of the page\'s bar').toBeGreaterThanOrEqual(64);
      if (name === 'upright') {
        const [answer, pane] = [(await page.getByTestId('quick-approve').boundingBox())!, (await page.getByTestId('chat-pane').boundingBox())!];
        expect(answer.y + answer.height, 'her conversation lies over the answer').toBeLessThanOrEqual(pane.y);
      }
      await picture(page, `phone-her-words-${name}.png`);
      // It is closed by its button; a tap on its words leads to her address, where the conversation is the page.
      if (name === 'upright') {
        await page.getByTestId('lys-said-close').tap();
        await expect(said).toHaveCount(0);
        await expect(page.getByTestId('chat-pane')).toHaveAttribute('data-short', 'true');
      } else {
        await said.getByTitle('Open the conversation').tap();
        await expect(page).toHaveURL(/#\/lysica$/);
      }
      await page.goto(`${fleet.url}/#/lysica`);
      await expect(said, 'in the conversation her answer stands in its place among the rest').toHaveCount(0);
      await expect(page.getByTestId('lys-her').last()).toContainText('and some more');
      await expect(page.getByTestId('lys-her').last()).toBeInViewport();
      // Send is drawn once there is something to send.
      await expect(page.getByTestId('lys-send')).toBeHidden();
      await page.getByTestId('lys-input').fill('and');
      for (const id of ['lys-input', 'lys-send', 'lys-mic', 'lys-tab-studio', 'lys-voice']) await expect(page.getByTestId(id), `${id} ${name}`).toBeInViewport({ ratio: 1 });
      expect((await page.getByTestId('lys-input').boundingBox())!.width, 'room for a sentence').toBeGreaterThan(200);
      await page.getByTestId('lys-input').fill('');
      await picture(page, `phone-her-panel-${name}.png`);
      if (name === 'upright') {
        // An answer that came while no page showed her conversation stands over her line as the next page opens, once.
        await page.goto('about:blank');
        const lysica = await fleet.session('Lysica');
        await fleet.ok('POST', `/api/sessions/${lysica.id}/prompt`, { text: 'and while no page was open?' });
        await expect.poll(async () => (await fleet.session('Lysica')).lastMessage).toContain('no page was open');
        await page.goto(fleet.url);
        await expect(said).toContainText('no page was open');
        await page.reload();
        await expect(page.getByTestId('lys-input')).toBeVisible();
        await expect(said).toHaveCount(0);
      }
      await ctx.close();
    }
    await fleet.ok('POST', `/api/sessions/${worker.id}/answer`, { choice: 1 });
  });
});

// What Lysica asks in her conversation as it changes, on a phone at her address, where the conversation is the page and scrolls as one (H-21, UX.md rule 10): one
// question takes the place of another while the owner writes to her, answers or reads, and one stands there while she waits for a permission in her terminal. How
// each looks at rest, and that it goes from the tray too: cards.spec.ts.
import { test, expect, type Browser, type Locator } from '@playwright/test';
import type { DecisionCard } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { commandWrong, herQuestion, login, widerLetters } from '../src/ui.ts';

let fleet: Fleet, her: string;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  await fleet.loggedInAccount('alpha', 'main');
  her = (await fleet.readyLysica()).id;
});
test.afterAll(async () => { await fleet?.stop(); });
test.afterEach(async () => {
  for (const c of (await fleet.ok<{ cards: DecisionCard[] }>('GET', '/api/cards')).cards) if (c.state === 'open') await answered(c);
  await fleet.waitFor((s) => s.sessions.some((x) => x.id === her && x.state === 'idle'), 60_000, 'Lysica idle');
});

const ask = (of: object, days: number) => fleet.ok<DecisionCard>('POST', '/api/cards', { recommend: 'now', ...of, until: new Date(Date.now() + days * 86_400_000).toISOString(), sessionId: her });
const short = (what: string, days: number) => ask({ what, why: 'It is ready.', options: [{ id: 'now', label: 'Release it', cost: 'a minute' }, { id: 'later', label: 'Wait', cost: 'nothing' }], undo: 'Roll back.' }, days);
const table = (days: number, what = 'Book the table at the corner place for Saturday at eight, for four?') => ask({
  what, why: 'It is the last free one that evening, and they hold it until noon tomorrow. The other two places you like are full.',
  options: [{ id: 'now', label: 'Book it', cost: 'nothing now; 20 euros if nobody comes' }, { id: 'later', label: 'Look for another evening', cost: 'a day of waiting for answers' }], undo: 'They take a cancellation by phone until six on Saturday.',
}, days);
/** As on another device. */
const answered = (c: DecisionCard) => fleet.ok('POST', `/api/cards/${c.id}/answer`, { option: 'later' });
/** How far down the screen the line to her is. */
const at = async (line: Locator) => Math.round((await line.boundingBox())!.y);
async function herPage(browser: Browser, width: number, height: number) {
  const page = await (await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block', viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })).newPage();
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/lysica`);
  return { page, here: page.getByTestId('asked-here').getByTestId('decision-card'), line: page.getByTestId('lys-input'), send: page.getByTestId('lys-send') };
}

for (const [width, height, wide] of [[360, 640, true], [390, 664, false], [390, 844, false]] as const) {
  test(`H-21 AC-5: at ${width}x${height} a line that is written in stays in sight with Send as the next question of hers takes the place of the one in front; one that waits behind it moves nothing; who answers sees the next from its beginning; who reads further down stays there, whether the next is longer or shorter`, async ({ browser }) => {
    const { page, here, line, send } = await herPage(browser, width, height);
    if (wide) await widerLetters(page);
    await line.tap();
    await line.fill('and the garden?');
    // The second is longer than the first, the third shorter than the second.
    const first = await short('Release tonight?', 1);
    await expect(here).toContainText('Release tonight?');
    // They swipe up to it with the keyboard still in the line: one that queues behind it leaves them there.
    const top = () => line.evaluate((e) => e.closest('.lys')!.scrollTop);
    await line.evaluate((e) => { e.closest('.lys')!.scrollTop = 0; });
    await table(2);
    const last = await short('And the shop, tomorrow?', 4);
    await expect(page.getByTestId('needs-you')).toHaveCount(0); // at her address a phone has no tray
    await page.waitForTimeout(300); // what would move it has
    expect(await top()).toBe(0);
    await answered(first);
    await expect(here).toContainText('Book the table');
    await expect(send, 'with the line, though what stands over it grew').toBeInViewport({ ratio: 1 });
    await expect(line).toBeInViewport({ ratio: 1 });
    await expect(line).toBeFocused();
    await page.screenshot({ path: test.info().outputPath('writes-as-the-next-comes.png'), animations: 'disabled' });
    // They leave the line and answer the card. Where the conversation scrolls as one (a phone up to 800 px high) all that is under the question is as high as the pane
    // (ADR-039): with the line in sight the question is a swipe over it, and her state, in sight at the head of the conversation, names it.
    const later = here.getByTestId('card-option-later');
    if (height <= 800) {
      await expect(page.getByTestId('lys-status'), 'her state names the question').toHaveText(/^Asks you: Book the table/);
      await expect(page.getByTestId('lys-status')).toBeInViewport({ ratio: 1 });
      // They swipe back up to its answers, not to its beginning.
      await line.evaluate((e) => { e.closest('.lys')!.scrollTop = 60; });
      expect([await top(), (await herQuestion(page)).beginning], 'the question\'s beginning is out of sight').toEqual([60, false]);
    }
    await expect(later).toBeInViewport({ ratio: 1 });
    await expect(later).not.toHaveAttribute('aria-disabled', 'true');
    await later.tap();
    await expect(here).toContainText('And the shop, tomorrow?');
    await expect.poll(() => herQuestion(page)).toMatchObject({ beginning: true, rest: true, scrolled: 0 });
    await page.screenshot({ path: test.info().outputPath('the-next-from-its-beginning.png'), animations: 'disabled' });
    await expect(line, 'what they wrote is there').toHaveValue('and the garden?');
    // One that ends sooner waits behind it, and her line names the one that stands there.
    const book = await table(1);
    await expect(page.getByTestId('lys-status')).toHaveText(/^Asks you: And the shop, tomorrow/);
    const bread = await short('And the bread?', 5);
    await short('And the milk?', 6);
    const past = () => line.evaluate((e) => { const page = e.closest('.lys')!; page.scrollTop = 1e6; return page.scrollTop > page.querySelector('.asked-here')!.getBoundingClientRect().height + 8; });
    if (await past()) {
      const next = async (of: DecisionCard, now: string) => { const was = await at(line); await answered(of); await expect(here).toContainText(now); await page.waitForTimeout(300); return await at(line) - was; };
      expect(Math.abs(await next(last, 'Book the table'))).toBeLessThan(3);
      // At the end of a page that a shorter one makes shorter: it moves by the lines her own state has fewer, and no further as the next comes.
      await past();
      const less = await next(book, 'And the bread?');
      await page.screenshot({ path: test.info().outputPath('reads-on-as-a-shorter-one-comes.png'), animations: 'disabled' });
      expect(Math.abs(less)).toBeLessThan(60);
      expect(Math.abs(await next(bread, 'And the milk?'))).toBeLessThan(3);
    } else expect(height, 'a small phone scrolls past it').toBeGreaterThan(800);
    await line.fill('');
    await page.context().close();
  });
}

// Where the browser puts nothing back in its place by itself, as Safari. In the middle an edge of the last answer is still in sight. On the higher screen her conversation
// holds the question and the line to her at once and nothing scrolls as one (pane.css): there is nothing to read on to, the answers stay in sight and the line where it is.
for (const [height, where, lengths] of [[732, 'end', 'long short short'], [732, 'middle', 'short long short'], [812, 'end', 'long short long']] as const) {
  test(`H-21 AC-5: at 412x${height}, where the browser puts nothing back in its place by itself, ${height > 800 ? 'her conversation holds the question and the line to her at once, and both stay' : `who reads at the ${where} of her page stays there`} as her state takes fewer lines and then the next question comes (${lengths})`, async ({ browser }) => {
    const { page, here, line } = await herPage(browser, 412, height);
    await page.addStyleTag({ content: '* { overflow-anchor: none !important; }' });
    const all: DecisionCard[] = [];
    for (const [i, long] of lengths.split(' ').entries()) { const day = ['Friday', 'Saturday', 'Sunday'][i]; all.push(await (long === 'long' ? table(i + 1, `Book the table at the corner place for ${day} at eight, for four?`) : short(`Release on ${day}?`, i + 1))); }
    await expect(here).toContainText(all[0].what);
    await expect(page.getByTestId('lys-status')).toContainText(all[0].what.slice(0, 16));
    /** How far the last answer begins under the top of her page: above it, none is whole in sight. */
    const answer = () => here.evaluate((e) => { const page = e.closest('.lys')!; return [...e.querySelectorAll('.btn')].at(-1)!.getBoundingClientRect().top - page.getBoundingClientRect().top; });
    await line.evaluate((e, where) => { const page = e.closest('.lys')!; page.scrollTop = where === 'middle' ? page.scrollTop + [...page.querySelectorAll('.asked-here .btn')].at(-1)!.getBoundingClientRect().top - page.getBoundingClientRect().top + 8 : 1e6; }, where);
    const tall = height > 800;
    if (tall) expect(await line.evaluate((e) => e.closest('.lys')!.scrollTop), 'nothing is under the question but what is in sight with it').toBe(0);
    else expect(await answer()).toBeLessThan(0);
    for (const [i, now] of [all[1], all[2]].entries()) {
      await page.waitForTimeout(300); // what would move it has
      const was = await at(line);
      await answered(all[i]);
      await expect(here).toContainText(now.what);
      await page.waitForTimeout(300);
      expect(Math.abs(await at(line) - was), now.what).toBeLessThan(tall ? 3 : 60);
      if (tall) { expect(await answer(), 'its answers are in sight').toBeGreaterThanOrEqual(0); await expect(line).toBeInViewport({ ratio: 1 }); }
    }
    await page.screenshot({ path: test.info().outputPath(`reads-on-412x${height}-${where}.png`), animations: 'disabled' });
    await page.context().close();
  });
}

// Her side is behind her own tab (ADR-039): what the owner chose there gives way to nothing, in a low window neither.
for (const [width, height] of [[390, 664], [360, 640], [412, 400], [360, 340], [400, 470]] as const) {
  test(`H-21, ADR-038: at ${width}x${height} how workers should be managed, as the owner writes it behind her own tab, stays in sight with the keyboard in it as her question takes the place over it and another follows`, async ({ browser }) => {
    const { page, here } = await herPage(browser, width, height), field = page.getByTestId('preference-text'), add = page.getByTestId('preference-keep');
    await page.getByTestId('lys-tab-her').tap();
    await page.getByTestId('lys-workers').locator('summary').tap();
    await field.tap();
    await field.fill('Ask me before you end one of mine.');
    const written = async (when: string) => { for (const what of [field, add]) await expect(what, when).toBeInViewport({ ratio: 1 }); await expect(field, when).toBeFocused(); };
    await written('before');
    const first = await short('Release tonight?', 1);
    await expect(here).toContainText('Release tonight?');
    await written('her question came');
    await page.screenshot({ path: test.info().outputPath('writes-on-her-side.png'), animations: 'disabled' });
    const second = await table(2);
    await answered(first);
    await expect(here).toContainText('Book the table');
    await written('the next took its place');
    // The keyboard leaves it by a tap on the button beside it, which is still under the finger.
    await add.tap();
    await expect(page.getByTestId('lys-preference')).toContainText('Ask me before you end one of mine.');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await expect(page.getByTestId('lys-her')).toBeVisible();
    await answered(second);
    await expect(here).toHaveCount(0);
    await expect(page.getByTestId('lys-her')).toBeVisible();
    // An answered card stays 0.9 s and then leaves: what stood under it moves up then, and takes no tap that was on its way (UX.md rule 2).
    await expect(page.locator('.asked-here .decision'), 'the answered card has left').toHaveCount(0);
    const take = page.getByTestId('preference-take-back');
    await expect(take).not.toHaveAttribute('aria-disabled', 'true');
    await take.tap();
    await expect(page.getByTestId('lys-preference')).toHaveCount(0);
    await page.context().close();
  });
}

test('H-21 AC-5: neither an answer that was refused nor one they scrolled on from while it was on its way brings anybody back from the conversation', async ({ browser }) => {
  const { page, here, line } = await herPage(browser, 390, 664), later = here.getByTestId('card-option-later');
  const first = await short('Release tonight?', 1);
  await short('And the shop, tomorrow?', 2);
  await short('And the bread?', 3);
  await expect(here).toContainText('Release tonight?');
  const answers = async () => { await expect(later).not.toHaveAttribute('aria-disabled', 'true'); await later.tap(); };
  /** As a finger does: in many small steps. */
  const goesOn = () => line.evaluate(async (e) => { const page = e.closest('.lys')!; for (let i = 0; i < 20; i++) { page.scrollTop += 40; await new Promise(requestAnimationFrame); } });
  /** The next question comes, and the line to her stays where it is. */
  const stays = async (now: string, over: () => unknown) => { await page.waitForTimeout(300); const was = await at(line); await over(); await expect(here).toContainText(now); await page.waitForTimeout(300); expect(Math.abs(await at(line) - was), now).toBeLessThan(60); };
  await page.route('**/api/cards/*/answer', (r) => r.fulfill({ status: 503, json: { error: 'Not now' } }), { times: 1 });
  await answers();
  await expect(page.getByText('Your answer did not go through')).toBeVisible();
  await goesOn();
  await stays('And the shop, tomorrow?', () => answered(first));
  await line.evaluate((e) => { e.closest('.lys')!.scrollTop = 0; });
  let through = () => {};
  const held = new Promise<void>((r) => { through = r; });
  await page.route('**/api/cards/*/answer', async (r) => { await held; await r.continue(); });
  await answers();
  await expect(later).toBeDisabled();
  await goesOn();
  await stays('And the bread?', through);
  await page.screenshot({ path: test.info().outputPath('answered-and-gone-on.png'), animations: 'disabled' });
  await page.context().close();
});

test('H-21: on an upright phone what she wants to be allowed in her terminal shows all its answers under her question, and the keyboard goes from that on as the eye does, to the head of the conversation', async ({ browser }) => {
  await table(3);
  await fleet.ok('POST', `/api/sessions/${her}/prompt`, { text: 'create file garden.txt' });
  await fleet.waitFor((s) => s.sessions.some((x) => x.id === her && x.pendingPermission), 60_000, 'she asks');
  const { page, here } = await herPage(browser, 390, 844), wants = page.locator('.lys-ask .btn');
  await expect(here).toContainText('Book the table');
  await expect(wants).toHaveCount(3);
  for (const answer of await wants.all()) await expect(answer).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: test.info().outputPath('two-questions-390x844.png'), animations: 'disabled' });
  await here.getByTestId('card-option-later').focus();
  await page.keyboard.press('Tab');
  // The first that takes the keyboard under the question: her voice's switch where she has a voice, else the conversation's tab.
  await expect(page.locator('.lys-top button:enabled, .lys-tabs button').first()).toBeFocused();
  expect(await page.evaluate(() => document.activeElement!.getBoundingClientRect().top >= document.querySelector('.asked-here')!.getBoundingClientRect().bottom), 'it is under the question').toBe(true);
  await page.context().close();
  await fleet.ok('POST', `/api/sessions/${her}/answer`, { choice: 3 });
});

// What she wants to be allowed in her terminal (a permission), which her conversation answers as well: on a phone, in a low window and beside the canvas on a laptop.
test('she asks in her conversation on a short phone: the question and its answers are whole in sight, a long one opens at its beginning and scrolls over answers that stay, and the line to her comes back', async ({ browser }) => {
  const asks = async (text: string) => {
    await fleet.ok('POST', `/api/sessions/${her}/prompt`, { text });
    await fleet.waitFor((st) => st.sessions.some((s) => s.id === her && s.pendingPermission), 60_000, `she asks about ${text.slice(0, 30)}`);
  };
  const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 375, height: 553 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await login(page, fleet);
  await page.goto(`${new URL(page.url()).origin}/#/lysica`);
  await expect(page.getByTestId('lys-input')).toBeVisible();
  const yes = page.getByTestId('lys-allow'), box = page.getByTestId('lys-permission');
  /** How much of an element its scrolling box shows, from 0 to 1. */
  const inSight = (testId: string) => page.getByTestId(testId).evaluate((e) => {
    const r = e.getBoundingClientRect(), b = e.closest('.lys-ask')!.getBoundingClientRect();
    return Math.max(0, Math.min(r.bottom, b.bottom, innerHeight) - Math.max(r.top, b.top, 0)) / r.height;
  });
  await asks('create file hers-1.txt');
  await expect(box).toBeVisible();
  await expect.poll(() => inSight('lys-allow')).toBeGreaterThan(0.95);
  expect(await inSight('lys-asked')).toBeGreaterThan(0.95);
  // Every answer, none cut in its button: whatever the letters, a row that is too long goes on in a second one.
  expect(await box.evaluate((e) => [...e.querySelectorAll('.btn')].map((b) => [b.scrollWidth > b.clientWidth, b.getBoundingClientRect().bottom <= Math.min(e.getBoundingClientRect().bottom, innerHeight)]))).toEqual(Array(3).fill([false, true]));
  await page.screenshot({ path: test.info().outputPath('phone-she-asks.png'), animations: 'disabled' });
  await expect(yes).not.toHaveAttribute('aria-disabled', 'true');
  await yes.tap();
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === her && s.state === 'idle'), 60_000, 'allowed, and done');
  await expect(page.getByTestId('lys-input')).toBeVisible();
  await asks(`create file ${'deeper/'.repeat(200)}hers-2.txt`);
  await expect(box).toBeVisible();
  const words = box.getByTestId('asked-lines');
  // Nothing is scrolled here: what answers her is in sight as it comes, whatever she asks.
  for (const [width, height] of [[360, 640], [375, 553]]) {
    await page.setViewportSize({ width, height });
    expect(await words.evaluate((e) => [e.scrollTop, e.scrollHeight > e.clientHeight + 40]), 'too long for the screen, from its beginning').toEqual([0, true]);
    expect(await box.evaluate((e) => e.scrollHeight - e.clientHeight), 'only its words scroll').toBeLessThan(2);
    for (const answer of ['lys-allow', 'lys-deny', 'lys-allow-always']) expect(await inSight(answer), `${answer} at ${width}x${height}`).toBeGreaterThan(0.95);
    expect(await commandWrong(page, '[data-testid="lys-permission"]', ['lys-allow', 'lys-deny']), `${width}x${height}`).toEqual([]);
  }
  await page.screenshot({ path: test.info().outputPath('phone-she-asks-long.png'), animations: 'disabled' });
  // Two apps on one phone's screen: no higher than a phone on its side, and no wider than one held upright. A little wider than high, or a little higher than wide.
  for (const [width, height] of [[360, 340], [412, 400], [360, 361], [412, 430]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => commandWrong(page, '[data-testid="lys-permission"]', ['lys-allow', 'lys-deny']), { message: `${width}x${height}` }).toEqual([]);
    expect(await words.evaluate((e) => e.clientWidth), 'a command has a phone\'s width for its lines').toBeGreaterThan(240);
    await page.screenshot({ path: test.info().outputPath(`phone-she-asks-low-${width}x${height}.png`), animations: 'disabled' });
  }
  // Beside the canvas on a laptop, where her conversation is narrower than a page: there too only its words scroll, over answers that are all in sight.
  await page.setViewportSize({ width: 1366, height: 600 });
  await expect.poll(() => commandWrong(page, '[data-testid="lys-permission"]', ['lys-allow', 'lys-deny']), { message: 'on a laptop, beside the canvas' }).toEqual([]);
  for (const answer of ['lys-allow', 'lys-deny', 'lys-allow-always']) expect(await inSight(answer), `${answer} on a laptop`).toBeGreaterThan(0.95);
  expect(await box.evaluate((e) => e.scrollHeight - e.clientHeight), 'only its words scroll there').toBeLessThan(2);
  await page.setViewportSize({ width: 375, height: 553 });
  await expect(page.locator('.app[data-split="foot"]'), 'the conversation is under the canvas again, where its lines are a phone\'s').toHaveCount(1);
  await words.evaluate((e) => { e.scrollTop = e.scrollHeight; });
  await expect(box.getByTestId('asked-more'), 'read to its end').toHaveText(/^\d+ lines? above$/);
  // The keyboard comes to them as the eye does: yes, no, and last the one that gives away more.
  await yes.focus();
  for (const next of ['lys-deny', 'lys-allow-always']) { await page.keyboard.press('Tab'); await expect(page.getByTestId(next)).toBeFocused(); }
  // And her own buttons, behind the tab with her name, take no second row for one button.
  await page.getByTestId('lys-tab-her').tap();
  for (const width of [334, 345, 355]) {
    await page.setViewportSize({ width, height: 640 });
    await expect(page.locator('.lys-controls .pill')).toHaveCount(3);
    expect(await page.locator('.lys-controls .pill').evaluateAll((b) => new Set(b.map((x) => Math.round(x.getBoundingClientRect().top))).size), `her three buttons in one row at ${width}`).toBe(1);
  }
  await page.getByTestId('lys-tab-chat').tap();
  await page.setViewportSize({ width: 375, height: 553 });
  // A tap on the words shows all of it, and yes is under its end, where a scroll of the owner's reaches it (a script scrolls what no finger can).
  await box.getByTestId('asked-more').tap();
  await expect(box.getByTestId('asked-more')).toHaveCount(0);
  expect(await words.evaluate((e) => e.scrollHeight - e.clientHeight), 'nothing of it is hidden').toBeLessThanOrEqual(1);
  expect(await inSight('lys-allow'), 'too long for the screen').toBeLessThan(0.5);
  await words.hover({ position: { x: 20, y: 20 } });
  await page.mouse.wheel(0, 2000);
  await expect.poll(() => inSight('lys-allow'), { message: 'scrolled to' }).toBeGreaterThan(0.95);
  await expect.poll(() => commandWrong(page, '[data-testid="lys-permission"]', ['lys-allow']), { message: 'opened, and scrolled to its answers' }).toEqual([]);
  await page.screenshot({ path: test.info().outputPath('phone-she-asks-opened.png'), animations: 'disabled' });
  // On a laptop the conversation is a pane beside the canvas, narrower than the page it once was. Opened, the question takes the conversation's place there
  // and, longer than the pane, scrolls as a whole with its answers under its end, as on the phone: at the pane's first width and as wide as it goes (how
  // many lines it is then is the font's). A double click sets the pane back.
  await page.setViewportSize({ width: 1366, height: 600 });
  await expect.poll(() => box.evaluate((e) => e.clientHeight > .6 * e.closest('.lys-panel')!.clientHeight), { message: 'on a laptop it takes the conversation\'s place' }).toBe(true);
  await box.evaluate((e) => { e.scrollTop = e.scrollHeight; });
  await expect.poll(() => inSight('lys-allow'), { message: 'its answers are under its end' }).toBeGreaterThan(0.95);
  await page.getByTestId('chat-grip').focus();
  await page.keyboard.press('End');
  await expect.poll(() => box.evaluate((e) => e.clientHeight > .6 * e.closest('.lys-panel')!.clientHeight), { message: 'as wide as it goes, it takes the conversation\'s place' }).toBe(true);
  await box.evaluate((e) => { e.scrollTop = e.scrollHeight; });
  await expect.poll(() => inSight('lys-allow'), { message: 'its answers are under its end there too' }).toBeGreaterThan(0.95);
  expect(await words.evaluate((e) => e.scrollHeight - e.clientHeight), 'nothing of it is hidden on a laptop').toBeLessThanOrEqual(1);
  await page.getByTestId('chat-grip').dblclick();
  await page.setViewportSize({ width: 375, height: 553 });
  await expect(yes).not.toHaveAttribute('aria-disabled', 'true');
  await yes.tap();
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === her && s.state === 'idle'), 60_000, 'and so is the long one');
  await ctx.close();
});

test('ADR-039: beside the canvas her question comes into her conversation alone: no tray is drawn for it, for no moment, and one that waits behind it is in the tray until its turn', async ({ browser }) => {
  const page = await (await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block', viewport: { width: 1440, height: 900 } })).newPage();
  await login(page, fleet);
  const here = page.getByTestId('chat-pane').getByTestId('asked-here').getByTestId('decision-card'), tray = page.getByTestId('needs-you');
  await expect(page.getByTestId('lys-thread')).toHaveAttribute('data-history', 'loaded');
  await expect(tray).toHaveCount(0);
  // Whether a tray is drawn from here on, at any moment, and every place the map is put in: room kept for a tray that never comes moves it away and back.
  await page.evaluate(() => {
    const seen = window as unknown as { trays: number; map: (string | null)[] }, map = document.querySelector('.react-flow__viewport')!;
    Object.assign(seen, { trays: 0, map: [map.getAttribute('style')] });
    new MutationObserver(() => { if (document.querySelector('[data-testid="needs-you"]')) seen.trays++; }).observe(document.body, { childList: true, subtree: true });
    new MutationObserver(() => { const now = map.getAttribute('style'); if (now !== seen.map.at(-1)) seen.map.push(now); }).observe(map, { attributes: true, attributeFilter: ['style'] });
  });
  const first = await short('Release tonight?', 1);
  await expect(here).toContainText('Release tonight?');
  await page.waitForTimeout(1500); // longer than what is over keeps its place (kit/moved.ts)
  expect(await page.evaluate(() => { const seen = window as unknown as { trays: number; map: string[] }; return [seen.trays, seen.map.length]; }), 'how often the page was changed with a tray in it, and in how many places the map stood').toEqual([0, 1]);
  await table(2);
  await expect(tray.getByTestId('decision-card')).toContainText('Book the table');
  await expect(here).toContainText('Release tonight?');
  await answered(first);
  await expect(here, 'the next takes its place').toContainText('Book the table');
  await expect(tray, 'and is the tray\'s no more').toHaveCount(0);
  await page.context().close();
});

test('her conversation cannot be drawn: what she asks, which stands there otherwise, is in the tray and answered there', async ({ browser }) => {
  // With no service worker: that one asks for her look's art itself, past what this test answers in its place (seen: the conversation was drawn).
  const page = await (await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 720 } })).newPage();
  // Her look's art is not what it should be: the conversation says that it could not be drawn, beside a canvas that goes on.
  await page.route('**/manifest.json', async (r) => r.fulfill({ json: { ...((await (await r.fetch()).json()) as object), stickers: 5 } }));
  await login(page, fleet);
  await expect(page.getByTestId('chat-pane').getByTestId('undrawn')).toContainText('The conversation could not be drawn');
  await expect(page.getByTestId('fleet-map')).toBeVisible();
  const card = await short('Release tonight?', 1), tray = page.getByTestId('needs-you');
  await expect(tray.getByTestId('decision-card')).toContainText('Release tonight?');
  // What just came takes no tap for a moment: it is tried until the hub has the answer.
  await expect(async () => {
    await tray.getByTestId('card-option-now').click({ timeout: 2_000 }).catch(() => undefined);
    expect((await fleet.ok<DecisionCard>('GET', `/api/cards/${card.id}`)).answer?.option).toBe('now');
  }).toPass({ timeout: 60_000, intervals: [1_200] });
  await expect(tray).toHaveCount(0);
  await page.context().close();
});

for (const [width, height] of [[1280, 720], [1024, 600]] as const) {
  test(`ADR-039: with a mouse, a long question of hers that leaves her line no room stands from its beginning at her address too, though the line has the keys; the first letter brings the line, and what is written keeps it in sight as the next one comes (${width}x${height})`, async ({ browser }) => {
    const page = await (await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block', viewport: { width, height } })).newPage();
    await login(page, fleet);
    const here = page.getByTestId('chat-pane').getByTestId('asked-here').getByTestId('decision-card'), line = page.getByTestId('lys-input'), send = page.getByTestId('lys-send');
    const words = (n: number, of: string) => `${of} `.repeat(n).slice(0, n - 1).trim() + '.', LONG = 'Shall the checks go to main tonight, with all that waits behind them';
    const long = (days: number, what = LONG) => ask({ what: words(200, what), why: words(400, 'because it matters now'), undo: words(200, 'undone by hand slowly'), recommend: 'now',
      options: ['now', 'later', 'never', 'other'].map((id) => ({ id, label: words(36, `${id}, as you like it`), cost: words(110, 'costs a lot of time') })) }, days);
    /** How far the conversation is scrolled, and by how much what is in it is higher than its place. */
    const down = () => here.evaluate((e) => { const all = e.closest('.lys')!; return { at: Math.round(all.scrollTop), scrolls: all.scrollHeight - all.clientHeight > 20 }; });
    const first = await long(1);
    await expect(here).toContainText('Shall the checks');
    expect(await down(), 'at the map').toEqual({ at: 0, scrolls: true });
    await page.keyboard.press('y');
    await expect(page).toHaveURL(/#\/lysica$/);
    await expect(line).toBeFocused();
    await page.waitForTimeout(300); // what would move it has
    expect(await down(), 'at her address').toEqual({ at: 0, scrolls: true });
    await expect(here.locator('.decision-what')).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: test.info().outputPath(`hers-long-${width}x${height}.png`), animations: 'disabled' });
    await page.keyboard.type('a');
    await expect(line).toHaveValue('a');
    for (const [what, e] of [['her line', line], ['Send', send]] as const) await expect(e, `the first letter brings ${what}`).toBeInViewport({ ratio: 1 });
    // The next one takes its place while words stand in the line: they are writing.
    await long(2, 'And shall the shop follow tomorrow, once the prices are in');
    await answered(first);
    await expect(here).toContainText('And shall the shop');
    await expect(line).toBeInViewport({ ratio: 1 });
    // One that comes to an empty line, which has the keys because the page put them there, is read from its beginning.
    await line.fill('');
    for (const c of (await fleet.ok<{ cards: DecisionCard[] }>('GET', '/api/cards')).cards) if (c.state === 'open') await answered(c);
    await expect(page.getByTestId('asked-here')).toHaveCount(0);
    await long(1);
    await expect(here).toContainText('Shall the checks');
    await page.waitForTimeout(300);
    await expect(line).toBeFocused();
    expect(await down(), 'one that comes there').toEqual({ at: 0, scrolls: true });
    await page.context().close();
  });
}

for (const [width, height, drives] of [[390, 664, false], [390, 844, true]] as const) {
  test(`what she said over her line leads to these words on a phone where a question of hers stands over the conversation: at ${width}x${height}${drives ? ', under «Stop driving»' : ''} they are in sight, the question is a swipe above and named in her state; who comes to her address otherwise is at the question`, async ({ browser }) => {
    const { page, here, line } = await herPage(browser, width, height), asked = `Is the shop green?\nAnd the garden, at ${width}x${height}?`;
    await fleet.ok('POST', '/api/lysica/drive', { drive: drives });
    await table(1);
    await expect.poll(() => herQuestion(page), { message: 'at her address, by itself' }).toMatchObject({ beginning: true, scrolled: 0 });
    await page.goto(`${fleet.url}/#/`);
    await line.fill(asked);
    await page.getByTestId('lys-send').tap();
    await expect(page.getByTestId('lys-said')).toContainText(asked.split('\n')[1]!, { timeout: 60_000 });
    await page.waitForTimeout(500); // they moved her line, and take no tap for so long (kit/moved.ts)
    await page.getByTestId('lys-said').locator('.lys-said-text').tap();
    await expect(page).toHaveURL(/#\/lysica$/);
    await expect(here).toContainText('Book the table');
    await expect(page.getByTestId('lys-her').last(), 'what she said').toBeInViewport({ ratio: 1 });
    await expect(line).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('lys-status'), 'her state names the question').toHaveText(/^Asks you: Book the table/);
    await expect(page.getByTestId('lys-status')).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: test.info().outputPath(`her-words-under-her-question-${width}x${height}.png`), animations: 'disabled' });
    for (const c of (await fleet.ok<{ cards: DecisionCard[] }>('GET', '/api/cards')).cards) if (c.state === 'open') await answered(c);
    await fleet.ok('POST', '/api/lysica/drive', { drive: false });
    await page.context().close();
  });
}

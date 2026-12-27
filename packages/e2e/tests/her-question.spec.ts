// What Lysica asks on her own page as it changes (H-21, UX.md rule 10): one question takes the place of another while the owner writes to her, answers or reads,
// and one stands there while she waits for a permission in her terminal. How each looks at rest, and that it goes from the tray too: cards.spec.ts.
import { test, expect, type Browser, type Locator } from '@playwright/test';
import type { DecisionCard } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { herQuestion, login, widerLetters } from '../src/ui.ts';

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
    const top = () => line.evaluate((e) => e.closest('.panel-body')!.scrollTop);
    await line.evaluate((e) => { e.closest('.panel-body')!.scrollTop = 0; });
    await table(2);
    const last = await short('And the shop, tomorrow?', 4);
    await expect(page.getByTestId('needs-you')).toHaveCount(0); // her page covers the tray
    await page.waitForTimeout(300); // what would move it has
    expect(await top()).toBe(0);
    await answered(first);
    await expect(here).toContainText('Book the table');
    await expect(send, 'with the line, though what stands over it grew').toBeInViewport({ ratio: 1 });
    await expect(line).toBeInViewport({ ratio: 1 });
    await expect(line).toBeFocused();
    await page.screenshot({ path: test.info().outputPath('writes-as-the-next-comes.png'), animations: 'disabled' });
    // They leave the line and answer what is in sight of the card.
    const later = here.getByTestId('card-option-later');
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
    const past = () => line.evaluate((e) => { const page = e.closest('.panel-body')!; page.scrollTop = 1e6; return page.scrollTop > page.querySelector('.asked-here')!.getBoundingClientRect().height + 8; });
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

// Where the browser puts nothing back in its place by itself, as Safari. In the middle an edge of the last answer is still in sight. On the higher screen the page of a
// shorter question ends so soon that its answers are back in sight, and a longer one follows.
for (const [height, where, lengths] of [[732, 'end', 'long short short'], [732, 'middle', 'short long short'], [812, 'end', 'long short long']] as const) {
  test(`H-21 AC-5: at 412x${height}, where the browser puts nothing back in its place by itself, who reads at the ${where} of her page stays there as her state takes fewer lines and then the next question comes (${lengths})`, async ({ browser }) => {
    const { page, here, line } = await herPage(browser, 412, height);
    await page.addStyleTag({ content: '* { overflow-anchor: none !important; }' });
    const all: DecisionCard[] = [];
    for (const [i, long] of lengths.split(' ').entries()) { const day = ['Friday', 'Saturday', 'Sunday'][i]; all.push(await (long === 'long' ? table(i + 1, `Book the table at the corner place for ${day} at eight, for four?`) : short(`Release on ${day}?`, i + 1))); }
    await expect(here).toContainText(all[0].what);
    await expect(page.getByTestId('lys-status')).toContainText(all[0].what.slice(0, 16));
    /** How far the last answer begins under the top of her page: above it, none is whole in sight. */
    const answer = () => here.evaluate((e) => { const page = e.closest('.panel-body')!; return [...e.querySelectorAll('.btn')].at(-1)!.getBoundingClientRect().top - page.getBoundingClientRect().top; });
    await line.evaluate((e, where) => { const page = e.closest('.panel-body')!; page.scrollTop = where === 'middle' ? page.scrollTop + [...page.querySelectorAll('.asked-here .btn')].at(-1)!.getBoundingClientRect().top - page.getBoundingClientRect().top + 8 : 1e6; }, where);
    expect(await answer()).toBeLessThan(0);
    for (const [i, now] of [all[1], all[2]].entries()) {
      await page.waitForTimeout(300); // what would move it has
      const was = await at(line);
      await answered(all[i]);
      await expect(here).toContainText(now.what);
      await page.waitForTimeout(300);
      expect(Math.abs(await at(line) - was), now.what).toBeLessThan(60);
      if (height === 812 && !i) expect(await answer(), 'the page ends so soon that an answer is back in sight').toBeGreaterThanOrEqual(0);
    }
    await page.screenshot({ path: test.info().outputPath(`reads-on-412x${height}-${where}.png`), animations: 'disabled' });
    await page.context().close();
  });
}

for (const [width, height, low] of [[390, 664, false], [360, 640, false], [412, 400, true], [360, 340, true], [400, 470, true]] as const) {
  test(`H-21, ADR-038: at ${width}x${height} how workers should be managed, as the owner writes it on her side, stays in sight with the keyboard in it as her question takes the place over it and another follows${low ? '; her side gives way to the question once they leave it' : ''}`, async ({ browser }) => {
    const { page, here } = await herPage(browser, width, height), field = page.getByTestId('preference-text'), add = page.getByTestId('preference-keep');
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
    await expect(page.locator('.lys-stage')).toBeVisible({ visible: !low });
    await answered(second);
    await expect(here).toHaveCount(0);
    await expect(page.locator('.lys-stage')).toBeVisible();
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
  const goesOn = () => line.evaluate(async (e) => { const page = e.closest('.panel-body')!; for (let i = 0; i < 20; i++) { page.scrollTop += 40; await new Promise(requestAnimationFrame); } });
  /** The next question comes, and the line to her stays where it is. */
  const stays = async (now: string, over: () => unknown) => { await page.waitForTimeout(300); const was = await at(line); await over(); await expect(here).toContainText(now); await page.waitForTimeout(300); expect(Math.abs(await at(line) - was), now).toBeLessThan(60); };
  await page.route('**/api/cards/*/answer', (r) => r.fulfill({ status: 503, json: { error: 'Not now' } }), { times: 1 });
  await answers();
  await expect(page.getByText('Your answer did not go through')).toBeVisible();
  await goesOn();
  await stays('And the shop, tomorrow?', () => answered(first));
  await line.evaluate((e) => { e.closest('.panel-body')!.scrollTop = 0; });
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

test('H-21: on an upright phone what she wants to be allowed in her terminal shows all its answers under her question, and the keyboard goes from that to the conversation, not first to her', async ({ browser }) => {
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
  await expect(page.getByTestId('lys-tab-chat')).toBeFocused();
  await page.context().close();
  await fleet.ok('POST', `/api/sessions/${her}/answer`, { choice: 3 });
});

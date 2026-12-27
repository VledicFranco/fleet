// Why a decision card is asked, on a phone's closed sheet (UX.md rule 2): two lines that say how many more there are, so that the canvas
// keeps more than half of the screen. What a glance needs stays in sight: the question, how it is undone, every answer. Held on three
// phones, with fingers: the words open where they stand, and that tap answers nothing. It is cut only where that spares the owner
// something: a reason that fits is whole, and so is one whose card's words scroll (her conversation raised under the sheet), for as long
// as they would with it cut.
import { test, expect, type Browser, type Page } from '@playwright/test';
import type { DecisionCard } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { login } from '../src/ui.ts';

let fleet: Fleet;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  await fleet.loggedInAccount('alpha', 'main');
  await fleet.readyLysica();
});
test.afterAll(async () => { await fleet?.stop(); });

const card = (id: string) => fleet.ok<DecisionCard>('GET', `/api/cards/${id}`);
const WHY = 'It has been idle for hours. The only thing it ever received was a notice about the cluster, and it has no task. I did not start it, so it may be yours, and I will not end it without your word. Nothing else waits for it, and its folder holds no change that is not saved.';
const ANSWERS = [{ id: 'end', label: 'End it', cost: 'nothing: it holds no work' }, { id: 'keep', label: 'Keep it, it is mine', cost: 'about 250 MB of memory' }];
const SIZES = [[360, 640], [390, 844], [412, 732]] as const;
const phone = async (browser: Browser, width: number, height: number): Promise<Page> => {
  const page = await (await browser.newContext({ reducedMotion: 'reduce', viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })).newPage();
  await login(page, fleet);
  await expect(page.getByTestId('lys-input')).toBeVisible();
  return page;
};
/** Every answer to a card that this page sends, from now on. */
const answersOf = (page: Page): string[] => {
  const sent: string[] = [];
  page.on('request', (r) => { if (r.method() === 'POST' && /\/api\/cards\/[^/]+\/answer$/.test(new URL(r.url()).pathname)) sent.push(r.postData() ?? ''); });
  return sent;
};
/** Why it is asked, as it is drawn: how many lines of it are in sight, and whether more are cut off under them. */
const words = (page: Page) => page.getByTestId('needs-you').getByTestId('decision-why').evaluate((e) => ({ lines: Math.round(e.clientHeight / parseFloat(getComputedStyle(e).lineHeight)), cut: e.scrollHeight > e.clientHeight + 1 }));
/** What a glance needs and does not have whole: how it is undone, the answers, and the words that open the rest. */
const covered = (page: Page) => page.getByTestId('needs-you').getByTestId('decision-card').evaluate((c) => [...c.querySelectorAll('[data-testid="decision-undo"], [data-testid="decision-more"], .decision-options .btn')].filter((e) => {
  const r = e.getBoundingClientRect();
  return [r.top + 2, (r.top + r.bottom) / 2, r.bottom - 2].some((y) => !e.contains(document.elementFromPoint(r.left + r.width / 2, y)));
}).map((e) => e.textContent));

test('on a phone the folded sheet leaves the canvas more than half of the screen: why a card is asked is two lines that say how many more there are, a finger on them shows all of it where it stands, and neither that tap nor one more at its place gives an answer', async ({ browser }) => {
  const made = await fleet.ok<DecisionCard>('POST', '/api/cards', { what: 'End the worker that stands still?', why: WHY, recommend: 'end', undo: 'An ended session can be started again from its folder.', options: ANSWERS });
  for (const [width, height] of SIZES) {
    const size = `${width}x${height}`;
    const page = await phone(browser, width, height), sent = answersOf(page);
    const sheet = page.getByTestId('needs-you'), shown = sheet.getByTestId('decision-card'), more = shown.getByTestId('decision-more');
    await expect(shown).toBeVisible();
    await expect.poll(() => words(page), { message: `${size}: why it is asked, on the closed sheet` }).toEqual({ lines: 2, cut: true });
    await expect(more, `${size}: how much more there is`).toHaveText(/^[2-9] more lines$/);
    // The answers as they were: one under the other, as wide as each other, each as high as a finger needs.
    const answers = () => shown.locator('.decision-options .btn').evaluateAll((all) => all.map((b) => { const r = b.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), high: Math.round(r.height), wide: Math.round(r.width) }; }));
    const [end, keep] = await answers();
    expect([keep!.top >= end!.bottom, end!.wide === keep!.wide, Math.min(end!.high, keep!.high) >= 44], `${size}: the answers, one under the other and high enough`).toEqual([true, true, true]);
    await expect.poll(() => covered(page), { message: `${size}: its answers, its undo line and the words that open the rest are whole in sight` }).toEqual([]);
    const folded = (await sheet.boundingBox())!.height;
    expect(folded, `${size}: the closed sheet leaves the canvas more than half of the screen`).toBeLessThan(height / 2);
    await page.screenshot({ path: test.info().outputPath(`phone-compact-${size}.png`), animations: 'disabled' });
    // A finger on those words, and one more where they stood: they open where they stand, and the answers stay where they were.
    const at = (await more.boundingBox())!;
    await more.tap();
    await expect(more, `${size}: all of it is shown`).toHaveCount(0);
    await expect(shown.getByTestId('decision-why'), `${size}: the keyboard's place is on the words that opened, not lost with the button`).toBeFocused();
    await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
    await expect.poll(async () => (await words(page)).cut, { message: `${size}: why it is asked, whole` }).toBe(false);
    expect((await sheet.boundingBox())!.height, `${size}: the sheet grew by its words`).toBeGreaterThan(folded);
    await expect.poll(async () => (await answers()).map((a) => a.bottom), { message: `${size}: the answers stand where they stood` }).toEqual([end!.bottom, keep!.bottom]);
    // What must not come: an answer. Longer than an answer stands still before it takes a tap (kit, AnswerButton), after both taps.
    await page.waitForTimeout(700);
    expect([sent, (await card(made.id)).state], `${size}: neither tap answered`).toEqual([[], 'open']);
    await page.screenshot({ path: test.info().outputPath(`phone-compact-${size}-opened.png`), animations: 'disabled' });
    if (width === SIZES.at(-1)![0]) {
      // And it is answered by one tap, once it stood still under the finger: a tap before that is no answer and is tried again.
      await expect.poll(async () => {
        if ((await card(made.id)).state === 'open') await shown.getByTestId('card-option-keep').tap({ timeout: 2000 }).catch(() => undefined);
        return (await card(made.id)).answer?.option ?? null;
      }, { message: 'answered where it stands' }).toBe('keep');
    }
    await page.context().close();
  }
});

test('a reason that fits in two lines is whole and has nothing to open', async ({ browser }) => {
  const made = await fleet.ok<DecisionCard>('POST', '/api/cards', { what: 'Which table for Friday?', why: 'Both are held until tonight.', recommend: 'window', undo: 'By phone, until Thursday.',
    options: [{ id: 'window', label: 'The one at the window', cost: 'ten euros more' }, { id: 'garden', label: 'The one in the garden', cost: 'nothing' }] });
  const page = await phone(browser, 360, 640);
  await expect(page.getByTestId('needs-you').getByTestId('decision-card')).toBeVisible();
  await expect.poll(() => words(page), { message: 'one line of it, and nothing under it' }).toEqual({ lines: 1, cut: false });
  await expect(page.getByTestId('needs-you').getByTestId('decision-more')).toHaveCount(0);
  await page.context().close();
  await fleet.ok('POST', `/api/cards/${made.id}/answer`, { option: 'garden' });
});

test('her conversation raised under a card whose reason is cut leaves its words less room than they need: why it is asked is whole there without a tap, one swipe away as before, and is cut again once the conversation is lowered', async ({ browser }) => {
  const made = await fleet.ok<DecisionCard>('POST', '/api/cards', { what: 'End the worker that has stood still in the folder of the old site since this morning, or keep it?', why: WHY, recommend: 'end', undo: 'An ended session can be started again from its folder.', options: ANSWERS });
  const page = await phone(browser, 360, 780);
  const shown = page.getByTestId('needs-you').getByTestId('decision-card'), more = shown.getByTestId('decision-more'), why = shown.getByTestId('decision-why');
  const grip = page.getByTestId('chat-grip');
  const scrolls = () => shown.getByTestId('decision-body').evaluate((b) => b.scrollHeight > b.clientHeight + 1);
  await expect(more, 'cut over her line alone, where its words have their room').toBeVisible();
  expect(await scrolls(), 'the card\'s words do not scroll there').toBe(false);
  // The line between the two is moved up by its keys, a step at a time, until the card's words have less room than they need. The limit only ends a hang.
  await expect.poll(async () => { if (!(await scrolls())) await grip.press('ArrowUp'); return scrolls(); }, { timeout: 60_000, message: 'the conversation raised until the card\'s words scroll' }).toBe(true);
  await expect(page.getByTestId('chat-pane'), 'the conversation stands open under the sheet').not.toHaveAttribute('data-short', 'true');
  await expect(why, 'whole, by itself').toHaveClass(/\bopen\b/);
  await expect(more).toHaveCount(0);
  await expect.poll(() => covered(page), { message: 'its answers and its undo line are whole in sight' }).toEqual([]);
  await page.screenshot({ path: test.info().outputPath('phone-compact-over-a-high-conversation.png'), animations: 'disabled' });
  // Lowered again, a step at a time: with their room back the words are cut again, and say how much more there is.
  await expect.poll(async () => { if (!(await more.count())) await grip.press('ArrowDown'); return more.count(); }, { timeout: 60_000, message: 'the conversation lowered until the card\'s words have their room' }).toBe(1);
  await expect(why, 'cut again').not.toHaveClass(/\bopen\b/);
  expect(await scrolls(), 'and the words do not scroll').toBe(false);
  await page.context().close();
  await fleet.ok('POST', `/api/cards/${made.id}/answer`, { option: 'keep' });
});

test('a conversation that gives way to a card\'s four answers down to her line leaves why it is asked cut: its words lacked their room for a moment only, as the page was drawn', async ({ browser }) => {
  const made = await fleet.ok<DecisionCard>('POST', '/api/cards', { what: 'Which table for Friday?', why: WHY, recommend: 'window', undo: 'By phone, until Thursday.',
    options: [{ id: 'window', label: 'The one at the window', cost: 'ten euros more' }, { id: 'garden', label: 'The one in the garden', cost: 'nothing' }, { id: 'bar', label: 'Two seats at the bar', cost: 'no table' }, { id: 'none', label: 'Neither', cost: 'all are given up' }] });
  const page = await phone(browser, 360, 640);
  // As high as a tap on her line first opens it (pane-phone.spec.ts): four answers lack more than that leaves, and it folds to her line.
  await page.evaluate(() => localStorage.setItem('fleet.chat.height', JSON.stringify(280)));
  await page.reload();
  await expect(page.getByTestId('lys-input')).toBeVisible();
  const shown = page.getByTestId('needs-you').getByTestId('decision-card');
  await expect(shown).toBeVisible();
  await expect(page.getByTestId('chat-pane'), 'the conversation gave way down to her line').toHaveAttribute('data-short', 'true');
  await expect.poll(() => covered(page), { message: 'its four answers and its undo line are whole in sight' }).toEqual([]);
  await expect(shown.getByTestId('decision-more'), 'cut, and says how much more there is').toBeVisible();
  await expect(shown.getByTestId('decision-why')).not.toHaveClass(/\bopen\b/);
  await page.context().close();
  await fleet.ok('POST', `/api/cards/${made.id}/answer`, { option: 'none' });
});

// Why a decision card is asked, on a phone's closed sheet (UX.md rule 2): two lines that say how many more there are, so that the canvas
// keeps more than half of the screen. What a glance needs stays in sight: the question, how it is undone, every answer. Held on three
// phones, with fingers: the words open where they stand, and that tap answers nothing. It is cut only where that spares the owner
// something: a reason that fits is whole, and so is one whose card's words scroll (her conversation raised under the sheet), for as long
// as they would with it cut. And what stands under the sheet gives way to it: on a low phone her last words over her line are one line while a
// card waits folded, so that none of its answers is out of sight; under a note below the bar news of an update waits; and where that one line is too much still, what
// she said is a mark on the line between the two, which leads to it.
import { test, expect, type Browser, type Page } from '@playwright/test';
import type { DecisionCard } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { lineStands, login, turn } from '../src/ui.ts';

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
/** Her last words over her line: how many lines of them stand there, and whether they are in sight inside her conversation. */
const said = (page: Page) => page.getByTestId('lys-said').locator('.lys-said-text').evaluate((e) => {
  const b = e.getBoundingClientRect(), pane = e.closest('[data-testid="chat-pane"]')!.getBoundingClientRect();
  return { lines: Math.round(b.height / parseFloat(getComputedStyle(e).lineHeight)), seen: b.height > 0 && b.top >= pane.top && b.bottom <= Math.min(pane.bottom, innerHeight) };
});
/** A card as high as they come: three lines of question, six of reason, two of undo, three answers of which one says what it costs in three lines. */
const SHIP = {
  what: 'Ship the usage checks that the worker finished on its branch to main, and release them tonight?', why: WHY, recommend: 'ship',
  undo: 'A release can be rolled back to the commit before it, and the change can be reverted on main.',
  options: [
    { id: 'ship', label: 'Rebase, push to main and release', cost: 'about an hour of the worker\'s time: it runs the checks on today\'s main first, and two of them may be red again' },
    { id: 'ask', label: 'Have the worker sum it up first', cost: 'a few minutes' },
    { id: 'wait', label: 'Keep it on its branch for now', cost: 'nothing: the change waits where it is' },
  ],
};
/** The longest there are, about a worker: what the yes is to, a first answer of three lines of cost, and two lines for each of the others. */
const about = (her: string, worker: string, many: number, what = SHIP.what) => {
  const cost = 'about 250 MB of memory, for as long as it stands';
  const options = [SHIP.options[0]!, { id: 'sum', label: 'Ask it what it does first', cost }, { id: 'later', label: 'Ask me again tomorrow', cost }, { id: 'keep', label: 'Keep it, for it may be mine', cost }];
  return fleet.ok<DecisionCard>('POST', '/api/cards', { ...SHIP, what, sessionId: her, worker: { session: worker, step: 'go-on', option: 'ship' }, options: options.slice(0, many) });
};
/** The hub serves another build than this page's from here on. */
const updated = async (page: Page) => {
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const hub = ws.connectToServer();
    ws.onMessage((m) => hub.send(m));
    hub.onMessage((m) => { const said = JSON.parse(String(m)) as { hub?: { web?: string } }; if (said.hub?.web) said.hub.web = '0'.repeat(12); ws.send(JSON.stringify(said)); });
  });
  await page.reload();
  await expect(page.getByTestId('new-release'), 'nothing waits: it is said').toBeVisible();
};
/** What says that she said something, and how: her words over her line, or where a card's answers leave these no room the mark on the line between the two. In one look, and asked until it is so: the page settles it as it draws a new size. */
const hers = (page: Page) => page.evaluate(() => {
  const high = (id: string) => document.querySelector(id)?.getBoundingClientRect().height ?? 0, text = '.lys-said-text';
  return high(text) ? `${Math.round(high(text) / parseFloat(getComputedStyle(document.querySelector(text)!).lineHeight))} of her lines` : high('.chat-mark') ? 'the mark' : 'nothing';
});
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

test('on a low phone her last words under a card that waits folded are one line, so that each of its answers is whole in sight: under the opened tray, once the card is answered, on a phone high enough for both and under a question of another kind they are seven, and a finger on the one line opens her conversation and answers nothing', async ({ browser }) => {
  const her = await fleet.session('Lysica');
  /** She answers with these lines, which then stand over her line on that page. */
  const says = async (page: Page, text: string) => {
    await fleet.ok('POST', `/api/sessions/${her.id}/prompt`, { text });
    await expect(page.getByTestId('lys-said')).toContainText(text.split('\n').at(-1)!);
  };
  const lines = (page: Page) => said(page).then((s) => s.lines);
  let made = await fleet.ok<DecisionCard>('POST', '/api/cards', SHIP);
  const page = await phone(browser, 360, 640), sent = answersOf(page);
  const shown = page.getByTestId('needs-you').getByTestId('decision-card'), toggle = page.getByTestId('needs-you-toggle');
  await expect(shown).toBeVisible();
  await expect.poll(() => covered(page), { message: 'over her line alone: its three answers and its undo line are whole in sight' }).toEqual([]);
  await says(page, 'one\ntwo\nthree\nfour\nfive\nsix\nseven');
  await expect.poll(() => covered(page), { message: 'under what she said in seven lines: its three answers and its undo line are whole in sight' }).toEqual([]);
  expect(await said(page), 'her words: one line of them, in sight in her conversation').toEqual({ lines: 1, seen: true });
  // Safari cuts nothing by a clamp on a button (seen there: all her lines, 44 px apart). Drawn without any clamp, on the button or on what stands in it, they are one line still, by their height.
  const unclamped = await page.addStyleTag({ content: '.lys-said-text, .lys-said-one { -webkit-line-clamp: none !important; }' });
  expect(await said(page), 'her words without the clamp, as Safari draws them: one line still').toEqual({ lines: 1, seen: true });
  await unclamped.evaluate((e) => (e as Element).remove());
  await page.screenshot({ path: test.info().outputPath('phone-card-over-her-words-360x640.png'), animations: 'disabled' });
  // From here on an observer made after the page's own tells, each time her conversation changes its height, whether the room kept for it under the
  // folded sheet is that height already. What is not, is painted so: the sheet stood too high or too low for a frame, an answer under its end.
  await page.evaluate(() => {
    const late: string[] = [], pane = document.querySelector('[data-testid="chat-pane"]')!;
    (window as unknown as { late: string[] }).late = late;
    new ResizeObserver(() => {
      const foot = document.querySelector('.mission-foot'), open = document.querySelector('[data-testid="needs-you"]')?.classList.contains('open');
      const high = Math.ceil(pane.getBoundingClientRect().height), kept = foot ? Math.round(parseFloat(getComputedStyle(foot).getPropertyValue('--under'))) : NaN;
      if (!open && !(Math.abs(high - kept) <= 1)) late.push(`${high} px high, ${kept} px kept`);
    }).observe(pane);
  });
  // Opened, the tray lies over her conversation and takes nothing from it: her words are as they were. Folded, one line again.
  await toggle.tap();
  await expect.poll(() => lines(page), { message: 'under the opened tray' }).toBe(7);
  await toggle.tap();
  await expect.poll(() => lines(page), { message: 'under the tray folded again' }).toBe(1);
  // Answered, and nothing waits: her words have their room back.
  await fleet.ok('POST', `/api/cards/${made.id}/answer`, { option: 'wait' });
  await expect.poll(() => lines(page), { message: 'once the card is answered' }).toBe(7);
  // The next card folds them as it comes. A finger on the one line opens her conversation, as it does on seven, and answers nothing.
  made = await fleet.ok<DecisionCard>('POST', '/api/cards', SHIP);
  await expect(shown).toBeVisible();
  await expect.poll(() => lines(page), { message: 'under the next card' }).toBe(1);
  await expect.poll(() => covered(page), { message: 'the next card: its three answers and its undo line are whole in sight' }).toEqual([]);
  // Up to a screen 800 px high: one pixel more and they are seven.
  for (const [height, are] of [[801, 7], [800, 1], [640, 1]] as const) {
    await page.setViewportSize({ width: 360, height });
    await expect.poll(() => lines(page), { message: `on a screen ${height} px high` }).toBe(are);
  }
  await expect.poll(() => covered(page), { message: 'back at 640 px: its three answers and its undo line are whole in sight' }).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as { late: string[] }).late), 'the room kept under the folded sheet was her conversation\'s height each time that changed').toEqual([]);
  await lineStands(page); // her words moved with the screen's height
  await page.getByTestId('lys-said').locator('.lys-said-text').tap();
  await expect(page).toHaveURL(/#\/lysica$/);
  // What must not happen: an answer, which a tap would have sent by now (an answer waits out no more than half a second of a finger's rest).
  await page.waitForTimeout(700);
  expect([sent, (await card(made.id)).state], 'no answer was sent, and the card waits').toEqual([[], 'open']);
  await page.context().close();
  // High enough for both, nothing is folded: the card whole, and her seven lines under it.
  const high = await phone(browser, 390, 844);
  await expect(high.getByTestId('needs-you').getByTestId('decision-card')).toBeVisible();
  await says(high, 'a\nb\nc\nd\ne\nf\nlast');
  await expect.poll(() => covered(high), { message: '390x844: its three answers and its undo line are whole in sight' }).toEqual([]);
  expect(await said(high), '390x844: her seven lines, in sight').toEqual({ lines: 7, seen: true });
  await high.context().close();
  await fleet.ok('POST', `/api/cards/${made.id}/answer`, { option: 'wait' });
  // A question of another kind takes less: what she wants to be allowed stands folded over her seven lines with its answers whole, as it did.
  const low = await phone(browser, 360, 640);
  await says(low, 'one\ntwo\nthree\nfour\nfive\nsix\nand seven');
  await fleet.ok('POST', `/api/sessions/${her.id}/prompt`, { text: `create file ${'packages/checkout-and-payments/'.repeat(4)}price.ts` });
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === her.id && s.pendingPermission), 60_000, 'she asks');
  const asked = low.getByTestId('needs-you').locator('.decision-permission');
  await expect(asked).toBeVisible();
  await expect.poll(() => asked.evaluate((q) => { const end = q.closest('[data-testid="needs-you"]')!.getBoundingClientRect().bottom; return [...q.querySelectorAll('.btn')].filter((b) => b.getBoundingClientRect().bottom > end + 1).length; }), { message: 'her question: none of its answers is under the sheet\'s end' }).toBe(0);
  expect(await said(low), 'under her question: her seven lines, in sight').toEqual({ lines: 7, seen: true });
  // Refused, with this page still there to take what she says of it: nothing of hers is left unseen for what comes after.
  await fleet.ok('POST', `/api/sessions/${her.id}/answer`, { choice: 3 });
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === her.id && !s.pendingPermission), 60_000, 'refused');
  await expect(low.getByTestId('lys-said')).toContainText('Permission denied');
  await expect.poll(async () => {
    const [{ lastReply }, { values }] = await Promise.all([fleet.ok<{ lastReply: { id: number } | null }>('GET', '/api/lysica'), fleet.ok<{ values: Record<string, unknown> }>('GET', '/api/state')]);
    return lastReply !== null && values['lysica.seen'] === lastReply.id;
  }, { message: 'the hub holds what she said of the refusal as seen' }).toBe(true);
  await low.context().close();
});

test('on a low phone every answer of a long card on the folded sheet is whole in sight under a note too: that Fleet was updated is said once the tray is opened or the card is answered, «Stop driving» stays and her last line gives way where it must; and the card seen again begins at its question', async ({ browser }) => {
  const her = await fleet.session('Lysica'), worker = await fleet.readyWorker('alpha', 'usage');
  /** One of hers about that worker, so it says what the yes is to as well. */
  const ask = (of: object) => fleet.ok<DecisionCard>('POST', '/api/cards', { why: WHY, undo: SHIP.undo, sessionId: her.id, ...of });
  const page = await phone(browser, 360, 640), shown = page.getByTestId('needs-you').getByTestId('decision-card'), toggle = page.getByTestId('needs-you-toggle');
  const news = page.getByTestId('new-release'), drives = page.getByTestId('lys-drive-warning');
  await updated(page);
  await fleet.ok('POST', `/api/sessions/${her.id}/prompt`, { text: 'one\ntwo\nthree' });
  await expect(page.getByTestId('lys-said')).toContainText('three');
  const made = await ask({ what: 'Shall the usage checks that the worker finished on its branch go to main tonight, with the release after them?', recommend: 'push', worker: { session: worker.id, step: 'go-on', option: 'push' },
    options: [{ id: 'push', label: 'Rebase it, then push it to main', cost: 'about an hour of its time: it runs the checks on today\'s main first, and two of them may be red again' }, { id: 'wait', label: 'Keep it on its branch for now', cost: 'nothing: the change waits where it is until tomorrow' }] });
  await expect(shown.getByTestId('decision-yes')).toBeVisible();
  const whole = async (width: number, height: number, what: string) => {
    await page.setViewportSize({ width, height });
    await expect.poll(() => covered(page), { message: `${width}x${height}, ${what}: its undo line and every answer are whole in sight` }).toEqual([]);
    await page.screenshot({ path: test.info().outputPath(`phone-note-${width}x${height}-${what.replaceAll(' ', '-')}.png`), animations: 'disabled' });
  };
  for (const [width, height] of [[360, 586], [320, 568], [360, 640]] as const) {
    await whole(width, height, 'Fleet was updated');
    await expect(news, `${height}: news waits`).toHaveCount(0);
    await expect.poll(() => hers(page), { message: `${height}: her words have their one line` }).toBe('1 of her lines');
  }
  // Read on to the end of its words, and the phone put away: seen again it begins with what is asked.
  await page.setViewportSize({ width: 320, height: 568 });
  const body = shown.getByTestId('decision-body'), down = () => body.evaluate((e) => Math.round(e.scrollTop));
  await body.evaluate((e) => { e.scrollTop = e.scrollHeight; });
  expect(await down(), 'its words scroll there').toBeGreaterThan(20);
  await turn(page, true);
  await turn(page, false);
  await expect.poll(down, { message: 'seen again: how far its words are scrolled' }).toBe(0);
  await toggle.tap();
  await expect(news.getByRole('button'), 'with the tray opened').toBeInViewport({ ratio: 1 });
  await toggle.tap();
  await expect(news).toHaveCount(0);
  // A phone with room for both has both.
  await page.setViewportSize({ width: 412, height: 915 });
  await expect(news).toBeVisible();
  await fleet.ok('POST', '/api/lysica/drive', { drive: true });
  for (const [width, height, has] of [[360, 640, '1 of her lines'], [360, 586, 'the mark']] as const) {
    await whole(width, height, 'Lysica drives');
    await expect(drives.getByRole('button'), `${height}: what stops her stays`).toBeInViewport({ ratio: 1 });
    await expect.poll(() => hers(page), { message: `${height}: what her words have beside that` }).toBe(has);
  }
  await fleet.ok('POST', '/api/lysica/drive', { drive: false });
  await expect.poll(() => hers(page), { message: 'with the note gone they are back' }).toBe('1 of her lines');
  // Answered, the card stays its 0.9 s, off and in its place: the news waits as long, for it would move that card under the finger. At each frame from
  // here on: where the first answer stands, whether her words are there, whether the news is, and that the card is answered, with the mark on what was tapped.
  // The film says all of it: what lives 0.9 s is over before a slow computer's test looks for it.
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const film: string[] = [], there = (what: string) => (document.querySelector<HTMLElement>(what)?.offsetHeight ?? 0) > 0;
    const shoot = () => {
      const b = document.querySelector('.tray-sheet .decision-card .decision-options .btn'), gone = b?.closest('.decision-card.gone');
      if (b) film.push(`${Math.round(b.getBoundingClientRect().top)} ${there('[data-testid="lys-said"]')} ${there('[data-testid="new-release"]')}${gone ? ` answered, ${gone.querySelector('[data-testid="card-option-wait"] svg') ? 'marked' : 'no mark'}` : ''}`);
      requestAnimationFrame(shoot);
    };
    Object.assign(window, { film });
    shoot();
  });
  const stood = Math.round((await shown.locator('.decision-options .btn').first().boundingBox())!.y);
  await shown.getByTestId('card-option-wait').tap();
  await expect(news, 'answered and gone: it is said again').toBeVisible();
  // The hub's word that it is answered and the reply to the tap, which brings the mark, come one after the other: a frame may have the one without the other.
  const film = await page.evaluate(() => [...new Set((window as unknown as { film: string[] }).film)]);
  expect(film.filter((x) => x !== `${stood} true false answered, no mark`), 'for as long as that card is there, then a moment answered: its first answer, her words, and no news').toEqual([`${stood} true false`, `${stood} true false answered, marked`]);
  expect((await card(made.id)).state).toBe('answered');
  await page.context().close();
});

test('a card about a worker with three or four long answers has each of them whole in sight on the folded sheet from the height the rules say (UX.md rule 2), under «Stop driving» and without: her last words give way as far as it needs, never without a sign, and have all their lines where both have room', async ({ browser }) => {
  const her = await fleet.session('Lysica'), worker = await fleet.readyWorker('alpha', 'prices'), page = await phone(browser, 412, 915);
  const shown = page.getByTestId('needs-you').getByTestId('decision-card');
  await fleet.ok('POST', `/api/sessions/${her.id}/prompt`, { text: 'one\ntwo\nthree' });
  await expect(page.getByTestId('lys-said')).toContainText('three');
  for (const [many, calm, driven] of [[3, [[360, 600], [360, 640]], [[360, 660], [390, 664], [375, 812]]], [4, [[360, 680], [360, 720]], [[360, 720], [360, 740], [375, 812], [390, 844]]]] as const) {
    const made = await about(her.id, worker.id, many);
    await expect(shown.getByTestId('decision-yes')).toBeVisible();
    await expect(shown.locator('.decision-options .btn')).toHaveCount(many);
    for (const [drive, sizes] of [[false, calm], [true, driven]] as const) {
      await fleet.ok('POST', '/api/lysica/drive', { drive });
      await expect(page.getByTestId('lys-drive-warning')).toHaveCount(drive ? 1 : 0);
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        await expect.poll(() => covered(page), { message: `${many} answers at ${width}x${height}${drive ? ', Lysica drives' : ''}: its undo line and every answer are whole in sight` }).toEqual([]);
        await expect.poll(() => hers(page), { message: `${many} answers at ${width}x${height}${drive ? ', Lysica drives' : ''}: that she said something` }).not.toBe('nothing');
        await page.screenshot({ path: test.info().outputPath(`phone-${many}-answers-${width}x${height}${drive ? '-drives' : ''}.png`), animations: 'disabled' });
      }
      await page.setViewportSize({ width: 412, height: 915 });
      await expect.poll(() => covered(page), { message: `${many} answers at 412x915` }).toEqual([]);
      await expect.poll(() => hers(page), { message: 'and there more of her words stand under it' }).toMatch(/^[3-7] of her lines$/);
    }
    await fleet.ok('POST', `/api/cards/${made.id}/answer`, { option: 'sum' });
    await expect(shown).toHaveCount(0);
  }
  await fleet.ok('POST', '/api/lysica/drive', { drive: false });
  await page.context().close();
});

test('however much Lysica said, what a card with three answers asks is whole in sight on a phone more than 800 px high: her words have more than one line there only where the question has its room too', async ({ browser }) => {
  const her = await fleet.session('Lysica'), worker = await fleet.readyWorker('alpha', 'paint'), page = await phone(browser, 360, 801), shown = page.getByTestId('needs-you').getByTestId('decision-card');
  const what = `${SHIP.what.slice(0, -1)}, or wait until the two checks that were red this morning are green again on the main of today?`;
  await fleet.ok('POST', '/api/lysica/drive', { drive: true });
  await fleet.ok('POST', `/api/sessions/${her.id}/prompt`, { text: 'one\ntwo\nthree\nfour\nfive\nsix\nseven' });
  await expect(page.getByTestId('lys-said')).toContainText('seven');
  await expect.poll(() => hers(page), { message: 'with no card there she has all of her lines' }).toBe('7 of her lines');
  const made = await about(her.id, worker.id, 3, what);
  await expect(shown.getByTestId('decision-yes')).toBeVisible();
  for (const [width, height, has] of [[360, 801, '1 of her lines'], [375, 812, '1 of her lines'], [412, 915, '7 of her lines']] as const) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => shown.getByTestId('decision-body').evaluate((b) => Math.max(0, Math.round(b.querySelector('.decision-what')!.getBoundingClientRect().bottom + b.scrollTop + 12 - b.getBoundingClientRect().bottom))), { message: `${width}x${height}: how much of the question is under the end of the card's words, whose last 12 px fade` }).toBe(0);
    await expect.poll(() => hers(page), { message: `${width}x${height}: what is in sight of her words` }).toBe(has);
    expect(await covered(page), `${width}x${height}: the undo line and every answer are whole in sight`).toEqual([]);
    await page.screenshot({ path: test.info().outputPath(`phone-question-whole-${width}x${height}.png`), animations: 'disabled' });
  }
  await fleet.ok('POST', '/api/lysica/drive', { drive: false });
  await fleet.ok('POST', `/api/cards/${made.id}/answer`, { option: 'sum' });
  await page.context().close();
});

test('with a new release out and Lysica driving, a card with four answers about a worker keeps each of them whole in sight on a phone, and up to 900 px high the news waits, for it would take what she said from over the line; a higher one has room for both notes', async ({ browser }) => {
  const her = await fleet.session('Lysica'), worker = await fleet.readyWorker('alpha', 'stock'), page = await phone(browser, 412, 915), news = page.getByTestId('new-release'), drives = page.getByTestId('lys-drive-warning');
  await updated(page);
  await fleet.ok('POST', `/api/sessions/${her.id}/prompt`, { text: 'one\ntwo\nthree' });
  await expect(page.getByTestId('lys-said')).toContainText('three');
  const made = await about(her.id, worker.id, 4);
  await fleet.ok('POST', '/api/lysica/drive', { drive: true });
  await expect(page.getByTestId('needs-you').getByTestId('decision-yes')).toBeVisible();
  for (const [width, height, has, both] of [[360, 740, /^the mark$/, false], [375, 812, /^3 of her lines$/, false], [412, 915, /^[3-7] of her lines$/, true]] as const) {
    await page.setViewportSize({ width, height });
    await expect(drives.getByRole('button'), `${width}x${height}: what stops her`).toBeInViewport({ ratio: 1 });
    await expect(news, `${width}x${height}: that Fleet was updated`).toHaveCount(both ? 1 : 0);
    await expect.poll(() => covered(page), { message: `${width}x${height}: the undo line and every answer are whole in sight` }).toEqual([]);
    await expect.poll(() => hers(page), { message: `${width}x${height}: what is in sight of her words` }).toMatch(has);
    await page.screenshot({ path: test.info().outputPath(`phone-release-and-drives-${width}x${height}.png`), animations: 'disabled' });
  }
  await fleet.ok('POST', '/api/lysica/drive', { drive: false });
  await fleet.ok('POST', `/api/cards/${made.id}/answer`, { option: 'sum' });
  await page.context().close();
});

test('what Lysica answers the owner while a card with three answers waits folded is in sight, or that she did is: her words where every answer is whole beside them, one line of them, or «New from Lysica» on the line between the two, where a tap leads to them, gives no answer, and only then counts as having seen them', async ({ browser }) => {
  const her = await fleet.session('Lysica'), worker = await fleet.readyWorker('alpha', 'login'), page = await phone(browser, 390, 664), sent = answersOf(page);
  const made = await about(her.id, worker.id, 3), said = page.getByTestId('lys-said'), mark = page.getByTestId('chat-mark');
  await expect(page.getByTestId('needs-you').getByTestId('decision-yes')).toBeVisible();
  await expect(mark, 'nothing of hers, and no mark').toBeHidden();
  for (const [height, drive, has] of [[664, false, '1 of her lines'], [844, true, '3 of her lines'], [664, true, 'the mark']] as const) {
    const what = `390x${height}${drive ? ', Lysica drives' : ''}`, asked = `Is the login page done?\nAnd its tests?\nAsked at ${what}.`;
    await fleet.ok('POST', '/api/lysica/drive', { drive });
    await expect(page.getByTestId('lys-drive-warning')).toHaveCount(drive ? 1 : 0);
    await page.setViewportSize({ width: 390, height });
    await page.getByTestId('lys-input').fill(asked);
    await page.getByTestId('lys-send').tap();
    await expect(said, `${what}: she answered`).toContainText(asked.split('\n').at(-1)!, { timeout: 60_000 });
    await expect.poll(() => hers(page), { message: `${what}: what is in sight of her answer` }).toBe(has);
    await expect.poll(() => covered(page), { message: `${what}: the undo line and every answer are whole in sight` }).toEqual([]);
    await page.screenshot({ path: test.info().outputPath(`phone-she-answered-390x${height}${drive ? '-drives' : ''}.png`), animations: 'disabled' });
  }
  const { lastReply } = await fleet.ok<{ lastReply: { id: number } }>('GET', '/api/lysica'), seen = async () => Number((await fleet.ok<{ values: Record<string, unknown> }>('GET', '/api/state')).values['lysica.seen']);
  expect(await seen(), 'with the mark alone nobody has seen it').toBeLessThan(lastReply.id);
  await mark.tap({ force: true }); // the finger is the line's, under it
  await expect(page).toHaveURL(/#\/lysica$/);
  await expect(page.getByTestId('lys-her').last().getByText(/Asked at 390x664, Lysica drives/), 'her answer, in the conversation').toBeInViewport();
  await expect.poll(seen, { message: 'and it is seen' }).toBeGreaterThanOrEqual(lastReply.id);
  expect([sent, (await card(made.id)).state], 'no answer was sent, and the card waits').toEqual([[], 'open']);
  await fleet.ok('POST', '/api/lysica/drive', { drive: false });
  await fleet.ok('POST', `/api/cards/${made.id}/answer`, { option: 'sum' });
  await page.context().close();
});

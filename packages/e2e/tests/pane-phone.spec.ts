// The conversation with Lysica on a phone held upright, where it is under the canvas and may be her line alone (UX.md rule 10, ADR-039).
// Her line alone, opened: a long answer that came meanwhile begins at its first line, whichever way the owner comes to it, and who
// read further up finds the place again. What the owner sent from that line stands over it until she has it. And the folded tray's
// answers are whole first, however high the conversation was dragged: it gives way, and is as high as the owner left it after.
import { test, expect, type Browser, type Page } from '@playwright/test';
import type { DecisionCard } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { lineStands, login, picture, showTerminal } from '../src/ui.ts';

// It holds a request back, which a page the service worker has taken can slip past (README, «Boundary»).
test.use({ serviceWorkers: 'block' });

let fleet: Fleet;
let her: string;
let worker: string;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  await fleet.loggedInAccount('alpha', 'main');
  worker = (await fleet.readyWorker('alpha', 'asker')).id;
  her = (await fleet.readyLysica()).id;
});
test.afterAll(async () => { await fleet?.stop(); });

type Size = { width: number; height: number };
const phone = async (browser: Browser, viewport: Size, reducedMotion: 'reduce' | 'no-preference' = 'reduce'): Promise<Page> => {
  const page = await (await browser.newContext({ reducedMotion, serviceWorkers: 'block', viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })).newPage();
  await login(page, fleet);
  await expect(page.getByTestId('lys-input')).toBeVisible();
  await lineStands(page);
  return page;
};
const pane = (page: Page) => page.getByTestId('chat-pane'), grip = (page: Page) => page.getByTestId('chat-grip');
/** How high the conversation is, as the line between the two says it to whoever cannot see it. */
const size = async (page: Page) => Number(await grip(page).getAttribute('aria-valuenow'));
const kept = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('fleet.chat.height') ?? 'null') as number | null);
/** An answer of hers longer than a phone's screen: fake-claude says back what it was told. */
const long = (what: string) => `${what}\n\n${'She goes on about the shelves and the lamps. '.repeat(60)}`;
const says = (text: string) => fleet.ok('POST', `/api/sessions/${her}/prompt`, { text });
/** Where the first line of her newest answer stands under the conversation's upper edge. */
const starts = (page: Page) => page.getByTestId('lys-her').last().evaluate((e) => Math.round(e.getBoundingClientRect().top - e.closest('[data-testid="lys-thread"]')!.getBoundingClientRect().top));
/** `hers`: at her address, where the conversation is the page; else it was opened over the map. */
const atItsFirstLine = async (page: Page, what: string, hers = true) => {
  if (hers) await expect(page).toHaveURL(/#\/lysica$/);
  // Under the conversation that is the page the canvas takes no key and is read out to nobody; under one opened over it, it is the map as ever.
  await expect(page.locator('.mission')).toHaveJSProperty('inert', hers);
  await expect(page.getByTestId('lys-her').last()).toContainText(what);
  await expect.poll(() => starts(page), { message: `«${what}» begins where the conversation does` }).toBeGreaterThanOrEqual(0);
  // It stays there: nothing takes the reader on to its end a moment later.
  await page.waitForTimeout(1_200);
  expect(await starts(page), `«${what}» from its first line`).toBeGreaterThanOrEqual(0);
  expect(await starts(page), `«${what}» from its first line`).toBeLessThan(60);
};
const toTheMap = async (page: Page) => {
  await page.goto(`${fleet.url}/#/`);
  await expect(pane(page)).toHaveAttribute('data-short', 'true');
};

for (const motion of ['reduce', 'no-preference'] as const) {
  test(`her line alone, opened: what she answered meanwhile begins at its first line, whichever way the owner comes to it, and who read further up finds the place again (motion: ${motion})`, async ({ browser }) => {
    const page = await phone(browser, { width: 390, height: 844 }, motion);
    const said = page.getByTestId('lys-said'), going = page.getByTestId('lys-going');
    // Asked from her line under the map, on a slow line: the words stand over it until she has them, then her answer does, and a tap on that leads to all of it.
    let free = () => { /* nothing is held yet */ };
    const hold = () => new Promise<void>((done) => { free = done; });
    let held = hold();
    await page.route('**/api/sessions/*/prompt', async (route) => { await held; await route.continue(); });
    await page.getByTestId('lys-input').fill(long('First report'));
    await page.getByTestId('lys-send').tap();
    await expect(going).toContainText('First report');
    await expect(going).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId('lys-input')).toBeInViewport({ ratio: 1 });
    await page.waitForTimeout(2_000);
    await expect(going, 'for as long as she has not taken them').toContainText('First report');
    await picture(page, `words-on-their-way-${motion}.png`);
    free();
    await expect(said).toContainText('First report');
    await expect(going).toHaveCount(0);
    await said.getByTitle('Open the conversation').tap();
    await atItsFirstLine(page, 'First report');
    // Asked at her address, and gone to the map before she answered.
    held = hold();
    await page.getByTestId('lys-input').fill(long('Second report'));
    await page.getByTestId('lys-send').tap();
    await toTheMap(page);
    await expect(going).toContainText('Second report');
    free();
    await expect(said).toContainText('Second report');
    await said.getByTitle('Open the conversation').tap();
    await atItsFirstLine(page, 'Second report');
    await page.unroute('**/api/sessions/*/prompt');
    // Words sent to her from elsewhere, while the map has the screen.
    await toTheMap(page);
    await says(long('Third report'));
    await expect(said).toContainText('Third report');
    await said.getByTitle('Open the conversation').tap();
    await atItsFirstLine(page, 'Third report');
    // A worker's page opened from her address, her answer comes under it, and Back.
    await page.goto(`${fleet.url}/#/session/${worker}`);
    await showTerminal(page); await expect(page.getByTestId('terminal')).toBeVisible();
    await says(long('Fourth report'));
    await expect(page.getByTestId('lys-her').last()).toContainText('Fourth report');
    await page.goBack();
    await atItsFirstLine(page, 'Fourth report');
    // Her answer comes while the map has the screen, and a tap on the line between the two opens the conversation over the map.
    await toTheMap(page);
    await says(long('Fifth report'));
    await expect(said).toContainText('Fifth report');
    await lineStands(page);
    await grip(page).tap();
    await expect(pane(page)).not.toHaveAttribute('data-short', 'true');
    const thread = page.getByTestId('lys-thread');
    await expect(thread).toBeVisible();
    await atItsFirstLine(page, 'Fifth report', false);
    // Read further up there, folded to her line by a tap on that line, and opened by another: where it was left.
    await thread.evaluate((t) => { t.scrollTop = Math.max(40, t.scrollTop - 260); });
    await page.waitForTimeout(600);
    const left = await thread.evaluate((t) => Math.round(t.scrollTop));
    expect(left, 'somewhere up in it').toBeGreaterThan(0);
    await grip(page).tap();
    await expect(pane(page)).toHaveAttribute('data-short', 'true');
    await grip(page).tap();
    await expect(thread).toBeVisible();
    await page.waitForTimeout(1_200);
    expect(Math.abs(await thread.evaluate((t) => Math.round(t.scrollTop)) - left), 'where it was left').toBeLessThanOrEqual(2);
    await page.context().close();
  });
}

/** The folded sheet: how many answers stand in it, whether each is whole inside it with nothing over it, and whether it ends over the conversation. */
const sheet = (page: Page) => page.evaluate(() => {
  const tray = document.querySelector('[data-testid="needs-you"]'), under = document.querySelector<HTMLElement>('[data-testid="chat-pane"]')!;
  if (!tray) return null;
  const s = tray.getBoundingClientRect(), answers = [...tray.querySelectorAll('.tray-list button')].filter((b) => b.getBoundingClientRect().height > 0);
  const found = (x: Element) => { const b = x.getBoundingClientRect(); return [b.top + 3, (b.top + b.bottom) / 2, b.bottom - 3].every((y) => x.contains(document.elementFromPoint(b.left + b.width / 2, y))); };
  return { answers: answers.length, whole: answers.every((b) => { const r = b.getBoundingClientRect(); return r.top >= s.top && r.bottom <= s.bottom && found(b); }), clear: s.bottom <= under.getBoundingClientRect().top, alone: under.dataset.short === 'true' };
});

/** All she said is read to its end: a long answer that is not stands over her line alone as a page opens, and keeps three lines there, or seven, under a question too (UX.md, rule 10). */
const allRead = async () => { const { lastReply } = await fleet.ok<{ lastReply: { id: number } | null }>('GET', '/api/lysica'); if (lastReply) await fleet.ok('PUT', '/api/state/lysica.seen', { value: lastReply.id }); };

const OPTIONS = [{ id: 'now', label: 'Book it', cost: 'nothing now; 20 euros if nobody comes' }, { id: 'later', label: 'Look for another evening', cost: 'a day of waiting for answers' }, { id: 'no', label: 'Leave it', cost: 'no dinner out' }, { id: 'ask', label: 'Ask the others first', cost: 'an evening of messages' }];
/** A card with so many answers; `hers`: Lysica asks it, and her state names its question. `hours`: until it ends (the one that ends first stands first in the tray). */
const asks = async (answers: number, hers = false, hours = 3) => (await fleet.api<DecisionCard>('POST', '/api/cards', { what: 'Book the table at the corner place for Saturday at eight, for four?', why: 'It is the last free one that evening, and they hold it until noon tomorrow. The other two places you like are full.',
  recommend: 'now', undo: 'They take a cancellation by phone until six on Saturday.', until: new Date(Date.now() + hours * 3_600_000).toISOString(), options: OPTIONS.slice(0, answers) }, hers ? 'supervisor' : 'human')).data;

test('the folded tray\'s answers are whole first: a conversation dragged up gives way by what they lack, down to her line alone, the lowest answer takes a finger, and the height the owner chose is back once it is answered', async ({ browser }) => {
  // `most`: as high as the line between the two goes. `tapped`: as a tap on her line first opens it.
  const ROUNDS: Array<[number, number, 2 | 3 | 4 | 'permission' | 'hers', 'most' | 'tapped']> = [
    [360, 640, 2, 'most'], [360, 640, 'hers', 'tapped'], [360, 640, 3, 'tapped'], [360, 640, 4, 'most'], [360, 640, 'permission', 'most'], [360, 780, 3, 'most'], [390, 844, 3, 'most'], [390, 844, 'permission', 'most'], [390, 844, 2, 'tapped'],
  ];
  let page: Page | null = null, wide = 0, n = 0;
  for (const [width, height, what, at] of ROUNDS) {
    const round = `${width}x${height}, ${what === 'permission' ? 'a permission' : what === 'hers' ? 'a question of hers' : `${what} answers`}, ${at}`;
    if (!page || width !== wide || height !== page.viewportSize()!.height) { await page?.context().close(); page = await phone(browser, { width, height }); wide = width; }
    const high = at === 'most' ? height - 170 - 64 : Math.max(280, Math.round(height * .42));
    await allRead();
    await page.evaluate((h) => localStorage.setItem('fleet.chat.height', JSON.stringify(h)), high);
    await page.reload();
    await expect(page.getByTestId('lys-input')).toBeVisible();
    await expect.poll(() => size(page!), { message: `${round}: as high as the owner left it` }).toBe(high);
    const tray = page.getByTestId('needs-you');
    await expect(tray).toHaveCount(0);
    const card = what === 'permission' ? null : what === 'hers' ? await asks(2, true) : await asks(what);
    if (!card) await fleet.ok('POST', `/api/sessions/${worker}/prompt`, { text: `create file asked-${++n}.txt` });
    await expect(tray).toBeVisible();
    await expect.poll(() => sheet(page!), { message: `${round}: every answer whole in the sheet, which ends over the conversation` }).toMatchObject({ whole: true, clear: true });
    const now = (await sheet(page))!;
    expect(now.answers, round).toBeGreaterThanOrEqual(typeof what === 'number' ? what : 2);
    expect(await size(page), `${round}: it gave way, and no more than to her line`).toBeLessThanOrEqual(high);
    expect(await kept(page), `${round}: what the owner chose is kept`).toBe(high);
    await picture(page, `gives-way-${width}x${height}-${what}-${at}.png`);
    if (what === 4) {
      // Four answers leave a small phone no conversation: her line alone, and a tap on the line between the two leads to her address, where it is the page.
      expect([now.alone, await size(page)], round).toEqual([true, 88]);
      await grip(page).tap();
      await expect(page).toHaveURL(/#\/lysica$/);
      await page.goBack();
      await expect(tray).toBeVisible();
      await expect.poll(() => sheet(page!), { message: `${round}: back at the map` }).toMatchObject({ whole: true, clear: true, alone: true });
    } else if (at === 'most') expect(await size(page), `${round}: it gave way`).toBeLessThan(high);
    if (what === 'hers') {
      // As high as a tap opens it on the shortest phone, her state names her question in one line: two written lines leave Send whole over the foot.
      await expect(page.getByTestId('lys-status')).toContainText('Asks you');
      await page.getByTestId('lys-input').fill('one line of what is written\nand a second line of it');
      await expect(page.getByTestId('lys-send')).toBeInViewport({ ratio: 1 });
      expect(await size(page), round).toBe(high);
      await picture(page, 'two-lines-and-send.png');
      await page.getByTestId('lys-input').fill('');
    }
    // The lowest answer takes a finger: not at once (what just came takes no tap), so it is tried until it did.
    const lowest = what === 'permission' ? tray.getByTestId('quick-approve') : tray.locator('.decision-options .btn').last(), last = OPTIONS[(card?.options.length ?? 1) - 1].id;
    const answered = async () => (card ? (await fleet.ok<DecisionCard>('GET', `/api/cards/${card.id}`)).answer?.option ?? null : (await fleet.state()).sessions.some((s) => s.id === worker && s.pendingPermission) ? null : 'approved');
    await expect(async () => {
      if ((await answered()) === null) await lowest.tap({ timeout: 2_000 }).catch(() => undefined);
      expect(await answered(), `${round}: answered by the tap`).toBe(card ? last : 'approved');
    }).toPass({ timeout: 30_000, intervals: [1_200] });
    await expect(tray).toHaveCount(0);
    await expect.poll(() => size(page!), { message: `${round}: as high as the owner left it, once nothing waits` }).toBe(high);
    expect(await kept(page), round).toBe(high);
    if (!card) await fleet.waitFor((st) => st.sessions.some((s) => s.id === worker && s.state === 'idle'), 60_000, 'the worker is done');
    if (what === 'hers') await fleet.waitFor((st) => st.sessions.some((s) => s.id === her && s.state === 'idle' && !!s.lastMessage?.includes(card!.id)), 60_000, 'what she says to the answer, longer than seven lines');
  }
  await page?.context().close();
});

test('A-25: a long answer of hers that nobody has seen, over her line under a question with four answers, leaves these their room on a small phone, one line of it instead of seven until that is answered, or none; what still has none is the last, and the folded sheet scrolls to it', async ({ browser }) => {
  await says(long('Sixth report'));
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === her && s.state === 'idle' && !!s.lastMessage?.includes('Sixth report')), 60_000, 'her long answer');
  const card = await asks(4);
  // How many are whole there, with nothing over them that takes a tap: ADR-041 (Consequences) names the size that has no room for all.
  for (const [width, height, room, lines] of [[360, 720, 4, 1], [375, 667, 4, 1], [390, 664, 4, 1], [360, 640, 4, 1], [375, 553, 4, 0], [375, 500, 3, 0]]) {
    const page = await phone(browser, { width, height }), answers = page.getByTestId('needs-you').locator('.decision-options .btn'), words = page.getByTestId('lys-said-one');
    await expect(answers).toHaveCount(4);
    await expect(words).toContainText('Sixth report');
    await page.waitForTimeout(1_200); // the conversation gave way
    const whole = await answers.evaluateAll((all) => all.map((b) => { const r = b.getBoundingClientRect(); return [r.top + 3, (r.top + r.bottom) / 2, r.bottom - 3].every((y) => b.contains(document.elementFromPoint(r.left + r.width / 2, y))); }));
    expect(whole, `${width}x${height}: whole from the first on`).toEqual([0, 1, 2, 3].map((k) => k < room));
    const tall = () => words.evaluate((e) => Math.round(e.clientHeight / parseFloat(getComputedStyle(e).lineHeight)));
    expect(await tall(), `${width}x${height}: lines of her words`).toBe(lines);
    await expect(page.getByTestId('chat-mark'), 'where none is drawn, that they are there').toBeVisible({ visible: lines === 0 });
    if (height === 500) {
      await picture(page, 'four-answers-under-a-long-answer.png');
      await answers.last().scrollIntoViewIfNeeded();
      await answers.last().tap();
      await expect.poll(async () => (await fleet.ok<DecisionCard>('GET', `/api/cards/${card.id}`)).answer?.option).toBe('ask');
      await expect.poll(tall, { message: 'and once it is answered they have all of theirs again' }).toBe(7);
    }
    await page.context().close();
  }
  await allRead();
});

test('each question takes the room its own answers lack, for as long as it stands there: once it is answered, the one behind it leaves the conversation more, and with none left it is as high as the owner made it', async ({ browser }) => {
  const page = await phone(browser, { width: 360, height: 640 }), high = 640 - 170 - 64, tray = page.getByTestId('needs-you'), answers = tray.locator('.decision-options .btn');
  await page.evaluate((h) => localStorage.setItem('fleet.chat.height', JSON.stringify(h)), high);
  await page.reload();
  await expect(page.getByTestId('lys-input')).toBeVisible();
  await expect.poll(() => size(page), { message: 'as high as the owner left it' }).toBe(high);
  await expect(tray).toHaveCount(0);
  // The one that ends first stands in the folded sheet: three answers, which leave this phone her line alone. Behind it wait one as large, and one with two.
  const first = await asks(3, false, 1), large = await asks(3, false, 2), second = await asks(2);
  await expect(answers).toHaveCount(3);
  await expect.poll(() => sheet(page), { message: 'three answers, whole over her line alone' }).toMatchObject({ whole: true, clear: true, alone: true });
  expect([await size(page), await kept(page)]).toEqual([88, high]);
  // What she answers meanwhile stands over her line, and still does once the next question, as large, took the first one's place: that one is measured
  // against the owner's height with the conversation never drawn open in between, where her answer would go into it (seen: it was gone).
  const inFront = () => tray.locator('.decision:not(.gone)').first().getAttribute('data-key', { timeout: 1_000 }).catch(() => null);
  const said = page.getByTestId('lys-said'), was = await inFront();
  expect(was).not.toBeNull();
  await says('and the lamps?');
  await expect(said).toContainText('and the lamps?');
  await fleet.ok('POST', `/api/cards/${first.id}/answer`, { option: 'no' });
  await expect.poll(async () => { const now = await inFront(); return now !== null && now !== was; }, { message: 'the next one, as large, stands there' }).toBe(true);
  await expect(said, 'her answer, still over her line').toContainText('and the lamps?');
  await expect.poll(() => sheet(page), { message: 'over her line alone, as the first' }).toMatchObject({ alone: true });
  expect([await size(page), await kept(page)]).toEqual([88, high]);
  await fleet.ok('POST', `/api/cards/${large.id}/answer`, { option: 'no' });
  await expect(answers).toHaveCount(2);
  await expect.poll(() => sheet(page), { message: 'the next one, two answers, whole over a conversation that is open again' }).toMatchObject({ whole: true, clear: true, alone: false });
  const left = await size(page);
  expect([left > 88, left < high, await kept(page)], 'as far back as two answers leave it').toEqual([true, true, high]);
  await picture(page, 'the-next-question-leaves-more.png');
  await fleet.ok('POST', `/api/cards/${second.id}/answer`, { option: 'later' });
  await expect(tray).toHaveCount(0);
  await expect.poll(() => size(page), { message: 'as high as the owner left it, once nothing waits' }).toBe(high);
  expect(await kept(page)).toBe(high);
  await page.context().close();
});

test('a tap on the line between the two presses nothing that the opened conversation lays under the finger: asleep or unable to wake, her switch stays as it was and the button that brings her back is in sight; awake, the conversation opens on what she said', async ({ browser }) => {
  const ROUNDS = [[375, 667, 'asleep'], [360, 700, 'waiting'], [360, 640, 'asleep'], [360, 780, 'waiting'], [390, 844, 'asleep'], [360, 780, 'awake']] as const;
  const reason = 'every account on alpha with headroom is at its session cap; she resumes when a place frees up, or start her afresh';
  for (const [width, height, state] of ROUNDS) {
    const round = `${width}x${height}, ${state}`, page = await phone(browser, { width, height });
    // Every click the page gets, by what it was sent to: the tap's own goes to the line, and to nothing that came under the finger with what the tap opened.
    await page.addInitScript(() => {
      const hits: string[] = [];
      Object.assign(window, { hits });
      window.addEventListener('click', (e) => hits.push((e.target as Element).closest('[data-testid]')?.getAttribute('data-testid') ?? 'the page'), true);
    });
    if (state !== 'awake') await page.route('**/api/lysica', async (route) => {
      const keeper = state === 'asleep' ? { enabled: false, state, reason: null, lastError: null, nextTryAt: null } : { enabled: true, state, reason, lastError: null, nextTryAt: null };
      await route.fulfill({ json: { ...((await (await route.fetch()).json()) as object), session: null, retired: [her], keeper } });
    });
    await page.reload();
    await expect(pane(page), round).toHaveAttribute('data-short', 'true');
    if (state === 'awake') {
      // What she answers now stands over her line, seven lines of it: the tabs come under the finger as the conversation opens.
      await says(`Seven lines over her line. ${'She goes on about the shelves and the lamps. '.repeat(8)}`);
      await expect(page.getByTestId('lys-said'), round).toContainText('Seven lines over her line.');
    }
    // Until the hub has said how she is, the page says that she is waking up (`unknown`): what takes the place of that moves the line once more.
    else await expect(page.getByTestId('lys-waking'), round).toHaveAttribute('data-keeper', state);
    await expect(state === 'awake' ? page.getByTestId('lys-said') : page.getByTestId('lys-waking'), round).toBeVisible();
    await lineStands(page);
    await grip(page).tap();
    await expect(pane(page), `${round}: opened by the one tap`).not.toHaveAttribute('data-short', 'true');
    // The click of that tap comes within a moment of it, where a browser sends one to what lies under the finger by then.
    await page.waitForTimeout(1_200);
    expect(await page.evaluate(() => (window as unknown as { hits: string[] }).hits), `${round}: the tap's click`).toEqual(['chat-grip']);
    if (state === 'awake') {
      await expect(page.getByTestId('lysica-view'), round).toHaveAttribute('data-tab', 'chat');
      await expect(page.getByTestId('lys-thread').getByText('Seven lines over her line.').last(), `${round}: what she said, in the thread`).toBeInViewport();
    } else {
      await expect(page.getByTestId('lys-drive'), round).not.toBeChecked();
      expect((await fleet.ok<{ driveAll: boolean }>('GET', '/api/lysica')).driveAll, `${round}: she drives no worker`).toBe(false);
      // Why she is not there and what brings her back are whole in the opened conversation, with nothing scrolled: who commands and her switch come after.
      for (const id of state === 'asleep' ? ['lys-wake-btn'] : ['lys-keeper-reason', 'lys-wake-btn']) await expect(page.getByTestId(id), `${round}: ${id}`).toBeInViewport({ ratio: 1 });
      await picture(page, `tapped-open-${state}-${width}x${height}.png`);
    }
    // The faked answer about her may still be on its way: its handler would fail the test as the page goes.
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.context().close();
  }
});

test('a second tap from who thinks the first did not count switches nothing on: asleep at 390x844 «drives every worker» comes under the finger as the conversation opens, takes no tap 600 ms later, and is the owner\'s once it stood for 900 ms', async ({ browser }) => {
  const page = await phone(browser, { width: 390, height: 844 });
  await page.addInitScript(() => {
    const hits: string[] = [];
    Object.assign(window, { hits });
    window.addEventListener('click', (e) => hits.push((e.target as Element).closest('[data-testid]')?.getAttribute('data-testid') ?? 'the page'), true);
  });
  await page.route('**/api/lysica', async (route) => {
    await route.fulfill({ json: { ...((await (await route.fetch()).json()) as object), session: null, retired: [her], keeper: { enabled: false, state: 'asleep', reason: null, lastError: null, nextTryAt: null } } });
  });
  await page.clock.install();
  await page.reload();
  await expect(pane(page)).toHaveAttribute('data-short', 'true');
  await expect(page.getByTestId('lys-waking'), 'the hub has said that she sleeps').toHaveAttribute('data-keeper', 'asleep');
  const b = (await grip(page).boundingBox())!, at = [b.x + b.width / 2, b.y + b.height / 2] as const, drive = page.getByTestId('lys-drive');
  const onSwitch = () => page.evaluate(() => (window as unknown as { hits: string[] }).hits.filter((h) => h === 'lys-drive').length);
  const drives = async () => (await fleet.ok<{ driveAll: boolean }>('GET', '/api/lysica')).driveAll;
  // The page's own clock stands still between the taps: on a busy computer they would else be further apart than they are meant to be.
  await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 1000);
  await page.touchscreen.tap(...at);
  await expect(pane(page), 'opened by the first tap').not.toHaveAttribute('data-short', 'true');
  await expect(drive, 'it came, and shows that it takes nothing').toHaveAttribute('aria-disabled', 'true');
  await page.clock.runFor(600);
  await page.touchscreen.tap(...at);
  await expect.poll(onSwitch, { message: 'the second tap, 600 ms after the first, lands on the switch' }).toBe(1);
  await expect(drive).not.toBeChecked();
  expect(await drives(), 'she drives no worker').toBe(false);
  await page.clock.runFor(600);
  await expect(drive, '1.2 s after it came it stands').not.toHaveAttribute('aria-disabled', 'true');
  await page.touchscreen.tap(...at);
  await expect(drive, 'a tap then is the owner\'s').toBeChecked();
  await expect.poll(drives).toBe(true);
  await fleet.ok('POST', '/api/lysica/drive', { drive: false });
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.context().close();
});

test('her line alone under a question that is there already: one tap on the line, or the key that makes it higher, leads to her address where the question leaves no conversation, and chooses no height', async ({ browser }) => {
  await allRead();
  const card = await asks(4), page = await phone(browser, { width: 360, height: 640 }), tray = page.getByTestId('needs-you');
  await expect(tray).toBeVisible();
  await expect.poll(() => sheet(page), { message: 'four answers, whole over her line alone' }).toMatchObject({ whole: true, clear: true, alone: true });
  expect(await kept(page), 'no height was ever chosen in this browser').toBeNull();
  await grip(page).tap();
  await expect(page, 'the first tap').toHaveURL(/#\/lysica$/);
  expect(await kept(page), 'nothing chosen').toBeNull();
  await page.goBack();
  await expect.poll(() => sheet(page), { message: 'back at the map' }).toMatchObject({ whole: true, clear: true, alone: true });
  await grip(page).focus();
  await page.keyboard.press('ArrowUp');
  await expect(page, 'the key').toHaveURL(/#\/lysica$/);
  expect(await kept(page)).toBeNull();
  await page.goBack();
  await expect(tray).toBeVisible();
  await fleet.ok('POST', `/api/cards/${card.id}/answer`, { option: 'no' });
  // Nothing waits, as the page has heard by now: her line alone, as the owner left it, and a tap opens the conversation over the map.
  await expect(tray).toHaveCount(0);
  expect([await size(page), await kept(page)]).toEqual([88, null]);
  await grip(page).tap();
  await expect.poll(() => size(page)).toBe(280);
  await page.context().close();
});

test('a question that comes while the owner writes in a field of the conversation other than her line leaves that field under their words: none of them is a shortcut, and they are there once it is answered', async ({ browser }) => {
  const page = await phone(browser, { width: 360, height: 640 }), tray = page.getByTestId('needs-you'), wish = page.getByTestId('preference-form').locator('input');
  await grip(page).tap();
  await expect.poll(() => size(page)).toBe(280);
  await page.getByTestId('lys-tab-her').tap();
  await page.getByTestId('lys-workers').locator('summary').tap();
  await wish.tap();
  await page.keyboard.type('end what stands');
  // Three answers leave this phone her line alone (the round above): with the owner writing there, it gives way no further than the least that holds a conversation.
  const card = await asks(3);
  await expect(tray.locator('.decision-options .btn')).toHaveCount(3);
  await page.waitForTimeout(1_200);
  await page.keyboard.type(' still, and no new one');
  await expect(wish).toHaveValue('end what stands still, and no new one');
  await expect(wish).toBeFocused();
  await expect(page.locator('.modal'), '«n» opened no dialog').toHaveCount(0);
  expect([await size(page), await kept(page)]).toEqual([280, 280]);
  await picture(page, 'written-under-a-question.png');
  await fleet.ok('POST', `/api/cards/${card.id}/answer`, { option: 'no' });
  await expect(tray).toHaveCount(0);
  await expect(wish).toHaveValue('end what stands still, and no new one');
  await wish.fill('');
  await page.context().close();
});

test('a finger that is not still on the line taps all the same: at 390x844 one that goes 15 px up, across, at a slant or down off the line before it lifts opens the conversation and folds it as a still one does, pressing nothing under the line, and one that goes 40 px drags it', async ({ browser }) => {
  const page = await phone(browser, { width: 390, height: 844 });
  // What a click reaches once the page had its say: one that the line took from what lies under the finger never comes this far.
  await page.addInitScript(() => {
    const reached: string[] = [];
    Object.assign(window, { reached });
    document.addEventListener('click', (e) => reached.push((e.target as Element).closest('[data-testid]')?.getAttribute('data-testid') ?? 'the page'));
  });
  await page.reload();
  await expect(page.getByTestId('lys-input')).toBeVisible();
  await expect(pane(page)).toHaveAttribute('data-short', 'true');
  await lineStands(page);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...touchPoints: Array<{ x: number; y: number }>) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  /** A finger comes down on the line (its middle, or the last pixel of it), goes that far in one move, and lifts. */
  const goes = async (across: number, down: number, from: 'middle' | 'foot' = 'middle') => {
    const b = (await grip(page).boundingBox())!, x = b.x + b.width / 2, y = from === 'middle' ? b.y + b.height / 2 : b.y + b.height - 1;
    await touch('touchStart', { x, y });
    await touch('touchMove', { x: x + across, y: y + down });
    await touch('touchEnd');
  };
  // Fifteen pixels is as far as this browser still sends a click from (measured on an empty page). From the line's foot that is 14 px under it, and the
  // click goes to what lies there (seen here: her line's field, then her name's row, and the line did nothing): it is the line's tap all the same. A still finger is the last, for the measure.
  let open = false;
  for (const [across, down, from] of [[0, -15, 'middle'], [15, 0, 'middle'], [10.6, -10.6, 'middle'], [-10.6, 10.6, 'middle'], [0, 15, 'foot'], [0, 15, 'foot'], [0, 0, 'middle']] as const) {
    await goes(across, down, from);
    open = !open;
    const what = `${across} px across and ${down} down from the line's ${from}: ${open ? 'the conversation opens' : 'it folds to her line'}`;
    if (open) await expect(pane(page), what).not.toHaveAttribute('data-short', 'true');
    else await expect(pane(page), what).toHaveAttribute('data-short', 'true');
  }
  const reached = await page.evaluate(() => (window as unknown as { reached: string[] }).reached);
  expect([...new Set(reached)], 'no click reached anything but the line: what lies under it was not pressed').toEqual(['chat-grip']);
  expect(reached.length, 'the five that lifted on the line reached it, and the two that lifted under it were taken before').toBe(5);
  const high = await size(page);
  expect([high, await kept(page)], 'as high as a tap opens it, and that is the height it keeps').toEqual([354, 354]);
  await goes(0, -40);
  await expect.poll(() => size(page), { message: 'forty pixels are a drag: it is higher by about that' }).toBeGreaterThan(high + 20);
  expect([await size(page) < high + 45, await kept(page)], 'and no higher, and kept').toEqual([true, await size(page)]);
  await cdp.detach();
  await page.context().close();
});

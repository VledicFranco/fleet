// Her words on ended work that a page has from the hub before her conversation is there (A-25, ADR-041; UX.md rule 10): the owner is at them by a tap, by the line between the two or by their own finger,
// and her earlier conversation, slower than that, takes them nowhere else and counts nothing as seen that was not in sight. While she sleeps they lie over nothing that brings her back, in a window as
// low as a phone's too. And under a question folded over her line they leave its answers their room, however many they are, and as they come no tap that was meant for one of these is the line's.
// What has no room there is counted, and a page that comes back moves none of it.
// The hub's answers are made up here, so that one conversation has it all: what she said of ended work comes in real turns in tasks-told.spec.ts.
import { test, expect, type Browser, type Page } from '@playwright/test';
import { TASKS_NOTE, type DecisionCard, type PluginState } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { lineStands, login, picture, turn, waitsForHistory } from '../src/ui.ts';

// It routes requests, which a page the service worker has taken can slip past (README, «Boundary»).
test.use({ serviceWorkers: 'block' });

let fleet: Fleet, her: string;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  await fleet.loggedInAccount('alpha', 'main');
  her = (await fleet.readyLysica()).id;
});
test.afterAll(async () => { await fleet?.stop(); });

interface Size { width: number; height: number }
const PHONE: Size = { width: 390, height: 844 }, ON_ITS_SIDE: Size = { width: 740, height: 360 }, SMALL: Size = { width: 360, height: 640 }, LOWER: Size = { width: 375, height: 553 };
const at = '2026-01-01T09:30:15Z', LOGIN = 'The login page is done, and all of its tests passed.', LONGER = `${LOGIN} It sends the password again, and says so where there is none; nobody has to sign in anew for it, and what they had open stays open.`, SHOP = 'The shop tests did not pass: I look into why, and tell you once I know.', DOCS = `The docs: ${'some words more of what she found. '.repeat(120)}`;
const took = (id: number, prompt: string, sentBy: string) => ({ id, kind: 'hook.UserPromptSubmit', at, sessionId: her, data: { prompt, sentBy } });
const said = (id: number, lastMessage: string) => ({ id, kind: 'hook.Stop', at, sessionId: her, data: { lastMessage } });
const talk = (from: number) => Array.from({ length: 10 }, (_, k) => [took(from + 10 * k, `Question ${from + k}?`, 'human'), said(from + 10 * k + 1, `Answer ${from + k}: ${'so many words that they go on over the width of a phone, '.repeat(4)}`)]).flat();
const note = (id: number) => took(id, `${TASKS_NOTE.begins}\n- task ${id}: ended\n${TASKS_NOTE.ends}`, 'system');
/** Her conversation, which is longer than what the hub greets a page with: that is her newest answer alone, longer than any view, or nothing of it. `since`: whether they talked on after what she said of ended work. */
const conversation = (since: boolean, login: string) => {
  const newest = since ? [took(900, 'And the docs?', 'human'), said(901, DOCS)] : [];
  return { newest, all: [...talk(10), note(200), said(201, login), note(210), said(211, SHOP), ...(since ? talk(300) : []), ...newest] };
};
/** A page of the owner's whose hub says all this. `unread`: which of the two sentences no device has shown. `work`: these instead of the two. `keeper`: she is not there, and why. `told`: the hub says nothing of them until then, and the page's own clock is the
 *  test's to move. `calendar`: a question of a calendar's waits there. `come`: her earlier conversation is there. `seen`: the newest reply this page took for seen. */
async function opens(browser: Browser, viewport: Size, { since, unread, address = '/', login: first = LOGIN, work, keeper, told, calendar }: { since: boolean; unread: 1 | 2; address?: '/' | '/lysica'; login?: string; work?: readonly string[]; keeper?: object; told?: Promise<void>; calendar?: PluginState }) {
  const page = await (await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block', viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })).newPage(), { newest, all } = conversation(since, first);
  let come = () => undefined as void;
  const late = new Promise<void>((r) => { come = r; });
  await page.routeWebSocket('**/ws', (ws) => { ws.connectToServer().onMessage((m) => { const x = JSON.parse(String(m)) as { t: string }; if (x.t !== 'event') ws.send(JSON.stringify(x.t === 'fleet' ? { ...x, events: newest } : x.t === 'plugins' && calendar ? { ...x, plugins: [calendar] } : x)); }); });
  await waitsForHistory(page);
  await page.route('**/api/sessions/*/events*', async (r) => { await late; await r.fulfill({ json: { events: all } }); });
  await page.route('**/api/state', async (r) => { const a = await r.fetch(), { values } = await a.json() as { values: object }; await r.fulfill({ response: a, json: { values: { ...values, 'lysica.seen': unread === 2 ? 150 : 205 } } }); });
  await page.route('**/api/state/lysica.seen', (r) => r.fulfill({ json: { ok: true } }));
  await page.route('**/api/lysica', async (r) => {
    const a = await r.fetch(), last = since ? { id: 901, text: DOCS } : { id: 211, text: SHOP }, both = [{ id: 201, at, text: first, tasks: [1] }, { id: 211, at, text: SHOP, tasks: [2] }].slice(2 - unread);
    await told;
    await r.fulfill({ response: a, json: { ...await a.json() as object, ...(keeper && { session: null, retired: [her], allReported: true, keeper }), lastReply: work ? null : { ...last, at }, endedWork: work?.map((text, k) => ({ id: 160 + k, at, text, tasks: [k + 1] })) ?? both } });
  });
  if (told) await page.clock.install();
  await login(page, fleet);
  if (address !== '/') await page.goto(`${fleet.url}/#${address}`);
  const row = (words: string) => page.getByTestId('lys-her').filter({ hasText: words }), thread = page.getByTestId('lys-thread');
  return {
    page, thread, come: async () => { come(); await expect(thread).toHaveAttribute('data-history', 'loaded'); await expect(thread).toContainText('Question 10?'); await page.waitForTimeout(700); },
    /** How far under the top of the conversation her words begin; and whether they are in sight to their end. */
    under: (words: string) => row(words).evaluate((e) => Math.round(e.getBoundingClientRect().top - e.closest('.lys-thread')!.getBoundingClientRect().top)),
    whole: async (words: string) => await row(words).count() > 0 && row(words).locator('.lys-bubble').evaluate((e) => { const b = e.getBoundingClientRect(), box = e.closest('.lys-thread')!.getBoundingClientRect(); return b.top >= box.top - 1 && b.bottom <= box.bottom + 1; }),
    seen: () => page.evaluate(() => Number(localStorage.getItem('fleet.lysica.seen'))),
  };
}

for (const size of [PHONE, ON_ITS_SIDE]) {
  test(`A-25 AC-6, AC-8: her words on ended work, tapped over the line while her earlier conversation is on its way, are what the owner is at before it comes and after, and only what was in sight there counts as seen (${size.width}x${size.height})`, async ({ browser }) => {
    for (const since of [true, false]) for (const unread of [1, 2] as const) for (const by of ['her words', 'the line between the two']) {
      const what = `${unread} unread, ${since ? 'they talked on since' : 'the newest of all'}, by ${by}`, first = unread === 1 ? SHOP : LOGIN;
      const { page, thread, come, under, whole, seen } = await opens(browser, size, { since, unread });
      await expect(page.getByTestId('lys-said-one').first()).toHaveText(first);
      await lineStands(page);
      if (by === 'her words') await page.getByTestId('lys-said').getByTitle('Open the conversation').tap(); else await page.getByTestId('chat-grip').tap();
      await expect(thread).toBeVisible();
      await page.waitForTimeout(700);
      expect(await whole(first), `${what}: whole as it opens`).toBe(true);
      const was = await under(first), other = await whole(SHOP);
      if (since) expect(was, `${what}: at the top`).toBeLessThan(40);
      await come();
      expect(await whole(first), `${what}: whole after`).toBe(true);
      // With nothing under them that is higher than the view they are at the end of it, where a reader comes to them as well.
      if (since) expect(Math.abs(await under(first) - was), `${what}: px that it moved`).toBeLessThanOrEqual(2);
      expect(await seen(), `${what}: seen`).toBeLessThanOrEqual(other || await whole(SHOP) ? 211 : 201);
      if (since && unread === 2 && by === 'her words') await picture(page, `tapped-${size.width}x${size.height}.png`);
      await page.unrouteAll({ behavior: 'ignoreErrors' }); await page.context().close();
    }
  });

  test(`A-25 AC-6: who reads on among her words on ended work by their own finger keeps the line they are at as her earlier conversation comes in under it, and «New» says nothing of that: it leads to her newest answer (${size.width}x${size.height})`, async ({ browser }) => {
    const { page, thread, come, under } = await opens(browser, size, { since: true, unread: 2, address: '/lysica' });
    await expect(thread).toContainText(SHOP);
    await page.waitForTimeout(700);
    // Their hand on it is what says that somebody is at the page: the first sentence, whole there until now, is seen.
    await thread.dispatchEvent('wheel');
    await page.waitForTimeout(200);
    await thread.evaluate((e) => { e.scrollTop += 40; });
    await page.waitForTimeout(200);
    const was = await under(SHOP);
    await come();
    expect(Math.abs(await under(SHOP) - was), 'px that it moved').toBeLessThanOrEqual(1);
    await page.getByTestId('lys-new').tap();
    await expect.poll(() => under('The docs:'), { message: 'her newest answer from its first line' }).toBeLessThan(40);
    expect(await under('The docs:')).toBeGreaterThanOrEqual(0);
    await page.unrouteAll({ behavior: 'ignoreErrors' }); await page.context().close();
  });
}

test('A-25 AC-6: opened over the map on a small phone, where the conversation is hardly higher than «New», that does not lie over an unread answer before its end was in sight, and leads on from there', async ({ browser }) => {
  const { page, thread, come, under, whole } = await opens(browser, SMALL, { since: true, unread: 2, login: LONGER });
  await come();
  await expect(page.getByTestId('lys-said-one').first()).toHaveText(LONGER);
  await lineStands(page);
  await page.getByTestId('chat-grip').tap();
  await expect(thread).toBeVisible();
  await page.waitForTimeout(700);
  expect([await thread.evaluate((e) => e.clientHeight < 110), await under(LOGIN) < 40, await whole(LOGIN)], 'it opened at the first of it, and has no room for all').toEqual([true, true, false]);
  await expect(page.getByTestId('lys-new')).toHaveCount(0);
  await picture(page, 'small-phone.png');
  await thread.dispatchEvent('wheel');
  await page.getByTestId('lys-her').filter({ hasText: LOGIN }).locator('.lys-bubble').evaluate((e) => { e.scrollIntoView({ block: 'end', behavior: 'instant' }); });
  await page.getByTestId('lys-new').tap();
  await expect.poll(() => whole(SHOP), { message: 'the next one' }).toBe(true);
  await page.unrouteAll({ behavior: 'ignoreErrors' }); await page.context().close();
});

const ASLEEP = { enabled: false, state: 'asleep', reason: null, lastError: null, nextTryAt: null };
const CANNOT = { enabled: true, state: 'waiting', reason: 'every account on alpha with headroom is at its session cap; she resumes when a place frees up, or start her afresh', lastError: 'alpha did not answer in time: the session did not start within 60 s', nextTryAt: null };
/** Each of these from its first row of pixels to its last: how many of them a finger finds it at. Under something else, or out of sight, it has none there. */
const found = (page: Page, what: string) => page.locator(what).evaluateAll((all) => all.map((e) => { const b = e.getBoundingClientRect(), rows = Array.from({ length: Math.floor(b.height) }, (_, k) => b.top + k + .5); return [rows.filter((y) => e.contains(document.elementFromPoint(b.left + b.width / 2, y))).length, rows.length]; }));

test('A-25 AC-6: while she is not there her words on ended work come first in the open conversation and lie over nothing: what brings her back is in sight under them on a phone however low, three long sentences or not, and all the rest is a scroll away', async ({ browser }) => {
  test.setTimeout(300_000);
  for (const [keeper, buttons] of [[CANNOT, ['Try now', 'Start her afresh']], [ASLEEP, ['Wake her']]] as const) for (const address of ['/lysica', '/'] as const) for (const size of [SMALL, LOWER, PHONE, ON_ITS_SIDE]) {
    // On its side a phone has no conversation over the map: her address is where it opens.
    if (address === '/' && size === ON_ITS_SIDE) continue;
    const { page } = await opens(browser, size, { since: false, unread: 2, address, keeper, work: [LONGER, LONGER, LONGER] }), what = `${keeper.state} at ${address}, ${size.width}x${size.height}`, said = page.getByTestId('lys-said');
    await expect(page.getByTestId('lys-said-one'), what).toHaveCount(3);
    await lineStands(page);
    if (address === '/') { await page.getByTestId('chat-grip').tap(); await expect(page.getByTestId('chat-pane')).not.toHaveAttribute('data-short', 'true'); }
    await expect(said, what).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.lys-wake .btn'), what).toHaveText(buttons);
    const free = await found(page, '.lys-wake .btn');
    for (const [k, name] of buttons.entries()) {
      // Opened over the map the conversation is 280 px high or a little more, and why she cannot wake takes half of it: there giving her conversation up is under the first button, a scroll away, as it is without her words.
      if (address === '/lysica' || k === 0) expect(free[k][0], `${what}: «${name}» is whole, with nothing over it, before anything is scrolled: ${free}`).toBeGreaterThanOrEqual(free[k][1] - 1);
    }
    await picture(page, `${keeper.state}-${address === '/' ? 'over-the-map' : 'her-address'}-${size.width}x${size.height}.png`);
    for (const id of ['.lys-wake .btn:last-of-type', '[data-testid="lys-drive"]']) {
      await page.locator(id).evaluate((e) => { e.scrollIntoView({ block: 'nearest', behavior: 'instant' }); });
      const [[there, all]] = await found(page, id);
      expect(there, `${what}: ${id} once it is scrolled to`).toBeGreaterThanOrEqual(all - 1);
    }
    await page.unrouteAll({ behavior: 'ignoreErrors' }); await page.context().close();
  }
});

const OPTIONS = [{ id: 'now', label: 'Book it', cost: 'nothing now; 20 euros if nobody comes' }, { id: 'later', label: 'Look for another evening', cost: 'a day of waiting for answers' }, { id: 'no', label: 'Leave it', cost: 'no dinner out' }, { id: 'ask', label: 'Ask the others first', cost: 'an evening of messages' }];
/** A card with so many answers, which waits folded over her line. */
const asks = (answers: number) => fleet.ok<DecisionCard>('POST', '/api/cards', { what: 'Book the table at the corner place for Saturday at eight, for four?', why: 'It is the last free one that evening, and they hold it until noon tomorrow. The other two places you like are full.', recommend: 'now', undo: 'They take a cancellation by phone until six on Saturday.', options: OPTIONS.slice(0, answers) });
/** A question that is no decision card, with as many answers and the way to its card: Google's, before a calendar is read (plugin-calendar, `askItems`). */
const CALENDAR: PluginState = {
  id: 'calendar', info: { title: 'Calendar', icon: 'calendar', summary: '', multiple: true, place: 'life', fields: [], oauth: true, tools: [] },
  instances: [{ id: 'family', title: 'Family', enabled: true, words: 'kept', health: 'ok', detail: null, at: null, nextAt: null, config: {}, secrets: [] }],
  cards: [{ id: 'day', title: 'Your day', tone: 'needs-you', at, blocks: [{ type: 'list', items: [{ id: 'cal.family.partners', instance: 'family', title: 'Google asks before Fleet may read «Partner projects»', detail: 'Shared by an account outside your organization', tone: 'needs-you', at,
    actions: [{ id: 'allow-once', label: 'Allow once' }, { id: 'allow-resource-always', label: 'Always allow this calendar' }, { id: 'allow-tool-always', label: 'Always allow every calendar' }, { id: 'deny-once', label: 'Do not allow' }] }] }] }],
};
const taken = (id: string, option = 'no') => fleet.ok('POST', `/api/cards/${id}/answer`, { option });
const WORK = ['The login page is done.', 'The shop is done too.', 'The docs are done.', 'The tests are done.', 'The prices are done.', 'The search did not pass.', 'The menu is done.'];

const BUTTONS = '[data-testid="needs-you"] .decision-options .btn';
/** The answers that wait there, from the first on: whether each is whole, with nothing over it. */
const wholes = async (page: Page) => (await found(page, BUTTONS)).map(([there, all]) => there >= all - 3);
/** What is drawn of her words over her line: how many sentences, the count of the others, and how many lines all of that is. Where they are one line the count stands at its end (pane.css, `--rest`), and takes none of its own. */
const drawn = (page: Page) => page.getByTestId('lys-said').evaluate((e) => {
  const there = [...e.querySelectorAll<HTMLElement>('.lys-said-one, .lys-said-more')].filter((x) => x.getBoundingClientRect().height > 0), more = there.filter((x) => x.matches('.lys-said-more'));
  const all = e.querySelector('.lys-said-all')!, end = getComputedStyle(all, '::after'), rest = end.display === 'none' || all.scrollWidth > all.clientWidth ? [] : [...end.content.matchAll(/"([^"]*)"/g)].map((x) => x[1]).join('') || [];
  return { sentences: there.length - more.length, more: more.map((x) => x.textContent).concat(rest), lines: there.reduce((n, x) => n + Math.round(x.getBoundingClientRect().height / parseFloat(getComputedStyle(x).lineHeight)), 0) };
});

test('A-25 AC-6: however many of her words on ended work wait under a question with three answers or more that is no decision card, on a small phone they take three lines over her line, the last of which counts those that have none, and the answers keep the room that three lines leave them', async ({ browser }) => {
  for (const size of [SMALL, { width: 390, height: 664 }, LOWER]) {
    for (const [work, sentences, more] of [[WORK.slice(0, 5), 2, ['and 3 more']], [WORK, 2, ['and 5 more']], [WORK.slice(0, 4), 2, ['and 2 more']], [WORK.slice(0, 3), 3, []], [[LONGER], 1, []]] as const) {
      const { page } = await opens(browser, size, { since: false, unread: 2, work, calendar: CALENDAR }), what = `${work.length} sentences at ${size.width}x${size.height}`, ones = page.getByTestId('lys-said-one');
      await expect(page.locator(BUTTONS)).toHaveCount(4); // the way to its card is an arrow, which the folded sheet has no room for
      await expect(ones, what).toHaveCount(work.length);
      await page.waitForTimeout(1_200); // the conversation gave way
      expect(await wholes(page), `${what}: whole from the first on`).toEqual([true, true, true, true]);
      expect(await drawn(page), `${what}: what stands there`).toEqual({ sentences, more, lines: 3 });
      if (work.length === 5) {
        await picture(page, `five-under-a-calendar-${size.width}x${size.height}.png`);
        // Written in, her line leaves them three lines on any screen up to 720 px high, with a question over them or none.
        await page.getByTestId('lys-input').fill('and the shop');
        for (const height of [size.height, 700]) {
          await page.setViewportSize({ width: size.width, height });
          await expect.poll(() => drawn(page), { message: `${what}, while the owner writes, ${height} px high` }).toEqual({ sentences: 2, more: ['and 3 more'], lines: 3 });
        }
      }
      if (work === WORK && size === SMALL) {
        // Those in sight are seen and go with the one ×; the next then stand there, and no other counted as seen.
        await expect(page.getByTestId('lys-said-close')).not.toHaveAttribute('aria-disabled', 'true');
        await page.getByTestId('lys-said-close').tap();
        await expect(ones).toHaveText(WORK.slice(2));
        expect(await drawn(page)).toEqual({ sentences: 2, more: ['and 3 more'], lines: 3 });
      }
      await page.unrouteAll({ behavior: 'ignoreErrors' }); await page.context().close();
    }
  }
});

test('A-25 AC-6, AC-8: under a decision card that waits folded her words on ended work are one line, the first sentence with a count of the others at its end, however many wait, or none where the answers need that too and the line between the two says that they are there; cut there, or not drawn, a sentence counts as seen once it was opened or closed, and not before; the open conversation gives the card nothing of them', async ({ browser }) => {
  for (const [answers, size, lines] of [[4, SMALL, 1], [4, { width: 390, height: 664 }, 1], [4, LOWER, 0], [3, LOWER, 1]] as const) {
    const card = await asks(answers);
    for (const work of [[LONGER], [LONGER, ...WORK.slice(0, 4)]]) {
      const { page, seen } = await opens(browser, size, { since: false, unread: 2, work }), what = `${answers} answers and ${work.length} sentences at ${size.width}x${size.height}`, ones = page.getByTestId('lys-said-one');
      await expect(page.locator(BUTTONS)).toHaveCount(answers);
      await expect(ones, what).toHaveCount(work.length);
      await page.waitForTimeout(1_200); // the conversation gave way
      expect(await wholes(page), `${what}: whole`).toEqual(OPTIONS.slice(0, answers).map(() => true));
      const mark = page.getByTestId('chat-mark');
      await expect(mark, `${what}: that they are there`).toBeVisible({ visible: lines === 0 });
      if (lines) expect(await drawn(page), `${what}: what stands there`).toEqual({ sentences: 1, more: work.length > 1 ? ['and 4 more'] : [], lines });
      else await expect(page.getByTestId('lys-said'), `${what}: no line of them`).toBeHidden();
      if (work.length > 1) await picture(page, `one-line-under-${answers}-answers-${size.width}x${size.height}.png`);
      // A hand on the page says that somebody is at it.
      await page.getByTestId('lys-said').dispatchEvent('wheel');
      await page.waitForTimeout(600);
      expect(await seen(), `${what}: cut, it is seen by nobody`).toBeLessThan(160);
      if (!lines) await mark.tap({ force: true }); // the finger is the line's, under it
      else if (work.length > 1) {
        await page.getByTestId('lys-said-close').tap();
        await expect(ones, `${what}: closed, it goes, and it alone`).toHaveText(work.slice(1));
        expect(await drawn(page)).toEqual({ sentences: 1, more: ['and 3 more'], lines: 1 });
      } else await page.getByTestId('lys-said').getByTitle('Open the conversation').tap();
      await expect.poll(seen, { message: `${what}: ${lines && work.length > 1 ? 'closed' : 'opened'}, it is seen` }).toBeGreaterThanOrEqual(160);
      await page.unrouteAll({ behavior: 'ignoreErrors' }); await page.context().close();
    }
    await taken(card.id);
  }
  // Where the conversation is open over the map under such a card, that takes nothing from her words: all of them stand there, as they do with nothing waiting.
  const card = await asks(2), { page } = await opens(browser, { width: 390, height: 800 }, { since: false, unread: 2, keeper: ASLEEP, work: [LONGER, LONGER] });
  await expect(page.getByTestId('lys-said-one')).toHaveCount(2);
  await lineStands(page);
  expect((await drawn(page)).sentences, 'over her line alone').toBe(1);
  await page.getByTestId('chat-grip').tap();
  await expect(page.getByTestId('chat-pane')).not.toHaveAttribute('data-short', 'true');
  await expect(page.locator('.tray-sheet:not(.open) .decision-card'), 'the card waits folded over it').toBeVisible();
  const there = await drawn(page);
  expect([there.sentences, there.more, there.lines > 6], `in the open conversation while she sleeps: ${there.lines} lines`).toEqual([2, [], true]);
  await page.unrouteAll({ behavior: 'ignoreErrors' }); await page.context().close();
  await taken(card.id, 'later');
});

test('A-25 AC-6: her words come over the line under a question with four answers just as a finger comes down on the last of them at 360x640: where that stood is the line between the two by then, which takes no tap for half a second, so that nothing is opened, answered or seen', async ({ browser }) => {
  const card = await asks(4);
  for (const work of [[LONGER], [LONGER, LONGER]]) {
    let tell = () => undefined as void;
    const told = new Promise<void>((r) => { tell = r; }), { page, seen } = await opens(browser, SMALL, { since: false, unread: 2, work, told });
    const last = page.locator('[data-testid="needs-you"] .decision-options .btn').last();
    await expect(last).toBeVisible();
    // The page's own clock stands still from here on: on a busy computer the tap would else come later than it is meant to.
    await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 2_000);
    const stood = (await last.boundingBox())!, x = stood.x + stood.width / 2, before = await seen();
    tell();
    await expect(page.getByTestId('lys-said-one')).toHaveCount(work.length);
    const line = await page.evaluate(([across, top, bottom]) => { for (let y = Math.ceil(top); y < bottom; y++) if (document.elementFromPoint(across, y)?.closest('.chat-grip')) return y; return null; }, [x, stood.y, stood.y + stood.height]);
    expect(line, 'where the last answer stood is the line between the two now').not.toBeNull();
    for (const ms of [0, 100, 250]) {
      await page.clock.runFor(ms);
      await page.touchscreen.tap(x, line! + 2);
    }
    expect([new URL(page.url()).hash || '#/', await page.getByTestId('chat-pane').getAttribute('data-short')], 'the map, and her line alone').toEqual(['#/', 'true']);
    expect([await seen(), (await fleet.ok<DecisionCard>('GET', `/api/cards/${card.id}`)).answer ?? null], 'nothing counts as seen that was not, and nothing is answered').toEqual([before, null]);
    await page.clock.runFor(500);
    await page.touchscreen.tap(x, line! + 2);
    await expect(page, 'and then it is the owner\'s own: her address, for four answers leave no conversation over the map').toHaveURL(/#\/lysica$/);
    await page.unrouteAll({ behavior: 'ignoreErrors' }); await page.context().close();
  }
  await taken(card.id);
});

test('A-25 AC-6: under a note below the bar, in a window that leaves her words one line, that is the first of them with a count of the others at its end, a failure among them; where she sleeps, and the open conversation has them over what brings her back, all of them are a scroll away and none is counted', async ({ browser }) => {
  await fleet.ok('POST', '/api/lysica/drive', { drive: true });
  for (const size of [ON_ITS_SIDE, { width: 360, height: 500 }]) for (const writes of [false, true]) {
    const { page, seen } = await opens(browser, size, { since: false, unread: 2 }), what = `${size.width}x${size.height}${writes ? ', while the owner writes' : ''}`;
    await expect(page.locator('.hud-notes > .hud-note'), what).toHaveCount(1);
    await expect(page.getByTestId('lys-said-one'), what).toHaveText([LOGIN, SHOP]);
    if (writes) await page.getByTestId('lys-input').fill('and the shop');
    await lineStands(page);
    expect(await drawn(page), what).toEqual({ sentences: 1, more: ['and 1 more'], lines: 1 });
    await expect(page.getByTestId('lys-said'), what).toBeInViewport({ ratio: 1 });
    if (!writes) await picture(page, `one-line-under-a-note-${size.width}x${size.height}.png`);
    expect(await seen(), `${what}: the one that is counted is seen by nobody`).toBeLessThan(211);
    await page.getByTestId('lys-said-close').tap();
    await expect(page.getByTestId('lys-said-one'), `${what}: closed, the first goes, and the next stands there`).toHaveText([SHOP]);
    expect(await drawn(page), what).toEqual({ sentences: 1, more: [], lines: 1 });
    await page.unrouteAll({ behavior: 'ignoreErrors' }); await page.context().close();
  }
  for (const size of [ON_ITS_SIDE, { width: 360, height: 500 }]) {
    const { page } = await opens(browser, size, { since: false, unread: 2, address: '/lysica', keeper: ASLEEP }), what = `asleep, ${size.width}x${size.height}`, ones = page.getByTestId('lys-said-one');
    await expect(page.locator('.hud-notes > .hud-note'), what).toHaveCount(1);
    await expect(ones, what).toHaveText([LOGIN, SHOP]);
    await lineStands(page);
    const there = await drawn(page);
    expect([there.sentences, there.more], what).toEqual([2, []]);
    const [[free, high]] = await found(page, '.lys-wake .btn');
    expect(free, `${what}: «Wake her» is whole under them, with nothing over it`).toBeGreaterThanOrEqual(high - 1);
    await picture(page, `asleep-under-a-note-${size.width}x${size.height}.png`);
    await page.locator('div.lys-said-text').evaluate((e) => { e.scrollTop = e.scrollHeight; });
    expect(await ones.last().evaluate((e) => { const b = e.getBoundingClientRect(), box = e.closest('.lys-said-text')!.getBoundingClientRect(); return b.bottom <= box.bottom + 1 && b.bottom > box.top + 10; }), `${what}: the end of the last of them, once it is scrolled to`).toBe(true);
    await page.unrouteAll({ behavior: 'ignoreErrors' }); await page.context().close();
  }
  await fleet.ok('POST', '/api/lysica/drive', { drive: false });
});

test('A-25 AC-6, AC-8: a phone that is unlocked again, with a card waiting over words of hers that no device has shown to their end, moves neither while the hub is asked what was seen elsewhere, answers it late or fails once, and takes them away only where another device showed them', async ({ browser }) => {
  const card = await asks(3);
  for (const size of [PHONE, SMALL]) for (const elsewhere of [false, true]) {
    const { page, seen } = await opens(browser, size, { since: false, unread: 2, work: [LONGER, LONGER, LONGER] }), what = `${size.width}x${size.height}`;
    await expect(page.getByTestId('lys-said-one')).toHaveCount(3);
    await expect(page.locator(BUTTONS)).toHaveCount(3);
    await page.waitForTimeout(1_200); // the conversation gave way
    expect(await seen(), `${what}: cut, they are seen by nobody`).toBeLessThan(160);
    await turn(page, true);
    let asked = 0, answer = () => undefined as void;
    const late = new Promise<void>((r) => { answer = r; });
    await page.route('**/api/state', async (r) => { if (++asked === 1) { await r.abort(); return; } await late; await r.fulfill({ json: { values: { 'lysica.seen': elsewhere ? 170 : 150 } } }); });
    // At each frame from here on: where the first answer stands, whether it takes a tap, and how many of her sentences are there.
    await page.evaluate((buttons) => {
      const film: string[] = [], shoot = () => { const b = document.querySelector(buttons)!; film.push(`${Math.round(b.getBoundingClientRect().top)} ${b.getAttribute('aria-disabled') ?? 'takes'} ${document.querySelectorAll('.lys-said-one').length}`); requestAnimationFrame(shoot); };
      Object.assign(window, { film });
      shoot();
    }, BUTTONS);
    const film = () => page.evaluate(() => [...new Set((window as unknown as { film: string[] }).film)]);
    await page.waitForTimeout(200);
    const was = await film();
    expect(was, `${what}: at rest as it was left`).toHaveLength(1);
    await turn(page, false);
    await expect.poll(() => asked, { message: `${what}: asked again after it failed`, timeout: 15_000 }).toBe(2);
    await page.waitForTimeout(800);
    expect(await film(), `${what}: until the hub has answered`).toEqual(was);
    answer();
    if (elsewhere) await expect(page.getByTestId('lys-said'), `${what}: another device showed them`).toHaveCount(0);
    else { await page.waitForTimeout(700); expect(await film(), `${what}: and after`).toEqual(was); }
    await page.unrouteAll({ behavior: 'ignoreErrors' }); await page.context().close();
  }
  await taken(card.id);
});

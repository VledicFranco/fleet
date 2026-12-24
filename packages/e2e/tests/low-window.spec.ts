// A low window (UX.md, the map on a phone): a phone on its side, or two apps on one screen. The count, the line to Lysica and the
// one button share the last line there, and the tray opens over it: nothing of hers takes room from an answer.
import { test, expect, type Browser, type Locator, type Page } from '@playwright/test';
import { Fleet } from '../src/harness.ts';
import { login, swipe } from '../src/ui.ts';

let fleet: Fleet;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  await fleet.loggedInAccount('alpha', 'main');
  await fleet.readyWorker('alpha', 'notes');
  await fleet.readyLysica();
});
test.afterAll(async () => { await fleet?.stop(); });

/** What the notes at the top of the page («Stop driving», «Fleet was updated») lie over. */
const underNotes = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.hud-note')].flatMap((note) => {
  const n = note.getBoundingClientRect();
  return [...document.querySelectorAll('.tray-head > :not(.grow, .sr), .tray button:not(.tray-head), .lys-said, .lys-dock-row, body:not(:has(.panel-over)) .hud, .panel-bar > :not(.panel-notes), .panel-body')].filter((e) => {
    const r = e.getBoundingClientRect();
    return r.width && Math.min(n.right, r.right) - Math.max(n.left, r.left) > .5 && Math.min(n.bottom, r.bottom) - Math.max(n.top, r.top) > .5;
  }).map((e) => e.getAttribute('data-testid') ?? e.className);
}));

/** A page that low with a permission of the worker's in its tray, and what its test asks of it. `answered`: it is refused, and the page closed. */
async function low(browser: Browser) {
  const s = await fleet.session('notes');
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: `create file ${'packages/checkout-and-payments/'.repeat(4)}price.ts` });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.pendingPermission), 60_000, 'it asks');
  const page: Page = await (await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block', viewport: { width: 412, height: 400 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })).newPage();
  await login(page, fleet);
  const tray = page.getByTestId('needs-you'), toggle = page.getByTestId('needs-you-toggle'), list = tray.locator('.tray-list');
  await expect(page.getByTestId('lys-dock').locator('textarea')).toBeVisible();
  /** Which of these a finger does not touch everywhere on it, but for its round corners. */
  const covered = () => page.evaluate(() => ['quick-approve', 'quick-deny', 'lys-dock-open', 'needs-you-toggle'].filter((id) => {
    const e = document.querySelector(`[data-testid="${id}"]`)!, b = e.getBoundingClientRect();
    return ![.15, .5, .85].every((x) => [.15, .5, .85].every((y) => e.contains(document.elementFromPoint(b.x + b.width * x, b.y + b.height * y))));
  }));
  const answers = (at: string) => expect.poll(async () => { await list.evaluate((e) => { e.scrollTop = e.scrollHeight; }); return covered(); }, { message: `the answers at ${at}` }).toEqual([]);
  const refused = async () => {
    await fleet.ok('POST', `/api/sessions/${s.id}/answer`, { choice: 3 });
    await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && !x.pendingPermission), 60_000, 'refused');
  };
  const answered = async () => { await refused(); await page.context().close(); };
  return { page, tray, toggle, answers, refused, answered };
}

test('in a low window, a phone on its side or two apps on one screen, no answer of the opened tray lies under her line, also under seven lines of hers, a long one being written and why she cannot wake; and beside the closed one her line is wide enough to read', async ({ browser }) => {
  const her = await fleet.session('Lysica'), { page, tray, toggle, answers, answered } = await low(browser);
  const across = () => page.evaluate(() => {
    const [count, dock, line, button] = ['[data-testid="needs-you"]', '.lys-dock', '.lys-dock textarea', '.hud-controls'].map((q) => document.querySelector(q)!.getBoundingClientRect());
    return { apart: count.right <= dock.left && dock.right <= button.left, line: Math.round(line.width), rows: Math.round(dock.height) };
  });
  for (const says of [false, true]) {
    if (says) {
      await fleet.ok('POST', `/api/sessions/${her.id}/prompt`, { text: 'one\ntwo\nthree\nfour\nfive\nsix\nseven' });
      await expect(page.getByTestId('lys-dock-last')).toContainText('seven');
    }
    for (const [width, height] of [[412, 400], [360, 340], [345, 330], [425, 380], [480, 360], [568, 320], [640, 360], [844, 390]]) {
      const at = `${width}x${height}${says ? ', under her words' : ''}`;
      await page.setViewportSize({ width, height });
      if (!says) {
        await expect.poll(async () => (await across()).apart, { message: `the count, her line and the button at ${at}` }).toBe(true);
        const { line, rows } = await across();
        expect(line, `her line at ${at}`).toBeGreaterThanOrEqual(80);
        expect(rows, `one row at ${at}`).toBeLessThan(70);
        await page.screenshot({ path: test.info().outputPath(`low-${width}x${height}.png`), animations: 'disabled' });
      }
      await toggle.tap();
      await expect(tray.getByTestId('quick-approve')).toBeAttached();
      if (says) expect(await page.locator('.lys-said-text').evaluate((e) => e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)), `one whole line of hers at ${at}`).toBeCloseTo(1, 1);
      await answers(at);
      await page.screenshot({ path: test.info().outputPath(`low-${width}x${height}-open${says ? '-says' : ''}.png`), animations: 'disabled' });
      await toggle.tap();
    }
  }
  // What the owner has half written stands there in two rows, and scrolls: of the space over and under it only one is in view.
  const line = page.getByTestId('lys-dock').locator('textarea');
  const rows = () => line.evaluate((e) => { const c = getComputedStyle(e); return (e.clientHeight - parseFloat(c.paddingTop)) / parseFloat(c.lineHeight); });
  await line.fill('Tell the shop to wait for the new prices and then to ask me again before anything goes online. '.repeat(4));
  for (const [width, height] of [[360, 330], [412, 330], [568, 320]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(rows, { message: `with the tray closed it has its room at ${width}x${height}` }).toBeGreaterThan(3);
    await toggle.tap();
    await answers(`${width}x${height}, under a long line being written`);
    expect(await rows()).toBeCloseTo(2, 1);
    await page.screenshot({ path: test.info().outputPath(`low-${width}x${height}-open-writes.png`), animations: 'disabled' });
    await toggle.tap();
  }
  await line.fill('');
  await page.getByTestId('lys-dock-dismiss').tap();
  // Why she cannot wake is said whole over the closed tray, and in two lines under the open one.
  const reason = 'every account on alpha with headroom is at its session cap; she resumes when a place frees up, or start her afresh';
  await page.route('**/api/lysica', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ json: { ...((await res.json()) as object), session: null, retired: [her.id], keeper: { enabled: true, state: 'waiting', reason, lastError: null, nextTryAt: null } } });
  });
  await page.reload();
  const why = page.getByTestId('lys-dock-status');
  await expect(why).toHaveText(`Can't wake yet: ${reason}`);
  await expect(page.getByTestId('lys-dock-wake')).toBeVisible();
  for (const [width, height] of [[568, 320], [360, 300], [520, 360]]) {
    const at = `${width}x${height}, while she cannot wake`;
    await page.setViewportSize({ width, height });
    await expect.poll(() => why.evaluate((e) => [e.scrollHeight - e.clientHeight < 2, e.getBoundingClientRect().top >= 0]), { message: `why, whole and on the screen at ${at}` }).toEqual([true, true]);
    await page.screenshot({ path: test.info().outputPath(`low-${width}x${height}-cannot-wake.png`), animations: 'disabled' });
    await toggle.tap();
    await answers(at);
    expect(await why.evaluate((e) => Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight))), `its lines at ${at}`).toBe(2);
    await page.screenshot({ path: test.info().outputPath(`low-${width}x${height}-open-cannot-wake.png`), animations: 'disabled' });
    await toggle.tap();
  }
  await answered();
});

test('in such a window what the owner is writing to her can be read as they write it, with the microphone and Send beside or under it, and her words over it can be closed, also when nothing waits', async ({ browser }) => {
  const her = await fleet.session('Lysica'), { page, tray, refused } = await low(browser), dock = page.getByTestId('lys-dock'), line = dock.locator('textarea');
  await page.route('**/api/lysica', async (route) => { const res = await route.fetch(); await route.fulfill({ json: { ...((await res.json()) as object), gemini: true } }); });
  await page.reload();
  await expect(dock.locator('.lys-mic')).toBeVisible();
  await fleet.ok('POST', `/api/sessions/${her.id}/prompt`, { text: 'one\ntwo\nthree\nfour\nfive\nsix\nand nine' });
  await expect(page.getByTestId('lys-dock-last')).toContainText('and nine', { timeout: 20_000 });
  await line.fill('Tell the shop to wait for');
  for (const waits of [true, false]) {
    if (!waits) { await refused(); await expect(tray).toHaveCount(0); }
    for (const [width, height] of [[412, 400], [345, 330], [360, 330], [412, 300], [480, 360], [481, 360], [568, 320]]) {
      const at = `${width}x${height}${waits ? '' : ', nothing waiting'}`;
      await page.setViewportSize({ width, height });
      await expect.poll(() => line.evaluate((e) => e.getBoundingClientRect().width), { message: `how wide what is written stands at ${at}` }).toBeGreaterThan(100);
      expect(await page.getByTestId('lys-dock-open').isVisible(), `her face beside it at ${at}`).toBe(width > 480);
      for (const id of ['lys-send', 'lys-dock-dismiss']) await expect.poll(() => page.getByTestId(id).evaluate((e) => { const b = e.getBoundingClientRect(); return [.15, .5, .85].every((y) => e.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height * y))); }), { message: `${id} at ${at}` }).toBe(true);
      await page.screenshot({ path: test.info().outputPath(`low-${width}x${height}-writes${waits ? '' : '-calm'}.png`), animations: 'disabled' });
    }
  }
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.context().close();
});

test('in such a window why words to her came back, of two messages for two reasons, leaves the dock on the screen, and every answer of the opened tray clear; what there is no room for scrolls', async ({ browser }) => {
  const { page, toggle, answers, answered } = await low(browser);
  const line = page.getByTestId('lys-input'), why = page.getByTestId('lys-back'), dock = page.getByTestId('lys-dock');
  const STOP = 'A Stop came after this was sent, so nothing was typed: send it again if you still want it', KEYS = 'Keys came into its terminal after this was sent, and it would go in with what they wrote as one: send it again once that is sent or cleared';
  const no: Array<() => Promise<void>> = [];
  await page.route('**/api/sessions/*/prompt', (r) => { const { mark } = r.request().postDataJSON() as { mark: string }, error = no.length % 2 ? KEYS : STOP; no.push(() => r.fulfill({ status: 409, json: { error, mark } })); });
  for (const words of ['and then the docs, word for word as they are written, with every picture and every table', 'and the shop']) { await line.fill(words); await page.getByTestId('lys-send').tap(); }
  await expect.poll(() => no.length).toBe(2);
  for (const say of no) await say();
  await expect(why).toContainText('«and the shop»');
  await expect(page.getByTestId('toast')).toHaveCount(0);
  /** How many of its lines stand there, and whether the rest is a swipe away. */
  const shows = () => why.evaluate((e) => { e.scrollTop = e.scrollHeight; return { lines: e.clientHeight / parseFloat(getComputedStyle(e).lineHeight), end: e.scrollHeight - e.clientHeight - e.scrollTop < 2 }; });
  for (const [width, height] of [[412, 400], [360, 330], [345, 330], [568, 320], [844, 390]]) {
    const at = `${width}x${height}`;
    await page.setViewportSize({ width, height });
    await expect.poll(() => dock.evaluate((e) => e.getBoundingClientRect().top), { message: `the dock's top at ${at}` }).toBeGreaterThanOrEqual(0);
    const closed = await shows();
    expect([closed.lines >= 3, closed.end], `why, over the closed tray at ${at}: ${closed.lines} lines`).toEqual([true, true]);
    await page.screenshot({ path: test.info().outputPath(`low-${at}-why.png`), animations: 'disabled' });
    await toggle.tap();
    await answers(`${at}, under why words are back`);
    const open = await shows();
    expect([open.lines >= 2, open.end], `why, under the open one at ${at}: ${open.lines} lines`).toEqual([true, true]);
    await page.screenshot({ path: test.info().outputPath(`low-${at}-open-why.png`), animations: 'disabled' });
    await toggle.tap();
  }
  await answered();
});

test('while Lysica drives every worker, the note with «Stop driving» lies over nothing that is read or pressed, on a phone upright and on its side, in a very small window and on a wide screen: not over the opened tray\'s count and arrow, her words, her line or, on her page, Send', async ({ browser }) => {
  const her = await fleet.session('Lysica'), { page, tray, toggle, answered } = await low(browser), note = page.getByTestId('lys-drive-warning'), send = page.getByTestId('lys-send'), under = () => underNotes(page);
  const SIZES = [[390, 844], [320, 568], [844, 390], [568, 320], [412, 400], [345, 330], [480, 360], [1440, 900]];
  await fleet.ok('POST', '/api/lysica/drive', { drive: true });
  await fleet.ok('POST', `/api/sessions/${her.id}/prompt`, { text: 'one\ntwo\nthree\nfour\nfive\nsix\nand eight' });
  await expect(page.getByTestId('lys-dock-last')).toContainText('and eight', { timeout: 20_000 });
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await expect(note.getByRole('button')).toBeInViewport({ ratio: 1 });
    for (const open of [false, true]) {
      if ((await toggle.getAttribute('aria-expanded')) !== String(open)) await toggle.locator('b').tap(); // on the count itself: a finger finds it
      await expect(toggle).toHaveAttribute('aria-expanded', String(open));
      await expect.poll(under, { message: `under it at ${width}x${height}, the tray ${open ? 'open' : 'closed'}` }).toEqual([]);
      await page.screenshot({ path: test.info().outputPath(`drives-${width}x${height}${open ? '-open' : ''}.png`), animations: 'disabled' });
    }
  }
  await page.goto(`${fleet.url}/#/lysica`);
  await page.getByTestId('lys-input').fill('and the shop');
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await expect(send, `at ${width}x${height}`).toBeInViewport({ ratio: 1 });
    await expect.poll(under, { message: `under it on her page at ${width}x${height}` }).toEqual([]);
    await page.screenshot({ path: test.info().outputPath(`drives-${width}x${height}-hers.png`), animations: 'disabled' });
  }
  await page.getByTestId('lys-input').fill('');
  // It is pressed where it stands, and the tray under it stays as it is.
  await page.goto(`${fleet.url}/#/`);
  await page.setViewportSize({ width: 844, height: 390 });
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.locator('b').tap();
  await note.getByRole('button').tap();
  await expect(note).toHaveCount(0);
  await expect(tray.getByTestId('quick-approve')).toBeAttached();
  expect((await fleet.ok<{ driveAll: boolean }>('GET', '/api/lysica')).driveAll).toBe(false);
  await answered();
});

test('on a small upright phone too, under «Stop driving» alone and with the note about a new release beside it, what the owner writes to her, Send and why their words came back stay on the screen, with a permission waiting and seven lines of hers over the line; and so does what waits, with why she cannot wake under it', async ({ browser }) => {
  const her = await fleet.session('Lysica'), { page, answered } = await low(browser), line = page.getByTestId('lys-input'), why = page.getByTestId('lys-back');
  const LONG = 'and then the docs, word for word as they are written, with every picture and every table, and once that is done the shop, which waits for the new prices since Monday';
  const REASON = 'Keys came into its terminal after this was sent, and it would go in with what they wrote as one: send it again once that is sent or cleared';
  const off: string[] = [];
  /** What stands off the screen or under a note at each of these sizes. `limit`: up to how high a note may lie over the top of what waits. */
  const look = async (what: string, limit = 0) => {
    for (const [width, height] of [[390, 700], [390, 664], [320, 620], [375, 553], [360, 560], [320, 568], [390, 520], [320, 500], [320, 454]]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(100);
      const past = await page.evaluate(() => {
        const box = (q: string) => document.querySelector(q)?.getBoundingClientRect();
        const all = { sheet: box('.tray'), said: box('.lys-said'), line: box('.lys-dock textarea'), send: box('.lys-send'), why: box('[data-testid="lys-back"]'), status: box('.lys-dock-status'), wake: box('[data-testid="lys-dock-wake"]') };
        return Object.entries(all).flatMap(([name, b]) => (b && (b.top < 0 || b.bottom > innerHeight) ? [`${name} ${Math.round(b.top)} to ${Math.round(b.bottom)}`] : []));
      });
      const over = await underNotes(page);
      if (height > limit && await page.evaluate(() => document.querySelector('.tray')!.getBoundingClientRect().top < document.querySelector('.hud-notes')!.getBoundingClientRect().bottom)) over.push('the top of what waits');
      if (past.length || over.length) off.push(`${width}x${height}, ${what}: off the screen ${past.join(', ') || 'nothing'}; under a note ${over.join(', ') || 'nothing'}`);
      await page.screenshot({ path: test.info().outputPath(`drives-${width}x${height}-${what.replaceAll(/[ ,]+/g, '-')}.png`), animations: 'disabled' });
    }
  };
  await fleet.ok('POST', '/api/lysica/drive', { drive: true });
  await page.route('**/api/sessions/*/prompt', (r) => r.fulfill({ status: 409, json: { mark: (r.request().postDataJSON() as { mark: string }).mark, error: REASON } }));
  for (const notes of [1, 2]) {
    if (notes === 2) {
      // The hub serves another build than this page's from here on.
      await page.routeWebSocket(/\/ws$/, (ws) => {
        const hub = ws.connectToServer();
        ws.onMessage((m) => hub.send(m));
        hub.onMessage((m) => { const said = JSON.parse(String(m)) as { hub?: { web?: string } }; if (said.hub?.web) said.hub.web = '0'.repeat(12); ws.send(JSON.stringify(said)); });
      });
      await page.reload();
    }
    await expect(page.locator('.hud-notes > .hud-note')).toHaveCount(notes);
    await fleet.ok('POST', `/api/sessions/${her.id}/prompt`, { text: `one\ntwo\nthree\nfour\nfive\nsix\nand note ${notes}` });
    await expect(page.getByTestId('lys-dock-last')).toContainText(`and note ${notes}`, { timeout: 20_000 });
    for (const writes of ['one line', 'a long message', 'words that came back']) {
      await line.fill(writes === 'one line' ? 'and the shop' : LONG);
      if (writes === 'words that came back') {
        await page.setViewportSize({ width: 390, height: 844 }); // where Send can be tapped, whatever a small one does to it
        await page.getByTestId('lys-send').tap();
        await expect(why).toContainText('Keys came into its terminal');
      }
      // The limit that UX.md states: with both and words that are back there, the name on what waits stands under the second one.
      await look(`${notes === 1 ? 'one note' : 'both'}, ${writes}`, notes === 2 && writes === 'words that came back' ? 490 : 0);
    }
  }
  // Why she cannot wake is long: on such a screen four lines of it stand there, and the rest is a swipe away.
  const reason = 'every account on the-kitchen-computer with headroom is at its session cap; she resumes when a place frees up, or start her afresh', wakes = page.getByTestId('lys-dock-status');
  await page.route('**/api/lysica', async (route) => { const res = await route.fetch(); await route.fulfill({ json: { ...((await res.json()) as object), session: null, retired: [her.id], keeper: { enabled: true, state: 'waiting', reason, lastError: null, nextTryAt: null } } }); });
  await page.reload();
  await expect(wakes).toHaveText(`Can't wake yet: ${reason}`);
  await expect(page.locator('.hud-notes > .hud-note')).toHaveCount(2);
  await look('both, why she cannot wake');
  expect(off).toEqual([]);
  expect(await wakes.evaluate((e) => { e.scrollTop = e.scrollHeight; return [Math.floor(e.clientHeight / parseFloat(getComputedStyle(e).lineHeight)), e.scrollHeight - e.clientHeight - e.scrollTop < 2]; }), 'its lines there, and its end in sight').toEqual([4, true]);
  await fleet.ok('POST', '/api/lysica/drive', { drive: false });
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await answered();
});

test('in a low window no wider than an upright phone, what Lysica asks has the whole width of her page, and the line to her with Send is a swipe away', async ({ browser }) => {
  const her = await fleet.session('Lysica'), { page, answered } = await low(browser), here = page.getByTestId('asked-here');
  const { id } = await fleet.ok<{ id: string }>('POST', '/api/cards', {
    what: 'Book the table at the corner place for Saturday at eight, for four?', why: 'It is the last free one that evening, and they hold it until noon tomorrow.', recommend: 'now', undo: 'They take a cancellation by phone until six on Saturday.',
    options: [{ id: 'now', label: 'Book it', cost: 'nothing now; 20 euros if nobody comes' }, { id: 'later', label: 'Look for another evening', cost: 'a day of waiting for answers' }], sessionId: her.id,
  });
  await page.goto(`${fleet.url}/#/lysica`);
  for (const [width, height] of [[422, 390], [345, 330]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => here.evaluate((e) => Math.round(innerWidth - e.getBoundingClientRect().width)), { message: `what is left beside it at ${width}x${height}` }).toBeLessThan(40);
    await page.screenshot({ path: test.info().outputPath(`low-${width}x${height}-asks.png`), animations: 'disabled' });
    await swipe(page, here, -250);
    await expect.poll(() => page.getByTestId('lys-thread').evaluate((e) => e.clientHeight), { message: `the conversation at ${width}x${height}` }).toBeGreaterThan(80);
    await expect(async () => { await swipe(page, page.locator('.panel-body'), -250); await expect(page.getByTestId('lys-send')).toBeInViewport({ ratio: 1, timeout: 200 }); }).toPass({ timeout: 10_000, intervals: [50] });
  }
  await fleet.ok('POST', `/api/cards/${id}/answer`, { option: 'later' });
  await answered();
});

test('H-10 AC-1: in such a window a rule that is offered is named beside her line, and its words and answers are reached in the opened tray and on her page, also with why words to her came back under that line', async ({ browser }) => {
  // A card of hers about a worker she may end, answered by the owner: from that comes the offer.
  const { id } = await fleet.session('notes');
  await fleet.ok('POST', `/api/sessions/${id}/grant`, { grant: 'drive' });
  const asked = await fleet.api('POST', '/api/cards', {
    what: 'End the worker notes?', why: 'It has done nothing since yesterday.', recommend: 'end', undo: 'Start it again from its page.',
    options: [{ id: 'end', label: 'End it', cost: 'nothing' }, { id: 'keep', label: 'Leave it', cost: 'its memory' }],
    act: { kind: 'session.stop', option: 'end', session: id }, rule: { idleHours: 12, perDay: 5, days: 30 },
  }, 'supervisor');
  expect(asked).toMatchObject({ status: 200, data: { rule: 'offered' } });
  const page = await (await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block', viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })).newPage();
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/lysica`);
  const here = page.getByTestId('asked-here'), tray = page.getByTestId('needs-you'), toggle = page.getByTestId('needs-you-toggle'), why = page.getByTestId('lys-back');
  const yes = here.getByTestId('card-option-end');
  await expect(yes).not.toHaveAttribute('aria-disabled', 'true');
  await yes.scrollIntoViewIfNeeded();
  await yes.tap();
  /** Which of the offer's buttons a finger does not touch everywhere on it, but for its round corners, and whether the first and the last line of its words come into sight, each once what a finger can scroll was. */
  const reached = (at: Locator) => at.getByTestId('decision-rule').evaluate((e) => {
    const bring = (t: Element, edge: 'top' | 'bottom') => {
      for (let up: Element | null = t; up; up = up.parentElement) if (/auto|scroll/.test(getComputedStyle(up).overflowY)) up.scrollTop += up === t ? (edge === 'top' ? -t.scrollHeight : t.scrollHeight) : t.getBoundingClientRect()[edge] - up.getBoundingClientRect()[edge];
      return t.getBoundingClientRect();
    };
    const covered = [...e.querySelectorAll('.decision-options .btn')].filter((t) => {
      const r = bring(t, 'bottom');
      return ![.15, .5, .85].every((x) => [.15, .5, .85].every((y) => t.contains(document.elementFromPoint(r.x + r.width * x, r.y + r.height * y))));
    }).map((t) => t.textContent);
    const words = e.querySelector('.decision-what')!, half = parseFloat(getComputedStyle(words).lineHeight) / 2;
    const ends = (['top', 'bottom'] as const).map((edge) => { const r = bring(words, edge); return e.contains(document.elementFromPoint(r.x + 8, edge === 'top' ? r.y + half : r.bottom - half)); });
    return { covered, ends };
  });
  const ALL = { covered: [], ends: [true, true] };
  await expect(here.getByTestId('decision-rule')).toContainText('Without asking you, end any worker');
  await page.route('**/api/sessions/*/prompt', (r) => r.fulfill({ status: 409, json: { mark: (r.request().postDataJSON() as { mark: string }).mark, error: 'Keys came into its terminal after this was sent, and it would go in with what they wrote as one: send it again once that is sent or cleared' } }));
  for (const back of [false, true]) {
    if (back) {
      await page.getByTestId('lys-input').fill('and then the docs, word for word as they are written, with every picture and every table');
      await page.getByTestId('lys-send').tap();
      await expect(why).toContainText('Keys came into its terminal');
      await expect(page.getByTestId('toast')).toHaveCount(0);
    }
    for (const [width, height] of [[412, 400], [345, 330], [568, 320], [844, 390]]) {
      const at = `${width}x${height}${back ? ', under why words are back' : ''}`;
      await page.setViewportSize({ width, height });
      await expect.poll(() => reached(here), { message: `on her page at ${at}` }).toEqual(ALL);
      await page.screenshot({ path: test.info().outputPath(`low-${width}x${height}-rule-hers${back ? '-why' : ''}.png`), animations: 'disabled' });
    }
  }
  // The same page on the canvas: why they are back stands in the dock now, until they are taken out.
  await page.goto(`${fleet.url}/#/`);
  for (const back of [true, false]) {
    if (back) await expect(why).toContainText('Keys came into its terminal'); else { await page.getByTestId('lys-input').fill(''); await expect(why).toHaveCount(0); }
    for (const [width, height] of [[412, 400], [345, 330], [568, 320], [844, 390]]) {
      const at = `${width}x${height}${back ? ', under why words are back' : ''}`;
      await page.setViewportSize({ width, height });
      await expect(toggle.locator('.tray-rule')).toBeInViewport({ ratio: 1 });
      await expect.poll(() => page.evaluate(() => {
        const [head, dock, button] = ['[data-testid="needs-you"]', '.lys-dock', '.hud-controls'].map((q) => document.querySelector(q)!.getBoundingClientRect());
        return [head.right <= dock.left, dock.right <= button.left, dock.top >= 0];
      }), { message: `the rule's name, her line and the button at ${at}` }).toEqual([true, true, true]);
      await page.screenshot({ path: test.info().outputPath(`low-${width}x${height}-rule${back ? '-why' : ''}.png`), animations: 'disabled' });
      await toggle.tap();
      await expect.poll(() => reached(tray), { message: `in the opened tray at ${at}` }).toEqual(ALL);
      await page.screenshot({ path: test.info().outputPath(`low-${width}x${height}-open-rule${back ? '-why' : ''}.png`), animations: 'disabled' });
      await toggle.tap();
    }
  }
  await page.context().close();
});

test('on a phone on its side a worker\'s name is whole in her list, with its state beside or under it', async ({ browser }) => {
  await fleet.readyWorker('alpha', 'orders of the garden shop');
  const page = await (await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block', viewport: { width: 932, height: 430 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })).newPage();
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/lysica`);
  const row = page.locator('.lys-worker').filter({ hasText: 'orders of the garden shop' });
  await row.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('low-932x430-her-workers.png'), animations: 'disabled' });
  expect(await row.locator('.ellipsis').evaluate((e) => e.scrollWidth - e.clientWidth), 'what is cut of it').toBeLessThanOrEqual(0);
  await page.context().close();
});

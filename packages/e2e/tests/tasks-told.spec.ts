// What the owner sees of work that ended (A-25, ADR-041), on a phone and on a desk, pages of one Fleet: solved and not solved on the map in two shapes, what Lysica said of it over her line
// alone and in her open conversation, each of two and whatever she answered since, and once for all of their devices; a sentence that a decision card folds to one line is seen on none. She is told in turns of her own that wait out the real times (30 s,
// 15 s), about six minutes in all, so it is a file of its own. The hub's half: supervisor.spec.ts.
import { test, expect, type Browser, type Page } from '@playwright/test';
import crypto from 'node:crypto';
import { EVENTS_NOTE, type DecisionCard, type EndedWork, type TaskInfo } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { login, picture, turn } from '../src/ui.ts';

test.describe.configure({ mode: 'serial' });

interface Size { width: number; height: number }
const PHONE: Size = { width: 390, height: 844 }, DESK: Size = { width: 1440, height: 900 }, LOW: Size = { width: 844, height: 390 };
/** Phones on which the opened conversation has little more than a hundred pixels. */
const SMALL: readonly Size[] = [{ width: 390, height: 664 }, { width: 360, height: 640 }];
/** What she says to each note on ended work, the first of them first. The third takes more lines than two of them have, the fourth more than one. */
const SAYS = ['The login page is done. The shop tests did not pass: I look into why.', 'The prices page is done.',
  `The stock page did not pass its check: ${'it counts what was sold a second time, and what came back not at all; '.repeat(5)}I try it again with the numbers of last week.`,
  'The invoices page is done, and all of its tests passed. What you had written there in the old form is in the new one as well, line by line.'];
/** Her answer to the permission she is refused half-way: the newest one somebody asked for, so it stands over her line behind what she said of ended work, for as long as no page had it in sight. */
const REFUSED = /^Permission denied for deeper/;
const key = crypto.randomBytes(32);
let f: Fleet, her: string, solved: number, failed: number;

const saw = async () => Number((await f.ok<{ values: Record<string, unknown> }>('GET', '/api/state')).values['lysica.seen'] ?? 0);
const lastReply = async () => (await f.ok<{ lastReply: { id: number } | null }>('GET', '/api/lysica')).lastReply?.id ?? 0;
const endedWork = async () => (await f.ok<{ endedWork: EndedWork[] }>('GET', '/api/lysica')).endedWork;
const unseen = async () => (await f.ok<{ tasks: TaskInfo[] }>('GET', '/api/tasks?unseen=1')).tasks.map((t) => t.id).sort((a, b) => a - b);
/** What she said to so many notes on ended work, none of it seen. */
const says = async (n: number) => { await expect.poll(async () => (await endedWork()).length, { timeout: 90_000, message: `what she says of ${n}` }).toBe(n); return endedWork(); };
const open = async (browser: Browser, viewport: Size): Promise<Page> => {
  const page = await (await browser.newContext({ viewport })).newPage();
  await login(page, f);
  return page;
};
/** A look of this test's and not of the owner's: the hub is not told what it showed. */
const look = async (browser: Browser, viewport: Size): Promise<Page> => {
  const page = await (await browser.newContext({ viewport })).newPage();
  await page.route('**/api/state/lysica.seen', (r) => r.abort());
  await login(page, f);
  return page;
};
const over = (page: Page) => page.getByTestId('lys-said'), ones = (page: Page) => over(page).getByTestId('lys-said-one');
const whole = (page: Page) => over(page).getByTitle('Open the conversation');
/** How much of her words in the open conversation is in sight, from their first line and to their last: 0 when nothing is, 1 when all of it. */
const inSight = (page: Page, words: string) => page.getByTestId('lys-her').filter({ hasText: words }).last().locator('.lys-bubble').evaluate((e) => {
  const b = e.getBoundingClientRect(), box = e.closest('.lys-thread')!.getBoundingClientRect();
  return Math.max(0, Math.min(b.bottom, box.bottom) - Math.max(b.top, box.top)) / b.height;
});
const reads = (page: Page, words: string) => expect.poll(() => inSight(page, words), { message: words }).toBeGreaterThan(0.95);
/** Her words are there: in sight by themselves, or where «New» leads. */
const leadsTo = async (page: Page, words: string) => {
  await expect.poll(async () => await inSight(page, words) > 0.2 || await page.getByTestId('lys-new').isVisible(), { message: `${words}, or the way there` }).toBe(true);
  if (await inSight(page, words) <= 0.2) await page.getByTestId('lys-new').click();
  await expect.poll(() => inSight(page, words), { message: words }).toBeGreaterThan(0.2);
};
/** From now on, at each frame the page draws: whether anything of hers stands over the line, and how high the conversation is. */
const films = (page: Page) => page.evaluate(() => {
  const film: string[] = [], shoot = () => { film.push(`${document.querySelectorAll('[data-testid="lys-said"]').length} ${document.querySelector('.lys-thread')?.clientHeight}`); requestAnimationFrame(shoot); };
  Object.assign(window, { film });
  shoot();
});
const filmed = async (page: Page) => (await page.evaluate(() => [...new Set((window as unknown as { film: string[] }).film)])).map((x) => x.split(' ').map(Number));
/** The lines of the shape a card is drawn in, and whether it is filled: what is left of it in grey. */
const shapeOf = (page: Page, objective: string) => page.getByTestId('task-card').filter({ hasText: objective }).locator('.mc-near .tone').last().evaluate((e) => [[...e.querySelectorAll('path')].map((p) => p.getAttribute('d')).join(' '), e.querySelectorAll('.tone-fill').length]);

test.beforeAll(async () => {
  test.setTimeout(240_000);
  f = await Fleet.start({ nodes: ['alpha'], nodeEnv: { FAKE_CLAUDE_ANSWERS: JSON.stringify({ ...Object.fromEntries(SAYS.map((words, k) => [`(note ${k + 1} on tasks)`, words])), 'how the week went': 'It went well.' }) } });
  await f.loggedInAccount('alpha', 'main');
  her = (await f.readyLysica()).id;
  await f.ok('PUT', '/api/vault/webhook.ci', { value: `whsec_${key.toString('base64')}`, agents: false });
  // They talked before, for longer than a desk shows of it, and the owner has read that: a page there moves on as she says more.
  await f.ok('POST', `/api/sessions/${her}/prompt`, { text: 'Say how the week went, I mean all of its days. '.repeat(50) });
  await expect.poll(lastReply, { timeout: 60_000 }).toBeGreaterThan(0);
  await f.ok('PUT', '/api/state/lysica.seen', { value: await lastReply() });
  // The owner is writing to her until both ended, however slow this computer is: so it is one note.
  const writes = setInterval(() => void f.ok('POST', '/api/lysica/writing').catch(() => {}), 2000);
  try {
    solved = await f.taskOfHers('alpha', 'login-page', 'create file LOGIN.md', 'LOGIN.md');
    failed = await f.taskOfHers('alpha', 'shop-tests', 'say what the shop tests say', 'TESTS.md');
  } finally { clearInterval(writes); }
});
test.afterAll(async () => { await f?.stop(); });

test('A-25 AC-5, AC-8: work that ended keeps its card on the map, solved and not solved in two shapes and nothing asked of the owner; a page on a desk nobody is at takes nothing of it for seen', async ({ browser }) => {
  test.setTimeout(180_000);
  const page = await open(browser, DESK), card = (id: number) => page.locator(`[data-testid="task-card"][data-status="${id === solved ? 'solved' : 'residual'}"]`);
  // Its worker is stopped within 30 s: until then it is on the worker's card.
  await expect(card(solved)).toContainText('create file LOGIN.md', { timeout: 60_000 });
  await expect(card(failed)).toContainText('say what the shop tests say', { timeout: 60_000 });
  await expect(card(solved)).toContainText('solved');
  await expect(card(failed)).toContainText('ended unsolved');
  const [a, b] = [await shapeOf(page, 'LOGIN.md'), await shapeOf(page, 'shop tests')];
  expect(a[0]).not.toBe(b[0]);
  expect([a[1], b[1]], 'neither is filled: filled asks for the owner').toEqual([0, 0]);
  await expect(page.getByTestId('decision-task')).toHaveCount(0);
  await expect(page.getByTestId('count-needs-you')).toHaveCount(0);
  await expect(page.getByTestId('count-broken')).toHaveCount(0);
  const [{ id }] = await says(1);
  await reads(page, SAYS[0]);
  await expect(over(page), 'it is in its place in the conversation, and is not said twice').toHaveCount(0);
  await picture(page, 'ended-desk.png');
  expect([await saw() < id, await unseen()], 'nobody touched it').toEqual([true, [solved, failed].sort((x, y) => x - y)]);

  // The owner's phone, with that page still open on the desk. To it the failed one never had a worker (its computer could not start one): no session's page tells of it.
  const phone = await (await browser.newContext({ viewport: PHONE })).newPage();
  await phone.route('**/api/tasks?*', async (r) => {
    const answer = await r.fetch(), { tasks } = await answer.json() as { tasks: TaskInfo[] };
    await r.fulfill({ response: answer, json: { tasks: tasks.map((t) => (t.id === failed ? { ...t, sessionId: null } : t)) } });
  });
  await login(phone, f);
  await expect(ones(phone)).toHaveText([SAYS[0]]);
  await expect(phone.locator('[data-testid="task-card"][data-status="residual"]'), 'with the card it is about').toHaveCount(1);
  await picture(phone, 'ended-phone.png');
  await expect.poll(saw).toBe(id);
  await expect.poll(unseen).toEqual([]);
  await expect(phone.getByTestId('task-card'), 'seen, it goes only as they next look elsewhere').toHaveCount(2);
  await phone.getByTestId('task-card').filter({ hasText: 'shop tests' }).getByTestId('card-open').click();
  await expect(phone).toHaveURL(new RegExp(`#/list/${failed}$`));
  await expect(phone.getByTestId('task-row')).toHaveText([/say what the shop tests say.*ended unsolved/]);
  await expect(phone.getByTestId('task-row')).toBeInViewport();
  await phone.goto(`${f.url}/#/`);
  await phone.getByTestId('lys-said-close').click();
  await phone.reload();
  await expect(phone.getByTestId('lys-input')).toBeVisible();
  await expect(phone.getByTestId('map-lysica')).toBeAttached();
  await expect(phone.getByTestId('task-card')).toHaveCount(0);
  await expect(over(phone)).toHaveCount(0);
  await phone.context().close();

  // Back at the desk: that page was open all the time, and asks as it is looked at again.
  await turn(page, true);
  await turn(page, false);
  await expect(page.getByTestId('task-card')).toHaveCount(0);
  await expect(over(page)).toHaveCount(0);
  await page.context().close();
});

test('A-25 AC-6, AC-7, AC-8: her words on work that ended stand over her line as Fleet is opened on a phone, whatever she answered to an event from outside since; under a dialog nothing counts as seen', async ({ browser }) => {
  test.setTimeout(300_000);
  // The owner left it open with a dialog over it: what comes is under that.
  const under = await open(browser, PHONE);
  await expect(under.getByTestId('lys-input')).toBeVisible();
  await under.locator('body').press('n');
  await expect(under.getByRole('dialog')).toBeVisible();
  await f.taskOfHers('alpha', 'prices', 'create file PRICES.md', 'PRICES.md');
  const [first] = await says(1);
  // Something from outside comes, and she answers Fleet's note on it.
  const outside = JSON.stringify({ type: 'build.failed', timestamp: '2026-01-01T00:00:00Z', summary: 'a build failed', data: {} }), t = String(Math.floor(Date.now() / 1000));
  const v1 = crypto.createHmac('sha256', key).update(`msg_1.${t}.${outside}`).digest('base64');
  expect((await fetch(`${f.url}/api/webhooks/ci`, { method: 'POST', body: outside, headers: { 'content-type': 'application/json', 'webhook-id': 'msg_1', 'webhook-timestamp': t, 'webhook-signature': `v1,${v1}` } })).status).toBe(200);
  await expect.poll(async () => (await f.notesTaken(her, EVENTS_NOTE.begins)).length, { timeout: 90_000, message: 'the note on the event' }).toBe(1);
  const [note] = await f.notesTaken(her, EVENTS_NOTE.begins);
  await expect.poll(async () => await lastReply() > note.id, { message: 'her answer to it' }).toBe(true);
  expect(await saw(), 'the dialog was over it all the while').toBeLessThan(first.id);
  await under.context().close();
  const one = await look(browser, PHONE);
  await expect(ones(one), 'and it does not take it away').toHaveText([SAYS[1]]);
  await expect(ones(one)).toBeInViewport();
  await one.context().close();
});

test('A-25 AC-6: on a phone however low the opened conversation has her unread words in sight, whole and once, as it is opened and as more comes; on the desk nothing comes and goes over her line', async ({ browser }) => {
  test.setTimeout(300_000);
  const small = await Promise.all(SMALL.map((s) => look(browser, s))), desk = await look(browser, DESK);
  for (const page of small) {
    await expect(ones(page)).toHaveText([SAYS[1]]);
    await whole(page).click();
    await expect(page.getByTestId('chat-pane')).not.toHaveAttribute('data-short', 'true');
    await reads(page, SAYS[1]);
    await expect(over(page), 'it is said once').toHaveCount(0);
  }
  for (const page of [...small, desk]) await films(page);
  await f.taskOfHers('alpha', 'stock', 'say what is in stock', 'STOCK.md');
  await says(2);
  for (const page of [...small, desk]) {
    await leadsTo(page, SAYS[2]);
    const film = await filmed(page);
    expect([film.some(([strips]) => strips > 0), Math.min(...film.map(([, high]) => high)) > 60], `${page.viewportSize()!.height}: over the line at any moment, and room to read: ${film.join(' | ')}`).toEqual([false, true]);
    await picture(page, `came-${page.viewportSize()!.width}.png`);
    await page.context().close();
  }
  // Both of them, opened from her line alone: at the first, and «New» leads to the other where that has no room beside it.
  for (const size of SMALL) {
    const page = await look(browser, size);
    await expect(ones(page)).toHaveCount(2);
    await whole(page).click();
    await reads(page, SAYS[1]);
    await expect(over(page)).toHaveCount(0);
    await leadsTo(page, SAYS[2]);
    await picture(page, `two-open-${size.width}.png`);
    await page.context().close();
  }
  expect((await endedWork()).length, 'nothing of it was seen').toBe(2);
});

test('A-25 AC-6: a reply stands over the line in as many lines as it has room for; × closes it also where only a line of it shows; while she waits for a permission its answers are there and the page stays', async ({ browser }) => {
  test.setTimeout(180_000);
  for (const [size, most] of [[PHONE, 3], [LOW, 1]] as const) {
    const page = await look(browser, size);
    await expect(ones(page)).toHaveText([SAYS[1], SAYS[2]]);
    const lines = await ones(page).evaluateAll((all) => all.map((e) => [Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)), e.scrollHeight > e.clientHeight + 2]));
    expect(lines, 'two of them share its lines').toEqual([[1, false], [most, true]]);
    await expect(over(page)).not.toContainText('outside event');
    await picture(page, `two-${size.width}.png`);
    await page.context().close();
  }
  // Words of the owner's in the line leave one line of it in a window this low.
  const low = await look(browser, LOW);
  await low.getByTestId('lys-input').fill('and the docs?');
  for (const words of [SAYS[1], SAYS[2]]) {
    await expect(ones(low).first()).toHaveText(words);
    await low.getByTestId('lys-said-close').click();
  }
  await expect(over(low)).toHaveCount(0);
  await low.context().close();

  // She asks to write a file whose name fills the page.
  await f.ok('POST', `/api/sessions/${her}/prompt`, { text: `create file ${'deeper/'.repeat(60)}hers.txt` });
  await f.waitFor((st) => st.sessions.some((s) => s.id === her && s.pendingPermission), 60_000, 'her permission');
  for (const size of [{ width: 360, height: 640 }, { width: 375, height: 553 }]) {
    const page = await look(browser, size), broke: string[] = [];
    page.on('pageerror', (e) => broke.push(e.message));
    await page.goto(`${f.url}/#/lysica`);
    await expect(page.getByTestId('lys-allow')).toBeInViewport();
    await page.waitForTimeout(2500);
    await expect(page.getByTestId('lys-allow')).toBeInViewport();
    await expect(over(page)).toHaveCount(0);
    expect(broke).toEqual([]);
    await picture(page, `asks-${size.height}.png`);
    await page.context().close();
  }
  const before = await lastReply();
  await f.ok('POST', `/api/sessions/${her}/answer`, { choice: 3 });
  await expect.poll(lastReply, { message: 'her answer to that' }).toBeGreaterThan(before);
});

test('A-25 AC-8: words cut over her line are given to the next device as well, until they were read to their end; then they stand on none', async ({ browser }) => {
  const [short, long] = await says(2), phone = await open(browser, PHONE);
  await expect(ones(phone)).toHaveText([SAYS[1], SAYS[2], REFUSED]);
  await expect.poll(saw).toBe(short.id);
  await phone.context().close();
  const next = await open(browser, PHONE);
  await expect(ones(next), 'the one that was whole is not there again').toHaveText([SAYS[2], REFUSED]);
  await whole(next).click();
  await leadsTo(next, SAYS[2]);
  await next.getByTestId('lys-thread').hover();
  await expect(async () => { await next.mouse.wheel(0, 60); expect(await saw()).toBeGreaterThanOrEqual(long.id); }).toPass({ timeout: 30_000 });
  await next.context().close();
  const desk = await open(browser, DESK);
  await expect(desk.getByTestId('lys-input')).toBeVisible();
  await expect(desk.getByTestId('map-lysica')).toBeAttached();
  await desk.setViewportSize(PHONE);
  // Her line is there with all the page knows: it asked the hub for her words by then.
  await expect.poll(() => desk.evaluate(() => performance.getEntriesByType('resource').filter((r) => /\/api\/(lysica|sessions\/[^/]+\/events|tasks)(\?|$)/.test(r.name)).length)).toBeGreaterThanOrEqual(3);
  // What stands over it is her answer to the permission refused above, which no page has had in sight to its end: none of her words on ended work, now or a moment later.
  for (const moment of [0, 1500]) { await desk.waitForTimeout(moment); await expect(ones(desk)).toHaveText([REFUSED]); }
  await expect(desk.getByTestId('task-card')).toHaveCount(0);
  await desk.context().close();
});

test('A-25 AC-8: her sentence on ended work that a waiting decision card folds to one line counts as seen on none of two pages that stand open, and the next has it too; once the card is answered it stands whole and was seen, and no page opened after that has it', async ({ browser }) => {
  test.setTimeout(240_000);
  await f.ok('PUT', '/api/state/lysica.seen', { value: await lastReply() });
  const invoices = await f.taskOfHers('alpha', 'invoices', 'create file INVOICES.md', 'INVOICES.md'), [{ id }] = await says(1);
  const card = await f.ok<DecisionCard>('POST', '/api/cards', { what: 'Send the first invoices tonight?', why: 'They are due tomorrow.', recommend: 'yes', undo: 'A corrected invoice can follow.', options: [{ id: 'yes', label: 'Send them', cost: 'nothing' }, { id: 'no', label: 'Leave them', cost: 'a day' }] });
  const lines = (page: Page) => ones(page).evaluate((e) => [Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)), e.scrollHeight > e.clientHeight + 2]);
  const pages = [await open(browser, SMALL[1]), await open(browser, SMALL[0])];
  const folded = async (page: Page, what: string) => {
    await expect(page.getByTestId('needs-you').getByTestId('decision-card')).toBeVisible();
    await expect(ones(page), what).toHaveText([SAYS[3]]);
    await expect.poll(() => lines(page), { message: `${what}: one line, and cut` }).toEqual([1, true]);
    await over(page).dispatchEvent('wheel'); // a hand on it: somebody is at this page
  };
  for (const [k, page] of pages.entries()) await folded(page, `page ${k + 1}`);
  await pages[0].waitForTimeout(2_000);
  expect([await saw() < id, await unseen()], 'folded on both, it was seen on neither').toEqual([true, [invoices]]);
  pages.push(await open(browser, SMALL[0]));
  await folded(pages[2], 'the next page, with both still open');
  await picture(pages[2], 'folded-under-a-card.png');
  await pages[2].waitForTimeout(2_000);
  expect([await saw() < id, await unseen()], 'nor on the next').toEqual([true, [invoices]]);
  await f.ok('POST', `/api/cards/${card.id}/answer`, { option: 'no' });
  for (const page of pages) await expect.poll(async () => { const [n, cut] = await lines(page); return Number(n) > 1 && !cut; }, { message: 'the card is answered: whole' }).toBe(true);
  await expect.poll(saw).toBe(id);
  await expect.poll(unseen).toEqual([]);
  for (const page of pages) await page.context().close();
  const after = await open(browser, SMALL[0]);
  await expect(after.getByTestId('lys-input')).toBeVisible();
  await expect(after.getByTestId('map-lysica')).toBeAttached();
  for (const moment of [0, 1500]) { await after.waitForTimeout(moment); await expect(over(after)).toHaveCount(0); }
  await after.context().close();
});

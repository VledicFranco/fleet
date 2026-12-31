// The owner's objectives on the map (H-13): each open one is a card that names its domain, tied to what works on it and to what it is part of; whatever is written on
// one is there within a second; opened, it shows its whole timeline, and a task that ends while it is open. The first look gives way to the sessions, the zone's name
// brings it near and the counts never go to one. What its words say: web, workstreams/*.test.ts.
import { test, expect, type Browser, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import type { SessionInfo } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { atRest, login, picture } from '../src/ui.ts';

const DESK = { width: 1440, height: 900 }, PHONE = { width: 390, height: 844 }, SIDE = { width: 740, height: 360 };
let fleet: Fleet;
let move: number, mover: number, prices: number;
/** The worker of the task that is linked to «Find a mover». */
let worker: SessionInfo;

const open = async (more: object): Promise<number> => (await fleet.ok<{ id: number }>('POST', '/api/workstreams', { done: 'it is done', ...more })).id;
const update = (id: number, more: object) => fleet.ok('POST', `/api/workstreams/${id}`, more);
const entry = (id: number, more: object) => fleet.ok('POST', `/api/workstreams/${id}/entries`, more);
const file = async (objective: string, folder: string): Promise<number> => {
  const cwd = path.join(fleet.root('alpha'), folder);
  fs.mkdirSync(cwd, { recursive: true });
  return (await fleet.ok<{ task: { id: number } }>('POST', '/api/tasks', { objective, output: 'a list', nodeId: await fleet.nodeId('alpha'), cwd, done: { kind: 'owner' } })).task.id;
};

test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  await fleet.loggedInAccount('alpha', 'mine');
  fs.writeFileSync(path.join(fleet.dir, 'hub', 'domains.json'), JSON.stringify({ domains: [{ id: 'home', name: 'Home', folders: [{ path: path.join(fleet.root('alpha'), 'house') }] }, { id: 'bakery', name: 'The bakery' }] }));
  await fleet.stopHub();
  await fleet.startHub();
  await fleet.waitFor((s) => s.nodes.every((n) => n.online), 60_000, 'the computer back');
  move = await open({ objective: 'Move house', domain: 'home' });
  await update(move, { next: 'Pack the books' });
  mover = await open({ objective: 'Find a mover', domain: 'home', parent: move, waits: { kind: 'person', what: 'the second mover to call' } });
  prices = await open({ objective: 'Spring price list', domain: 'bakery' });
  await open({ objective: 'Buy stamps', todo: 'owner' });
  const task = await file('ask three movers', 'house'), name = `task-${task}`;
  await entry(mover, { kind: 'task_started', text: 'A worker asks three movers', task });
  await fleet.waitFor((s) => s.sessions.some((x) => x.name === name && (x.gate === 'trust' || x.state === 'idle')), 60_000, 'its worker');
  if ((await fleet.session(name)).gate === 'trust') await fleet.ok('POST', `/api/sessions/${(await fleet.session(name)).id}/trust`);
  // It has done its part and waits for the owner's word: the task goes on, and the worker is there, for as long as the tests need them.
  await expect.poll(async () => (await fleet.ok<{ status: string }>('GET', `/api/tasks/${task}`)).status).toBe('suspended');
  worker = await fleet.session(name);
});
test.afterAll(async () => { await fleet?.stop(); });
test.describe.configure({ mode: 'serial' });

const card = (page: Page, id: number) => page.locator(`[data-testid="objective-card"][data-workstream="${id}"]`);
const ties = (page: Page) => page.getByTestId('tie').evaluateAll((all) => all.map((e) => `${(e as HTMLElement).dataset.from} ${(e as HTMLElement).dataset.to}`).sort());
async function map(browser: Browser, size: { width: number; height: number }): Promise<Page> {
  const phone = size === PHONE, page = await (await browser.newContext({ viewport: size, reducedMotion: 'reduce', ...(phone ? { hasTouch: true, isMobile: true } : {}) })).newPage();
  await login(page, fleet);
  await expect(page.getByTestId('objective-card')).toHaveCount(3);
  return page;
}

for (const size of [DESK, PHONE]) {
  test(`H-13 AC-1, AC-3 at ${size.width}x${size.height}: every open objective is a card that names its domain and what it is part of; a look at one ties it to the worker on it and to its parent, and at rest no line is drawn`, async ({ browser }) => {
    const page = await map(browser, size);
    for (const [id, says] of [[move, /^Move house: quiet\. Home\. Next: Pack the books\. Open$/], [mover, new RegExp(`^Find a mover: \\w+\\. Home\\. part of Move house\\. ${worker.name} at work\\. Waits for the second mover to call\\. Open$`)], [prices, /^Spring price list: quiet\. The bakery\. No next step yet\. Open$/]] as const) {
      await expect(card(page, id).getByTestId('card-open')).toHaveAttribute('aria-label', says);
      await expect(card(page, id), 'in the first look').toBeInViewport({ ratio: 0.5 });
    }
    await expect(page.getByText('Buy stamps'), 'a to-do is not on the map').toHaveCount(0);
    expect(await ties(page), 'at rest').toEqual([]);
    await picture(page, 'map.png');
    const look = async (id: number) => {
      if (size === DESK) return card(page, id).getByTestId('card-open').hover();
      await card(page, id).getByTestId('card-open').tap();
      await page.getByTestId('back-to-fleet').tap();
      await expect(page.getByTestId('panel')).toHaveCount(0);
    };
    await look(mover);
    await expect.poll(() => ties(page)).toEqual([`s:${worker.id} w:${mover}`, `w:${mover} w:${move}`].sort());
    await picture(page, 'part.png');
    await look(move);
    await expect.poll(() => ties(page), 'from the other end too').toEqual([`w:${mover} w:${move}`]);
    if (size === DESK) {
      const was = await atRest(page);
      await card(page, move).getByTestId('card-open').click();
      await expect(page.getByTestId('objective-parts')).toContainText('Find a mover');
      await page.goBack();
      await expect(page.getByTestId('panel')).toHaveCount(0);
      expect(await atRest(page), 'the map is where it was').toBe(was);
    }
    await page.context().close();
  });
}

test('H-13 AC-2: whatever is written on an objective, or changes with a task, is on the map within a second, each kind of change by itself', async ({ browser }) => {
  const page = await map(browser, DESK), took: Record<string, number[]> = {};
  /** How long after it was asked for a change shows: `what` has (or, `gone`, no longer has) `words`. */
  const times = async (kind: string, what: string, words: string, change: () => Promise<unknown>, gone = false) => {
    const has = ([what, words, gone]: readonly [string, string, boolean]) => [...document.querySelectorAll(what)].some((e) => e.outerHTML.includes(words)) !== gone && Date.now();
    expect(await page.evaluate(has, [what, words, gone] as const), `${kind}: not there before`).toBe(false);
    const shows = page.waitForFunction(has, [what, words, gone] as const, { polling: 'raf', timeout: 10_000 }), from = Date.now();
    await change();
    (took[kind] ??= []).push(Number(await (await shows).jsonValue()) - from);
  };
  for (let k = 0; k < 3; k++) {
    let id = 0, filed = 0;
    await times('opened', '[data-testid="objective-card"]', `Paint room ${k}`, async () => { id = await open({ objective: `Paint room ${k}` }); });
    const it = `[data-testid="objective-card"][data-workstream="${id}"]`;
    await times('next', it, 'Next: Buy the paint', () => update(id, { next: 'Buy the paint' }));
    await times('waits', it, 'Waits for the ladder', () => update(id, { waits: { kind: 'person', what: 'the ladder' } }));
    await times('parent', it, 'part of Move house', () => update(id, { parent: move }));
    await times('domain', it, 'The bakery', () => update(id, { domain: 'bakery' }));
    await times('closed', it, '', () => fleet.ok('POST', `/api/workstreams/${id}/close`, { lesson: 'Two coats are always enough.' }), true);
    await times('taken up again', it, '', () => fleet.ok('POST', `/api/workstreams/${id}/reopen`, {}));
    await times('task filed', '.mc-task, [data-testid="task-card"]', `measure room ${k}`, async () => { filed = await file(`measure room ${k}`, `room-${k}`); });
    await entry(id, { kind: 'task_started', text: 'A worker measures it', task: filed });
    // One the owner cancels is no news to them: it leaves the map.
    await times('task canceled', '.mc-task, [data-testid="task-card"]', `measure room ${k}`, () => fleet.ok('POST', `/api/tasks/${filed}/cancel`), true);
    await fleet.ok('POST', `/api/workstreams/${id}/close`, { lesson: 'Two coats are always enough.' });
  }
  const middle = Object.fromEntries(Object.entries(took).map(([kind, all]) => [kind, [...all].sort((a, b) => a - b)[1]]));
  console.log(`H-13 AC-2, the middle of three, in ms: ${JSON.stringify(middle)}`);
  expect(Object.keys(middle)).toHaveLength(9);
  for (const [kind, ms] of Object.entries(middle)) expect(ms, `${kind}: ${took[kind]}`).toBeLessThan(1000);
  await page.context().close();
});

test('H-13: on a phone on its side, where no name could be read with the objectives in it, the first look is the very one there is without them', async ({ browser }) => {
  const look = async (none: boolean) => {
    const page = await (await browser.newContext({ viewport: SIDE, reducedMotion: 'reduce', serviceWorkers: 'block', hasTouch: true, isMobile: true })).newPage();
    if (none) await page.route('**/api/workstreams?*', (r) => r.fulfill({ json: { workstreams: [], total: 0 } }));
    await login(page, fleet);
    await expect(page.getByTestId(`session-card-${worker.name}`)).toBeInViewport({ ratio: .99 });
    await expect(page.getByTestId('objective-card')).toHaveCount(none ? 0 : 3);
    return page;
  };
  const now = await look(false), without = await look(true);
  await expect.poll(async () => { const [a, b] = [await atRest(now), await atRest(without)]; return a === b ? 'the same' : `${a} with them, ${b} without`; }).toBe('the same');
  await picture(now, 'side.png');
  for (const page of [now, without]) await page.context().close();
});

test('H-13: the name of their zone opens no page, for there is none of all of them: it brings them near', async ({ browser }) => {
  const page = await map(browser, DESK), wide = async () => (await card(page, move).boundingBox())!.width, before = await wide();
  await page.getByTestId('zone-objectives').locator('.zone-title').click();
  await expect.poll(wide).toBeGreaterThan(before * 1.1);
  for (const id of [move, mover, prices]) await expect(card(page, id)).toBeInViewport({ ratio: .99 });
  await expect(page.getByTestId('panel')).toHaveCount(0);
  await page.context().close();
});

test('H-13: the count of what works goes to the session at work, however often it is pressed, and never to its objective, which turns as well', async ({ browser }) => {
  await fleet.ok('POST', `/api/sessions/${worker.id}/prompt`, { text: 'sleep 600000' });
  const page = await map(browser, DESK), count = page.getByTestId('count-working'), first = await atRest(page);
  await expect(card(page, mover).getByTestId('card-open')).toHaveAttribute('aria-label', /^Find a mover: working\./);
  await expect(count).toContainText('1');
  await count.click();
  await expect.poll(() => atRest(page)).not.toBe(first);
  const there = await atRest(page);
  await expect(page.getByTestId(`session-card-${worker.name}`)).toBeInViewport({ ratio: .99 });
  await count.click();
  expect(await atRest(page), 'there is one, and it is there already').toBe(there);
  await page.context().close();
  await fleet.ok('POST', `/api/sessions/${worker.id}/interrupt`);
  await expect.poll(async () => (await fleet.session(worker.name)).state).toBe('idle');
});

test('H-13 AC-4: a tap opens an objective on a phone: what is next, what it waits for and all that happened, with somebody else\'s words marked; a linked task that ends meanwhile appears, and Back closes it', async ({ browser }) => {
  const page = await map(browser, PHONE);
  await entry(mover, { kind: 'note', text: `Dear customer, https://pay.example/${'x'.repeat(300)}`, outside: true });
  await update(mover, { next: 'Compare the prices', waits: { kind: 'person', what: 'the second mover to call' } });
  await card(page, mover).getByTestId('card-open').tap();
  const panel = page.getByTestId('objective-panel'), lines = page.getByTestId('objective-entry');
  await expect(panel.getByTestId('objective-name')).toHaveText('Find a mover');
  await expect(panel.getByTestId('objective-parent')).toHaveText('Move house');
  await expect(panel.getByTestId('objective-next')).toContainText('Compare the prices');
  await expect(panel.getByTestId('objective-waits')).toContainText('Waits for the second mover to call');
  await expect(panel.getByTestId('objective-work')).toContainText(worker.name);
  await expect.poll(() => lines.evaluateAll((all) => all.map((e) => [e.dataset.kind, e.dataset.outside ?? '']))).toEqual([['plan', ''], ['note', 'true'], ['task_started', ''], ['plan', '']]);
  await expect(lines.nth(1)).toContainText("Somebody else's words");
  await expect(lines.nth(1).locator('a'), 'an address in them is no link').toHaveCount(0);
  expect(await page.evaluate(() => [...document.querySelectorAll('[data-testid="panel"], [data-testid="panel"] *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).length), 'nothing is wider than the screen').toBe(0);
  await picture(page, 'opened.png');
  await fleet.ok('POST', `/api/tasks/${worker.name.replace('task-', '')}/cancel`);
  await expect(lines.first()).toHaveAttribute('data-kind', 'task_finished');
  await expect(lines.first()).toContainText('Canceled');
  await expect(panel.getByTestId('objective-work')).toHaveCount(0);
  await page.goBack();
  await expect(panel).toHaveCount(0);
  await expect(card(page, mover)).toBeVisible();
  await page.context().close();
});

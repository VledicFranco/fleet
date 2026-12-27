// The owner's week (H-12): a page kept visible for a known time and then hidden is counted by the hub to within a second, once
// for two pages, also when the hub was away meanwhile, and all of it is there after the hub restarts; a question of Claude
// Code's counts as asked and answered; and the canvas says this week's numbers beside last week's in one line, on a phone too,
// clear of the canvas's «React Flow» mark.
import { test, expect, type Page } from '@playwright/test';
import type { Measured } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { login, openPanel, turn } from '../src/ui.ts';

// It routes requests, which a page the service worker has taken can slip past (README, «Boundary»).
test.use({ serviceWorkers: 'block' });

let fleet: Fleet;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  await fleet.loggedInAccount('alpha', 'main');
  await fleet.readyWorker('alpha', 'builder');
});
test.afterAll(async () => { await fleet?.stop(); });
test.describe.configure({ mode: 'serial' });

const read = () => fleet.ok<Measured>('GET', '/api/measure');
/** This week's and last week's together: a run can begin on Sunday night. */
const total = async () => { const { week, before } = await read(); return week.seconds + before.seconds; };
/**
 * The owner's hand on the page. Says when the page first heard of it, which is where it counts from: a clock read once
 * the calls are back is late by as long as they took, on a busy computer more than half a second.
 */
const touch = async (page: Page): Promise<number> => {
  await page.evaluate(() => { Object.assign(window, { touchedAt: new Promise((r) => window.addEventListener('pointermove', () => r(Date.now()), { capture: true, once: true })) }); });
  await page.mouse.move(300, 300);
  await page.mouse.move(310, 300);
  return page.evaluate(() => (window as unknown as { touchedAt: Promise<number> }).touchedAt);
};

test('H-12 AC-1 AC-2: a page looked at for a known time and then hidden is in the hub\'s total within a second, by page, and hidden it counts no more', async ({ page }) => {
  await login(page, fleet);
  await page.waitForTimeout(2000);
  expect(await total(), 'nobody touched it yet').toBe(0);
  const from = await touch(page);
  await page.waitForTimeout(4000);
  await openPanel(page, 'accounts');
  await page.waitForTimeout(3000);
  const looked = (await turn(page, true) - from) / 1000;
  await expect.poll(async () => Math.abs(await total() - looked)).toBeLessThanOrEqual(1);
  const { week, before } = await read();
  for (const [name, least] of [['fleet', 3], ['accounts', 2]] as const) expect((week.pages[name] ?? 0) + (before.pages[name] ?? 0), name).toBeGreaterThanOrEqual(least);
  const was = await total();
  await page.waitForTimeout(17_000); // longer than it takes a page to say what it has
  expect(await total()).toBe(was);
});

test('H-12 AC-5: two pages looked at in the same minute count it once', async ({ context }) => {
  const was = await total();
  const [a, b] = [await context.newPage(), await context.newPage()];
  for (const p of [a, b]) await login(p, fleet);
  const from = await touch(a);
  await touch(b);
  await a.waitForTimeout(6000);
  const told = [a, b].map((p) => p.waitForResponse((r) => r.url().endsWith('/api/measure') && r.request().method() === 'POST'));
  await turn(a, true);
  const looked = (await turn(b, true) - from) / 1000;
  await Promise.all(told); // both reports are in: counted twice, it would show
  expect(Math.abs(await total() - was - looked)).toBeLessThanOrEqual(1);
});

test('H-12 AC-4 AC-2: while the hub is away the page keeps counting and says all of it once it is back, and a restart loses nothing', async ({ page }) => {
  const was = await read(), before = await total();
  await login(page, fleet);
  const from = await touch(page);
  await page.waitForTimeout(1000);
  await fleet.stopHub();
  await page.waitForTimeout(5000);
  const looked = (await turn(page, true) - from) / 1000;
  await fleet.startHub();
  expect(await total()).toBeGreaterThanOrEqual(before);
  await expect.poll(async () => Math.abs(await total() - before - looked)).toBeLessThanOrEqual(1);
  expect((await read()).week.from >= was.week.from).toBe(true);
});

test('H-12 AC-6 AC-2: a question of Claude Code\'s that reached the owner is a card asked, and their answer a card answered', async () => {
  await fleet.waitFor((s) => s.nodes[0].online && s.sessions.some((x) => x.name === 'builder' && x.state === 'idle'), 60_000, 'builder back after the restart');
  const { week: was } = await read();
  const { id } = await fleet.session('builder');
  await fleet.ok('POST', `/api/sessions/${id}/prompt`, { text: 'create file measured.txt' });
  await fleet.waitFor((s) => s.sessions.some((x) => x.id === id && x.pendingPermission), 60_000, 'a permission');
  await expect.poll(async () => (await read()).week.asked).toBe(was.asked + 1);
  expect((await read()).week.answered).toBe(was.answered);
  await fleet.ok('POST', `/api/sessions/${id}/answer`, { choice: 1 });
  await fleet.waitFor((s) => s.sessions.some((x) => x.id === id && x.state === 'idle'), 60_000, 'builder idle');
  await expect.poll(async () => (await read()).week.answered).toBe(was.answered + 1);
  expect((await read()).week.asked).toBe(was.asked + 1);
});

test('H-12 AC-3: the canvas says this week\'s numbers beside last week\'s in one line, whole and clear of her conversation, also on a phone', async ({ page }) => {
  await login(page, fleet);
  const line = page.getByTestId('week'), { week, before } = await read();
  await expect(line.getByTestId('week-asked')).toHaveText(`${week.asked} (${before.asked}) asked`);
  await expect(line.getByTestId('week-answered')).toHaveText(`${week.answered} (${before.answered}) answered`);
  // Weeks as full as one gets.
  const full = { ...week, seconds: 35_940, asked: 138, answered: 127, acts: 512, uncarded: 423 };
  await page.route('**/api/measure', (r) => (r.request().method() === 'GET' ? r.fulfill({ json: { week: full, before: full } }) : r.continue()));
  await page.reload();
  // `whole`: the canvas has the width for every word. Beside her conversation it has less than the window (ADR-039): on a small
  // laptop and a tablet the line says what a phone's says, and is neither cut nor set in letters too small to read.
  for (const [width, height, whole] of [[1440, 900, true], [1001, 700, false], [800, 1100, false], [390, 844, false], [360, 780, false], [844, 390, true]] as const) {
    await page.setViewportSize({ width, height });
    // The line fits itself as the window's size changes, which the page hears of with its next frame.
    await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
    await expect(line.getByTestId('week-looked')).toHaveText(/^9h 59m \((last )?9h 59m\)/, { useInnerText: true });
    expect.soft(await line.getByTestId('week-acts').innerText(), `${width}x${height}`).toBe(whole ? '423 (423) commander acts, no card' : '423 (423) no card');
    if (whole && width > 1000) expect.soft(await line.innerText(), 'whole where there is room').toContain('(last 9h 59m)');
    // `reached`: a mouse on the line reads its figures in words, also right over her conversation: only a finger finds the line that is dragged by in more than it shows.
    const at = await line.evaluate((e) => {
      const b = e.getBoundingClientRect(), dock = document.querySelector('.chat-pane')!.getBoundingClientRect();
      const mark = document.querySelector('.react-flow__attribution a')!, m = mark.getBoundingClientRect(), over = (r: DOMRect) => m.left < r.right && m.right > r.left && m.top < r.bottom && m.bottom > r.top;
      return { cut: e.scrollWidth - e.clientWidth, small: parseFloat(getComputedStyle(e).fontSize) < 9, lines: new Set([...e.children].map((c) => c.getBoundingClientRect()).filter((r) => r.width).map((r) => Math.round(r.top))).size, reached: e.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)), inside: b.left >= 0 && b.right <= innerWidth && b.bottom <= innerHeight, clear: b.right <= dock.left + 0.5 || b.bottom <= dock.top + 0.5,
        mark: (mark as HTMLElement).innerText, markSeen: m.left >= -1 && m.bottom <= innerHeight + 1 && mark.checkVisibility(), overMark: over(b) || over(dock) };
    });
    expect.soft(at, `${width}x${height}`).toEqual({ cut: 0, small: false, lines: 1, reached: true, inside: true, clear: true, mark: 'React Flow', markSeen: true, overMark: false });
  }
  await openPanel(page, 'list');
  await expect(line).toHaveCount(0);
});

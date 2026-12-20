// The measure (roadmap B-3): the line above the map shows the owner's time on Fleet's pages, the cards asked of them and
// the acts done without asking, and each moves for its own reason only.
import { test, expect } from '@playwright/test';
import { Fleet, humanWindowPassed } from '../src/harness.ts';
import { login } from '../src/ui.ts';

interface Week { week: string; since: string; seconds: number; cards: number; acts: number }
let fleet: Fleet;
let worker = '';
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  await fleet.loggedInAccount('alpha', 'main');
  worker = (await fleet.readyWorker('alpha', 'builder')).id;
});
test.afterAll(async () => { await fleet?.stop(); });
test.describe.configure({ mode: 'serial' });

const week = async (): Promise<Week> => {
  const m = await fleet.ok<{ thisWeek: string; weeks: Week[] }>('GET', '/api/measure');
  return m.weeks.find((w) => w.week === m.thisWeek)!;
};

test('an approval is one card, and an act of Lysica\'s is an act, not a card', async ({ page }) => {
  await login(page, fleet);
  await expect(page.getByTestId('measure-this-week')).toContainText("on Fleet's pages");
  await expect(page.getByTestId('measure-last-week')).toContainText('no data');
  const before = await week();

  await fleet.ok('POST', `/api/sessions/${worker}/prompt`, { text: 'create file measured.txt' });
  await page.getByTestId('quick-approve').click();
  await expect(page.getByTestId('quick-approve')).toHaveCount(0);
  await expect.poll(async () => (await week()).cards).toBe(before.cards + 1);
  expect((await week()).acts).toBe(before.acts);

  await fleet.ok('POST', `/api/sessions/${worker}/grant`, { grant: 'drive' });
  await fleet.waitFor((s) => s.sessions.some((x) => x.id === worker && x.state === 'idle'), 15_000, 'builder idle');
  await humanWindowPassed();
  expect((await fleet.api('POST', `/api/sessions/${worker}/prompt`, { text: 'say hello' }, 'supervisor')).status).toBe(200);
  await expect.poll(async () => (await week()).acts).toBe(before.acts + 1);
  expect((await week()).cards).toBe(before.cards + 1);

  // The page reads it again when it is opened; what it does not see is one tap away.
  await page.reload();
  await expect(page.getByTestId('measure-cards')).toHaveText(String(before.cards + 1));
  await expect(page.getByTestId('measure-acts')).toHaveText(String(before.acts + 1));
  await page.getByTestId('measure').locator('summary').click();
  await expect(page.getByTestId('measure-blind')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('measure.png'), fullPage: true, animations: 'disabled' });
});

test('looking is counted when the page closes, two pages at once count once, and the supervisor may not report', async ({ page, context }) => {
  await login(page, fleet);
  const t0 = Date.now();
  const before = (await week()).seconds;
  const other = await context.newPage();
  await login(other, fleet);
  await page.waitForTimeout(4000);
  await page.goto('about:blank');
  await other.goto('about:blank');
  await expect.poll(async () => (await week()).seconds).toBeGreaterThanOrEqual(before + 3);
  // Whatever the two pages saw, no more than the clock ran (a page open before this test may add what it had left).
  expect((await week()).seconds).toBeLessThanOrEqual(before + Math.ceil((Date.now() - t0) / 1000) + 1);
  expect((await fleet.api('POST', '/api/measure/looked', { seconds: 60 }, 'supervisor')).status).toBe(403);
});

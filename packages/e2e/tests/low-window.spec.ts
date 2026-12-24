// A low window (UX.md, the map on a phone): a phone on its side, or two apps on one screen. The count, the line to Lysica and the
// one button share the last line there, and the tray opens over it: nothing of hers takes room from an answer.
import { test, expect } from '@playwright/test';
import { Fleet } from '../src/harness.ts';
import { login } from '../src/ui.ts';

let fleet: Fleet;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  await fleet.loggedInAccount('alpha', 'main');
  await fleet.readyWorker('alpha', 'notes');
  await fleet.readyLysica();
});
test.afterAll(async () => { await fleet?.stop(); });

test('in a low window, a phone on its side or two apps on one screen, no answer of the opened tray lies under her line, also under seven lines of hers, a long one being written and why she cannot wake; and beside the closed one her line is wide enough to read', async ({ browser }) => {
  const s = await fleet.session('notes'), her = await fleet.session('Lysica');
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: `create file ${'packages/checkout-and-payments/'.repeat(4)}price.ts` });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.pendingPermission), 20_000, 'it asks');
  const page = await (await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block', viewport: { width: 412, height: 400 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })).newPage();
  await login(page, fleet);
  const tray = page.getByTestId('needs-you'), toggle = page.getByTestId('needs-you-toggle'), list = tray.locator('.tray-list');
  await expect(page.getByTestId('lys-dock').locator('textarea')).toBeVisible();
  /** Which of these a finger does not touch everywhere on it, but for its round corners. */
  const covered = () => page.evaluate(() => ['quick-approve', 'quick-deny', 'lys-dock-open', 'needs-you-toggle'].filter((id) => {
    const e = document.querySelector(`[data-testid="${id}"]`)!, b = e.getBoundingClientRect();
    return ![.15, .5, .85].every((x) => [.15, .5, .85].every((y) => e.contains(document.elementFromPoint(b.x + b.width * x, b.y + b.height * y))));
  }));
  const answers = (at: string) => expect.poll(async () => { await list.evaluate((e) => { e.scrollTop = e.scrollHeight; }); return covered(); }, { message: `the answers at ${at}` }).toEqual([]);
  const across = () => page.evaluate(() => {
    const [count, dock, line, button] = ['[data-testid="needs-you"]', '.lys-dock', '.lys-dock textarea', '.hud-controls'].map((q) => document.querySelector(q)!.getBoundingClientRect());
    return { apart: count.right <= dock.left && dock.right <= button.left, line: Math.round(line.width), rows: Math.round(dock.height) };
  });
  for (const says of [false, true]) {
    if (says) {
      await fleet.ok('POST', `/api/sessions/${her.id}/prompt`, { text: 'one\ntwo\nthree\nfour\nfive\nsix\nseven' });
      await expect(page.getByTestId('lys-dock-last')).toContainText('seven', { timeout: 20_000 });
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
  await fleet.ok('POST', `/api/sessions/${s.id}/answer`, { choice: 3 });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && !x.pendingPermission), 20_000, 'refused');
  await page.context().close();
});

// The line to Lysica on small screens while she waits at a question that her terminal alone answers (UX.md, the map on a phone and her page): why it
// takes nothing is read at a glance, on the canvas and on her page, over or under what the owner had written; and what her page gives way for Send.
import { test, expect, type Browser } from '@playwright/test';
import { Fleet } from '../src/harness.ts';
import { login } from '../src/ui.ts';

const WHY = 'Asks about another folder, in her terminal', LONG = 'Then tell me what the shop still needs before we open it on Monday morning, and who of them brings the lamps and the shelves, and when';
let fleet: Fleet, her: string;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  await fleet.loggedInAccount('alpha', 'main');
  const { id } = await fleet.readyWorker('alpha', 'notes');
  her = (await fleet.readyLysica()).id;
  await fleet.ok('POST', `/api/sessions/${id}/prompt`, { text: 'create file price.ts' });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === id && x.pendingPermission), 60_000, 'a permission waits in the tray');
});
test.afterAll(async () => { await fleet?.stop(); });
test.afterEach(async () => {
  if ((await fleet.session('Lysica')).state !== 'gate') return;
  await fleet.ok('POST', `/api/sessions/${her}/keys`, { keys: ['enter'] });
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === her && s.state === 'idle'), 60_000, 'answered');
});

/** A zone where it is late in the evening now, whenever this runs: at night what she is doing takes two lines on a narrow phone, by day one. */
const night = (): string => { const west = (new Date().getUTCHours() + 1) % 24; return west > 12 ? `Etc/GMT-${24 - west}` : `Etc/GMT+${west}`; };
const phone = async (browser: Browser) => (await browser.newContext({ timezoneId: night(), reducedMotion: 'reduce', serviceWorkers: 'block', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })).newPage();
const comesToIt = async () => {
  await fleet.ok('POST', `/api/sessions/${her}/prompt`, { text: '/cd /w/some-cloned-repo' });
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === her && s.state === 'gate' && s.otherFolder === true), 60_000, 'whether to trust another folder');
};

test('while she waits at a question in her terminal the dock says so in a few rows, all in sight, over what the owner is writing as she comes to it, which has the width; also with two apps on one phone\'s screen; and a tap there opens her terminal', async ({ browser }) => {
  const page = await phone(browser), line = page.getByTestId('lys-input'), off = page.getByTestId('lys-off'), toggle = page.getByTestId('needs-you-toggle');
  await login(page, fleet);
  await fleet.ok('POST', `/api/sessions/${her}/prompt`, { text: 'one\ntwo\nthree\nfour\nfive\nsix\nand ten' });
  await expect(page.getByTestId('lys-dock-last')).toContainText('and ten');
  await line.fill(LONG);
  await line.focus();
  await comesToIt();
  await expect(off).toContainText(WHY);
  /** What is wrong with the dock there. A few rows are three; `bar`: what stands at the top of the page. */
  const look = () => page.evaluate(() => {
    const box = (q: string) => document.querySelector(q)?.getBoundingClientRect(), dock = box('.lys-dock')!, why = box('[data-testid="lys-off"]')!, words = box('.lys-dock textarea'), count = box('[data-testid="needs-you"]')!, bar = box('.hud-status')!;
    return [
      ...(dock.top < bar.bottom ? [`the dock begins at ${Math.round(dock.top)}, over the bar`] : []), ...(why.height > 60 ? [`why is ${Math.round(why.height)} px high`] : []),
      ...(why.top < dock.top || why.bottom > innerHeight || why.right > innerWidth ? ['why is not all in sight'] : []), ...(words && words.width < 100 ? [`what is written is ${Math.round(words.width)} px wide`] : []),
      ...(words && why.bottom > words.top && why.top < words.bottom && innerWidth <= 600 ? ['why stands beside what is written'] : []), ...(count.right > dock.left && count.bottom > dock.top ? ['the count lies on it'] : []),
    ];
  });
  /** Which of the answers in the opened tray a finger does not touch everywhere on it, but for its round corners. */
  const covered = () => page.evaluate(() => ['quick-approve', 'quick-deny'].filter((id) => {
    const e = document.querySelector(`[data-testid="${id}"]`)!, b = e.getBoundingClientRect();
    return ![.15, .5, .85].every((x) => [.15, .5, .85].every((y) => e.contains(document.elementFromPoint(b.x + b.width * x, b.y + b.height * y))));
  }));
  for (const writes of [true, false]) {
    if (!writes) { await line.fill(''); await line.blur(); await expect(line).toHaveCount(0); await page.getByTestId('lys-dock-dismiss').tap(); }
    for (const [width, height] of [[345, 330], [360, 330], [375, 330], [412, 300], [480, 360], [481, 360], [540, 320], [568, 320], [844, 390], [320, 568], [390, 844]]) {
      const at = `${width}x${height}${writes ? ', while the owner writes' : ''}`, open = !writes && width > height;
      await page.setViewportSize({ width, height });
      await expect.poll(look, { message: at }).toEqual([]);
      await page.screenshot({ path: test.info().outputPath(`dock-${width}x${height}${writes ? '-writes' : ''}.png`), animations: 'disabled' });
      if (!open) continue;
      // Two wait in the tray of a low window now, and an answer there lies under no line of hers.
      await toggle.dispatchEvent('click');
      await page.getByTestId('quick-approve').scrollIntoViewIfNeeded();
      await expect.poll(covered, { message: `what is covered at ${at}, the tray open` }).toEqual([]);
      await page.screenshot({ path: test.info().outputPath(`dock-${width}x${height}-open.png`), animations: 'disabled' });
      await toggle.dispatchEvent('click');
    }
  }
  await page.setViewportSize({ width: 345, height: 330 });
  await off.tap();
  await expect(page).toHaveURL(new RegExp(`#/session/${her}`));
  await page.context().close();
});

test('on her page Send stays in sight under a long message on a small upright phone, while a rule of the owner\'s stands and she drives every worker; and so does why the line is off once she waits at a question in her terminal, under two lines of that message, in a low window too', async ({ browser }) => {
  const page = await phone(browser), line = page.getByTestId('lys-input'), off = page.getByTestId('lys-off');
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const hub = ws.connectToServer(), day = 86_400_000;
    ws.onMessage((m) => hub.send(m));
    hub.onMessage((m) => {
      const said = JSON.parse(String(m)) as { t: string; rules?: unknown[] };
      if (said.t === 'rules') said.rules = [{ id: 'c1', kind: 'session.stop', domain: 'default', words: 'Without asking you, end any worker, once it has done nothing for 24 hours. At most 5 in 24 hours, for 30 days.', limit: { idleHours: 24, perDay: 5, days: 30 }, grantedAt: new Date().toISOString(), endsAt: new Date(Date.now() + 30 * day).toISOString(), used: 2 }];
      ws.send(JSON.stringify(said));
    });
  });
  await fleet.ok('POST', '/api/lysica/drive', { drive: true });
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/lysica`);
  await expect(page.getByTestId('lys-rules')).toBeVisible();
  await expect(page.getByTestId('lys-status')).toContainText('under the moon');
  await line.fill(LONG);
  /** What of these goes past the foot of the panel at each size, or stands there with a letter to a row. */
  const look = async (sizes: number[][], ...ids: string[]) => {
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await expect.poll(() => page.evaluate((all) => all.flatMap((id) => {
        const e = document.querySelector(`[data-testid="${id}"]`)!, b = e.getBoundingClientRect(), past = Math.round(b.bottom - Math.min(innerHeight, e.closest('.lys-panel')!.getBoundingClientRect().bottom));
        return [...(past > 0 ? [`${id} is ${past} px past the foot`] : []), ...(b.height > 80 && id === 'lys-off' ? [`${id} is ${Math.round(b.height)} px high`] : [])];
      }), ids), { message: `${width}x${height}` }).toEqual([]);
      await page.screenshot({ path: test.info().outputPath(`hers-${width}x${height}-${ids[0]}.png`), animations: 'disabled' });
    }
  };
  await look([[320, 568], [360, 560], [375, 553], [360, 640], [390, 664]], 'lys-send');
  await line.blur();
  await comesToIt();
  await expect(off).toContainText(WHY);
  await look([[320, 568], [360, 560], [375, 553], [360, 640], [345, 330], [360, 330], [412, 300], [480, 360], [568, 320]], 'lys-off', 'lys-input');
  // The buttons take nothing then and are gone, and two lines of the words show, also where the screen is not among the shortest.
  for (const [width, height] of [[320, 568], [375, 667], [390, 780]]) {
    await page.setViewportSize({ width, height });
    await expect(page.getByTestId('lys-send'), `${width}x${height}`).toBeHidden();
    await expect.poll(async () => (await line.boundingBox())!.height, { message: `two lines of what is written at ${width}x${height}` }).toBeLessThanOrEqual(66);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId('lys-send'), 'where there is room they stay').toBeVisible();
  await fleet.ok('POST', '/api/lysica/drive', { drive: false });
  await page.context().close();
});

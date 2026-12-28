// The line to Lysica on small screens while she waits at a question that her terminal alone answers (UX.md, the map on a phone and her page): why it
// takes nothing is read at a glance in her conversation, beside the canvas or under it and at her own address, over or under what the owner had written; what it gives way for Send; and a press on it leads to that terminal.
import { test, expect, type Browser } from '@playwright/test';
import { Fleet } from '../src/harness.ts';
import { login, picture } from '../src/ui.ts';

const WHY = 'Asks about another folder, in her terminal', LONG = 'Then tell me what the shop still needs before we open it on Monday morning, and who of them brings the lamps and the shelves, and when';
let fleet: Fleet, her: string, worker: string;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  await fleet.loggedInAccount('alpha', 'main');
  worker = (await fleet.readyWorker('alpha', 'notes')).id;
  her = (await fleet.readyLysica()).id;
  await fleet.ok('POST', `/api/sessions/${worker}/prompt`, { text: 'create file price.ts' });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === worker && x.pendingPermission), 60_000, 'a permission waits in the tray');
});
test.afterAll(async () => { await fleet?.stop(); });
test.afterEach(async () => {
  if ((await fleet.session('Lysica')).state !== 'gate') return;
  await fleet.ok('POST', `/api/sessions/${her}/keys`, { keys: ['enter'] });
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === her && s.state === 'idle'), 60_000, 'answered');
});

/** A zone where it is late in the evening now, whenever this runs: at night what she is doing takes two lines on a narrow phone, by day one. */
const night = (): string => { const west = (new Date().getUTCHours() + 1) % 24; return west > 12 ? `Etc/GMT-${24 - west}` : `Etc/GMT+${west}`; };
const phone = async (browser: Browser, viewport = { width: 390, height: 844 }) => (await browser.newContext({ timezoneId: night(), reducedMotion: 'reduce', serviceWorkers: 'block', viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })).newPage();
const comesToIt = async () => {
  await fleet.ok('POST', `/api/sessions/${her}/prompt`, { text: '/cd /w/some-cloned-repo' });
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === her && s.state === 'gate' && s.otherFolder === true), 60_000, 'whether to trust another folder');
};

test('while she waits at a question in her terminal her conversation beside the canvas says so in a few rows, all in sight, over what the owner is writing as she comes to it, which has the width; also with two apps on one phone\'s screen; and a tap there opens her terminal', async ({ browser }) => {
  const page = await phone(browser), line = page.getByTestId('lys-input'), off = page.getByTestId('lys-off'), toggle = page.getByTestId('needs-you-toggle');
  await login(page, fleet);
  await fleet.ok('POST', `/api/sessions/${her}/prompt`, { text: 'one\ntwo\nthree\nfour\nfive\nsix\nand ten' });
  await expect(page.getByTestId('lys-said')).toContainText('and ten');
  await expect(page.getByTestId('lys-said')).toBeVisible();
  await line.fill(LONG);
  await line.focus();
  await comesToIt();
  // The line the owner is in stays theirs (Composer.tsx): why she takes nothing stands in the notice over the conversation until they leave it, then in the line's place.
  await expect(page.getByTestId('lys-gate')).toContainText('She needs you in her terminal (asks about another folder)');
  await expect(off).toHaveCount(0);
  /** What is wrong with her conversation there. A few rows are three; `bar`: what stands at the top of the page. `says`: where why stands. */
  const look = (says: string) => page.evaluate((says) => {
    const box = (q: string) => document.querySelector(q)?.getBoundingClientRect(), dock = box('.chat-pane')!, why = box(`[data-testid="${says}"]`)!, shown = box('.chat-pane textarea'), words = shown?.width ? shown : undefined, count = box('[data-testid="needs-you"]')!, bar = box('.hud-status')!;
    const over = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    return [
      ...(over(dock, bar) ? [`the conversation begins at ${Math.round(dock.top)}, over the bar`] : []), ...(why.height > 60 ? [`why is ${Math.round(why.height)} px high`] : []),
      ...(why.top < dock.top || why.bottom > innerHeight || why.right > innerWidth ? ['why is not all in sight'] : []), ...(words && words.width < 100 ? [`what is written is ${Math.round(words.width)} px wide`] : []), ...(words && words.bottom > innerHeight ? [`what is written ends at ${Math.round(words.bottom)}, past the foot`] : []),
      ...(words && why.bottom > words.top && why.top < words.bottom && innerWidth <= 600 ? ['why stands beside what is written'] : []), ...(over(count, dock) ? ['the count lies on it'] : []),
    ];
  }, says);
  /** Which of the answers in the opened tray a finger does not touch everywhere on it, but for its round corners. */
  const covered = () => page.evaluate(() => ['quick-approve', 'quick-deny'].filter((id) => {
    const e = document.querySelector(`[data-testid="${id}"]`)!, b = e.getBoundingClientRect();
    return ![.15, .5, .85].every((x) => [.15, .5, .85].every((y) => e.contains(document.elementFromPoint(b.x + b.width * x, b.y + b.height * y))));
  }));
  for (const writes of [true, false]) {
    if (!writes) { await line.fill(''); await line.blur(); await expect(line).toBeHidden(); await expect(off).toContainText(WHY); await page.getByTestId('lys-said-close').tap(); await expect(page.getByTestId('lys-said')).toHaveCount(0); }
    for (const [width, height] of [[345, 330], [360, 330], [375, 330], [412, 300], [480, 360], [481, 360], [540, 320], [568, 320], [844, 390], [320, 568], [390, 844]]) {
      const at = `${width}x${height}${writes ? ', while the owner writes' : ''}`, open = !writes && width > height;
      await page.setViewportSize({ width, height });
      await expect.poll(() => look(writes ? 'lys-gate' : 'lys-off'), { message: at }).toEqual([]);
      await page.screenshot({ path: test.info().outputPath(`pane-${width}x${height}${writes ? '-writes' : ''}.png`), animations: 'disabled' });
      if (!open) continue;
      // Two wait in the tray of a low window now, and an answer there lies under no line of hers.
      await toggle.dispatchEvent('click');
      await page.getByTestId('quick-approve').scrollIntoViewIfNeeded();
      await expect.poll(covered, { message: `what is covered at ${at}, the tray open` }).toEqual([]);
      await page.screenshot({ path: test.info().outputPath(`pane-${width}x${height}-open.png`), animations: 'disabled' });
      await toggle.dispatchEvent('click');
    }
  }
  await page.setViewportSize({ width: 345, height: 330 });
  await off.tap();
  await expect(page).toHaveURL(new RegExp(`#/session/${her}`));
  await page.context().close();
});

test('at her address Send stays in sight under a long message on a small upright phone, while a rule of the owner\'s stands and she drives every worker; and so does why the line is off once she waits at a question in her terminal, under two lines of that message, in a low window too', async ({ browser }) => {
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
  // The rule stands with her, behind the tab of her name.
  await page.getByTestId('lys-tab-her').tap();
  await expect(page.getByTestId('lys-rules')).toBeVisible();
  await page.getByTestId('lys-tab-chat').tap();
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

test('she waits at a question in her terminal: on the smallest phone the line to her says so whole, under the canvas and at her own address, and a tap on its words leads to her terminal', async ({ browser }) => {
  // Nothing waits in the tray here: under the canvas the line has the foot of the screen to itself.
  await fleet.ok('POST', `/api/sessions/${worker}/answer`, { choice: 3 });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === worker && !x.pendingPermission), 60_000, 'the permission is answered');
  const page = await phone(browser, { width: 360, height: 640 });
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/lysica`);
  await expect(page.getByTestId('lys-thread')).toHaveAttribute('data-history', 'loaded');
  const off = page.getByTestId('lys-off'), words = off.getByText(WHY);
  // From the line the owner was in as she came to it: the notice stays while its button has the focus, though the line says the same by then. By keys under the
  // canvas, where the notice is the stop before her line and what she last said. In the open conversation every turn of hers lies between the two, more stops than
  // keys pass before the line says it (lysica/stays.ts): there the focus is put on it.
  const there = page.getByTestId('lys-gate').getByRole('button', { name: 'Open her terminal' });
  const onIt = () => page.evaluate(() => !!document.activeElement?.closest('[data-testid="lys-gate"]') && document.activeElement.textContent === 'Open her terminal');
  // A press on the line leads there too: the notice over it goes only after that, so the line does not go up from under it.
  for (const by of ['a click', 'a tap', 'Enter'] as const) {
    if (by === 'Enter') await page.goto(`${fleet.url}/#/`);
    await page.getByTestId('lys-input').focus();
    await comesToIt();
    await expect(there).toBeVisible();
    if (by === 'Enter') for (let i = 0; i < 6 && !(await onIt()); i++) await page.keyboard.press('Shift+Tab'); else await there.focus();
    await expect(words).toBeVisible();
    await expect(there, 'the notice keeps its button, and the focus').toBeFocused();
    if (by === 'Enter') await page.keyboard.press('Enter');
    else if (by === 'a tap') await words.tap();
    else await words.click({ delay: 500 });
    await expect(page, by).toHaveURL(new RegExp(`#/session/${her}`));
    // Until her terminal really covers her conversation, which stays under it: an address that is changed there and back at once draws nothing anew, and the button would still have the focus.
    await expect(page.getByTestId('lys-gate')).toBeHidden();
    if (by === 'Enter') break; // the question stands for what follows
    await fleet.ok('POST', `/api/sessions/${her}/keys`, { keys: ['enter'] });
    await fleet.waitFor((st) => st.sessions.some((s) => s.id === her && s.state === 'idle'), 60_000, 'answered');
    await page.goto(`${fleet.url}/#/lysica`);
    await expect(page.getByTestId('lys-input')).toBeEnabled();
  }
  for (const [where, at] of [['page', '#/lysica'], ['canvas', '#/']] as const) {
    await page.goto(`${fleet.url}/${at}`);
    await expect(words, where).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `nothing wider than the screen, ${where}`).toBeLessThanOrEqual(0);
    await picture(page, `phone-waits-${where}.png`);
    await expect(page.getByTestId('lys-gate'), `said once, ${where}`).toBeHidden();
    await words.tap();
    await expect(page).toHaveURL(new RegExp(`#/session/${her}`));
  }
  // What was written to her stands over why it is not sent.
  await page.evaluate(() => localStorage.setItem('fleet.draft.lysica', 'Then tell me what the shop still needs before we open it on Monday morning'));
  await page.goto(`${fleet.url}/#/lysica`);
  await page.reload();
  await expect(words).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('lys-input')).toBeInViewport({ ratio: 1 });
  await picture(page, 'phone-waits-draft.png');
  await page.getByTestId('lys-tab-stickers').tap();
  await expect(page.getByTestId('lys-gate'), 'where there is no line to her').toBeVisible();
  await page.getByTestId('lys-tab-chat').tap();
  await fleet.ok('POST', `/api/sessions/${her}/keys`, { keys: ['enter'] });
  await expect(off, 'answered: the line takes words again').toHaveCount(0);
  await expect(page.getByTestId('lys-input')).toBeEnabled();
  await page.context().close();
});

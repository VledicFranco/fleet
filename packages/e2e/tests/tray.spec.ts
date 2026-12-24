// The tray while the page moves under a finger (UX.md rule 2): the sheet on a phone shares the foot of the page with what
// Lysica says, so her words push it up and closing them lets it down, and no tap that was on its way answers another question.
import { test, expect, type Locator, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import type { FleetEvent, SessionInfo } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { login } from '../src/ui.ts';

let fleet: Fleet;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  await fleet.loggedInAccount('alpha', 'main');
  for (const name of ['api', 'site', 'notes']) await fleet.readyWorker('alpha', name);
  const { id } = await fleet.ok<SessionInfo>('POST', '/api/lysica', {});
  const until = (is: (s: SessionInfo) => boolean, what: string) => fleet.waitFor((st) => st.sessions.some((s) => s.id === id && is(s)), 30_000, what);
  await until((s) => s.gate === 'trust' || s.state === 'idle', 'Lysica at her gate');
  if ((await fleet.session('Lysica')).gate === 'trust') await fleet.ok('POST', `/api/sessions/${id}/trust`);
  await until((s) => s.state === 'idle', 'Lysica ready');
});
test.afterAll(async () => { await fleet?.stop(); });

test('her words move the open sheet while a finger is on its way to it, and so does closing them: that tap answers nothing', async ({ browser }) => {
  const her = await fleet.session('Lysica');
  const asking = (st: { sessions: SessionInfo[] }) => st.sessions.filter((s) => s.pendingPermission);
  for (const name of ['api', 'site', 'notes']) await fleet.ok('POST', `/api/sessions/${(await fleet.session(name)).id}/prompt`, { text: `create file ${name}-moved.txt` });
  await fleet.waitFor((st) => asking(st).length === 3, 20_000, 'three permissions');
  const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 });
  const page = await ctx.newPage();
  await login(page, fleet);
  await page.getByTestId('needs-you-toggle').tap();
  const yes = page.getByTestId('needs-you').getByTestId('quick-approve');
  await expect(yes).toHaveCount(3);
  const middle = async () => { const b = (await yes.first().boundingBox())!; return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  /** In the page, so that no clock of this test's is in it: once her words are there (or gone), in that frame and a moment later, what answers at `at` is pressed, and every Approve where it stands now. */
  const pressAs = (there: boolean, at: { x: number; y: number }) => page.evaluate(({ there, at }) => {
    const w = window as unknown as { pressed: number };
    w.pressed = 0;
    const press = () => {
      document.elementFromPoint(at.x, at.y)?.closest<HTMLElement>('[data-testid^="quick-"]')?.click();
      for (const b of document.querySelectorAll<HTMLElement>('[data-testid="quick-approve"]')) b.click();
      w.pressed++;
    };
    new MutationObserver((_, seen) => {
      if (!document.querySelector('[data-testid="lys-dock-last"]') === there) return;
      seen.disconnect();
      press();
      setTimeout(press, 120);
    }).observe(document.body, { childList: true, subtree: true });
  }, { there, at });
  const twice = () => expect.poll(() => page.evaluate(() => (window as unknown as { pressed: number }).pressed), { timeout: 20_000 }).toBe(2);
  await expect(yes.first(), 'it has stood there long enough to be read').not.toHaveAttribute('aria-disabled', 'true');
  const stood = await middle();
  await pressAs(true, stood);
  await fleet.ok('POST', `/api/sessions/${her.id}/prompt`, { text: 'one\ntwo\nthree\nfour' });
  await twice();
  await expect(page.getByTestId('lys-dock-last')).toContainText('four');
  await expect(yes.first()).not.toHaveAttribute('aria-disabled', 'true');
  const pushed = await middle();
  expect(stood.y - pushed.y, 'four lines of hers push the sheet up').toBeGreaterThan(60);
  await page.screenshot({ path: test.info().outputPath('phone-sheet-pushed.png'), animations: 'disabled' });
  // A second tap on the × of her words finds the sheet, which has come down into their place.
  await pressAs(false, pushed);
  await page.getByTestId('lys-dock-dismiss').tap();
  await twice();
  await page.waitForTimeout(1500);
  expect(asking(await fleet.state()), 'nothing that nobody read was answered').toHaveLength(3);
  // And once it stands, one ordinary tap answers one.
  await yes.first().tap();
  for (const s of asking(await fleet.waitFor((st) => asking(st).length === 2, 20_000, 'one of them answered'))) await fleet.ok('POST', `/api/sessions/${s.id}/answer`, { choice: 1 });
  await fleet.waitFor((st) => asking(st).length === 0, 20_000, 'all answered');
  await ctx.close();
});

test('a phone that is turned while something waits keeps its map and its tray, before and after the session that asks was open', async ({ browser }) => {
  const s = await fleet.session('api');
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'create file turned.txt' });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.pendingPermission), 20_000, 'it asks');
  for (const [width, height] of [[360, 640], [390, 844]]) {
    const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage(), tray = page.getByTestId('needs-you'), failed: string[] = [];
    page.on('console', (m) => { if (m.text().includes('could not be drawn')) failed.push(m.text().slice(0, 200)); });
    await login(page, fleet);
    const turn = async (when: string) => {
      await expect(tray.getByTestId('need-api')).toBeVisible();
      for (let i = 0; i < 6; i++) {
        const side = i % 2 === 0;
        await page.setViewportSize(side ? { width: height, height: width } : { width, height });
        await expect.poll(async () => failed[0] ?? await page.evaluate(() => document.querySelector('[data-testid="fleet-map"]')?.getAttribute('data-shape')), { message: `${when}, ${width}x${height} turned ${i + 1} times` }).toBe(side ? 'low' : 'tall');
        await expect(tray).toBeVisible();
      }
      await expect(tray.getByTestId('quick-approve')).toBeInViewport({ ratio: 1 });
    };
    await turn('as it opens');
    await page.goto(`${fleet.url}/#/session/${s.id}`);
    await expect(page.getByTestId('permission-panel')).toBeVisible();
    await page.goto(`${fleet.url}/#/`);
    await turn('back from its session');
    expect(failed).toEqual([]);
    await ctx.close();
  }
  await fleet.ok('POST', `/api/sessions/${s.id}/answer`, { choice: 3 });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && !x.pendingPermission), 20_000, 'refused');
});

test('on a small phone the folded sheet says what is asked louder than who asks, and beside the button what a yes to a folder means, and the map keeps its room', async ({ browser }) => {
  // On this phone it is ten in the morning, whenever the test runs: a card that ends in an hour ends today, at an hour of two digits. «Answer by
  // tomorrow 12:30 AM» takes a line more, and for the hour before midnight the sheet is as much higher.
  const ahead = ((10 - new Date().getUTCHours() + 36) % 24) - 12, timezoneId = `Etc/GMT${ahead < 0 ? '+' : '-'}${Math.abs(ahead)}`;
  const ctx = await browser.newContext({ reducedMotion: 'reduce', timezoneId, viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await login(page, fleet);
  const tray = page.getByTestId('needs-you');
  /** The card's words by how large they are drawn, whether its name stands over its question, and the room the map has over the sheet. */
  const drawn = () => tray.evaluate((e) => {
    const who = e.querySelector('.decision-what > b')!, what = e.querySelector('.decision-what > span')!, size = (x: Element) => parseFloat(getComputedStyle(x).fontSize);
    return { louder: size(what) > size(who) && Number(getComputedStyle(what).fontWeight) > Number(getComputedStyle(who).fontWeight), over: who.getBoundingClientRect().bottom <= what.getBoundingClientRect().top + 1,
      sheet: Math.round(e.getBoundingClientRect().height), map: Math.round(e.getBoundingClientRect().top - document.querySelector('.hud')!.getBoundingClientRect().bottom) };
  });
  // A folder nobody said yes to.
  const cwd = path.join(fleet.root('alpha'), 'orders-repo');
  fs.mkdirSync(cwd);
  await fleet.ok('POST', '/api/sessions', { nodeId: await fleet.nodeId('alpha'), cwd, name: 'orders' });
  await expect(tray.getByTestId('need-orders')).toContainText('Asks whether to trust');
  await expect(tray.getByText('Say yes only for code you know.')).toBeVisible();
  await expect(tray.getByText('Say yes only for code you know.')).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: test.info().outputPath('phone-folder.png'), animations: 'disabled' });
  const folder = await drawn();
  expect([folder.louder, folder.over]).toEqual([true, true]);
  expect(folder.map, 'what the map keeps over it').toBeGreaterThan(160);
  await tray.getByTestId('quick-trust').tap();
  await fleet.waitFor((st) => st.sessions.some((s) => s.name === 'orders' && s.state === 'idle'), 20_000, 'let in');
  await expect(tray).toHaveCount(0);
  // A decision card of ordinary size takes no more of the screen than it did when its name and its question ran on in one line.
  const card = await fleet.ok<{ id: string }>('POST', '/api/cards', { what: 'Put the new shop page online tonight?', why: 'Its tests pass.', recommend: 'now', undo: 'One click puts the old page back.', until: new Date(Date.now() + 3_600_000).toISOString(),
    options: [{ id: 'now', label: 'Put it online', cost: 'a minute offline' }, { id: 'later', label: 'Wait for tomorrow', cost: 'one more night of lost orders' }] });
  await expect(tray.getByTestId('decision-card')).toContainText(/Answer by 1[12]:\d\d/);
  await page.screenshot({ path: test.info().outputPath('phone-card.png'), animations: 'disabled' });
  const asked = await drawn();
  expect([asked.louder, asked.over]).toEqual([true, true]);
  expect(asked.sheet).toBeLessThanOrEqual(246);
  await fleet.ok('POST', `/api/cards/${card.id}/answer`, { option: 'later' });
  await ctx.close();
});

/** What is wrong with how a command stands in `root`: one that is not whole is cut through the middle of a line, the words under it
    count what is missing, and they and the answers, each clear of the next, take a finger. Whole, it has neither. It is as bright as any
    words of the page. Nothing there to look at is no answer: it throws, with what the page shows in its place. */
const wrong = (page: Page, root: string, answers: string[]): Promise<string[]> => page.evaluate(([root, ...answers]) => {
  const at = document.querySelector(root), box = at?.querySelector<HTMLElement>('.asked-lines');
  if (!at || !box) throw new Error(`${at ? 'no command in ' : ''}${root} is ${at ? 'drawn' : 'gone'}; the page says: ${document.body.innerText.slice(0, 300)}`);
  const more = at.querySelector('.asked-more');
  const line = parseFloat(getComputedStyle(box).lineHeight), missing = box.scrollHeight - box.clientHeight > 1, bad: string[] = [];
  const by = (e: Element) => { const b = e.getBoundingClientRect(); return [b.top + 3, (b.top + b.bottom) / 2, b.bottom - 3].every((y) => e.contains(document.elementFromPoint(b.left + Math.min(b.width / 2, 40), y))); };
  // Where the drawing itself ends: the mask's last stop, as the browser has it.
  const cut = Number(/([\d.]+)px\)$/.exec(getComputedStyle(box).maskImage)?.[1] ?? NaN) / line;
  if (getComputedStyle(box.firstElementChild!).color !== getComputedStyle(document.body).color) bad.push(`its letters are ${getComputedStyle(box.firstElementChild!).color}`);
  if (missing !== !!more) bad.push(`${box.scrollHeight - box.clientHeight} px missing, and it says ${more?.textContent}`);
  if (missing && !(Math.abs(cut % 1 - .6) < .03 && cut * line < box.clientHeight + 3)) bad.push(`cut after ${cut} lines of ${box.clientHeight / line}`);
  if (missing && Number(/^\d+/.exec(more?.textContent ?? '')?.[0]) + Math.floor(cut) !== Math.round(box.scrollHeight / line)) bad.push(`${more?.textContent} after ${cut}`);
  const stand = [box, ...(more ? [more] : []), ...answers.map((id) => at.querySelector(`[data-testid="${id}"]`)!)];
  // The words by their letters: what a finger finds of them reaches up over the last lines.
  const letters = (e: Element) => { const r = document.createRange(); r.selectNode(e.lastChild!); return r.getBoundingClientRect().top; };
  const edges = [box.getBoundingClientRect().bottom, ...(more ? [letters(more), more.getBoundingClientRect().bottom] : []), stand[more ? 2 : 1].getBoundingClientRect().top];
  if (edges.some((y, i) => i > 0 && y < edges[i - 1] - 1)) bad.push(`one over the other: ${edges.map(Math.round).join()}`);
  for (const e of stand.slice(1)) if (!by(e)) bad.push(`${e.textContent} takes no finger`);
  return bad;
}, [root, ...answers]);

test('a worker asks about a file whose path is as long as the screen: on a short phone yes and no stay in sight, in the folded sheet and in its own panel, and what is not whole over them says so at every height', async ({ browser }) => {
  const s = await fleet.session('notes'), file = `${'packages/checkout-and-payments/'.repeat(25)}price.ts`;
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: `create file ${file}` });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.pendingPermission), 20_000, 'it asks');
  const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await login(page, fleet);
  /** What a finger on its middle and near its edges would not touch, of these. */
  const covered = (ids: string[]) => page.evaluate((all) => all.filter((id) => {
    const e = document.querySelector(`[data-testid="${id}"]`)!, b = e.getBoundingClientRect();
    return ![b.top + 3, (b.top + b.bottom) / 2, b.bottom - 3].every((y) => e.contains(document.elementFromPoint(b.x + b.width / 2, y)));
  }), ids);
  const asked = page.getByTestId('needs-you').getByTestId('decision-exact'), sheet = '[data-testid="needs-you"]', panel = '[data-testid="permission-panel"]';
  for (const height of [640, 780]) {
    await page.setViewportSize({ width: 360, height });
    await page.goto(`${fleet.url}/#/`);
    await expect(asked).toContainText('packages/checkout');
    await expect.poll(() => covered(['quick-approve', 'quick-deny']), { message: `in the sheet at 360x${height}` }).toEqual([]);
    await page.screenshot({ path: test.info().outputPath(`long-path-sheet-${height}.png`), animations: 'disabled' });
    await page.goto(`${fleet.url}/#/session/${s.id}`);
    const inPanel = page.getByTestId('permission-panel').getByTestId('asked-lines');
    await expect(inPanel).toContainText('packages/checkout');
    await expect.poll(() => covered(['perm-1', 'perm-3', 'perm-2']), { message: `in its panel at 360x${height}, with nothing scrolled` }).toEqual([]);
    await page.screenshot({ path: test.info().outputPath(`long-path-panel-${height}.png`), animations: 'disabled' });
    if (height !== 640) continue;
    expect(await inPanel.evaluate((e) => [e.scrollTop, e.scrollHeight > e.clientHeight + 40]), 'from its beginning').toEqual([0, true]);
    await inPanel.evaluate((e) => { e.scrollTop = e.scrollHeight; });
    await expect(page.getByTestId('asked-more'), 'read to its end').toHaveText(/^\d+ lines above$/);
  }
  // A window can have any height: over more than a line's, a pixel at a time, a part of it never looks like the whole.
  for (const [root, hash, answers] of [[sheet, '#/', ['quick-approve', 'quick-deny']], [panel, `#/session/${s.id}`, ['perm-1', 'perm-3']]] as const) {
    await page.goto(`${fleet.url}/${hash}`);
    await expect(page.locator(root).getByTestId('asked-more')).toBeVisible();
    await expect.poll(() => wrong(page, root, [...answers])).toEqual([]);
    for (let height = 640; height < 660; height++) {
      await page.setViewportSize({ width: 360, height });
      await expect.poll(() => wrong(page, root, [...answers]), { message: `${root} at 360x${height}` }).toEqual([]);
    }
  }
  // A tap on the words shows all of it where it stands, and its answers under its end.
  for (const [root, hash] of [[panel, `#/session/${s.id}`], [sheet, '#/']]) {
    await page.goto(`${fleet.url}/${hash}`);
    const at = page.locator(root), lines = at.getByTestId('asked-lines');
    await at.getByTestId('asked-more').tap();
    await expect(at.getByTestId('asked-more')).toHaveCount(0);
    expect(await lines.evaluate((e) => e.scrollHeight - e.clientHeight), 'nothing of it is hidden').toBeLessThanOrEqual(1);
    await expect(lines).toHaveText(/price\.ts$/);
    await page.screenshot({ path: test.info().outputPath(`long-path-opened-${root === sheet ? 'sheet' : 'panel'}.png`), animations: 'disabled' });
    const no = at.getByTestId(root === sheet ? 'quick-deny' : 'perm-3');
    await no.scrollIntoViewIfNeeded();
    if (root === sheet) {
      const [head, list] = [(await page.getByTestId('needs-you-toggle').boundingBox())!, (await at.locator('.tray-list').boundingBox())!];
      expect(list.y, 'no line of it goes under the count').toBeGreaterThanOrEqual(head.y + head.height - 1);
    }
    expect(await covered([root === sheet ? 'quick-deny' : 'perm-3'])).toEqual([]);
  }
  // The open sheet, and a laptop's tray.
  await page.reload();
  await page.getByTestId('needs-you-toggle').tap();
  await expect.poll(() => wrong(page, sheet, ['quick-approve', 'quick-deny']), { message: 'in the open sheet' }).toEqual([]);
  await page.screenshot({ path: test.info().outputPath('long-path-open.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect.poll(() => wrong(page, sheet, ['quick-approve', 'quick-deny']), { message: 'on a laptop' }).toEqual([]);
  await page.screenshot({ path: test.info().outputPath('long-path-laptop.png'), animations: 'disabled' });
  await fleet.ok('POST', `/api/sessions/${s.id}/answer`, { choice: 3 });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && !x.pendingPermission), 20_000, 'refused');
  await ctx.close();
});

test('the window\'s height changes, as a phone\'s address bar does it, just as the hub tells of the session that asks: the map and the tray stay', async ({ browser }) => {
  const { id } = await fleet.session('notes');
  await fleet.ok('POST', `/api/sessions/${id}/prompt`, { text: 'create file bar.txt' });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === id && x.pendingPermission), 20_000, 'it asks');
  const s = await fleet.session('notes');
  const ctx = await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block', viewport: { width: 390, height: 801 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  let tell!: (session: SessionInfo) => void;
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const hub = ws.connectToServer();
    tell = (session) => ws.send(JSON.stringify({ t: 'session', session }));
    ws.onMessage((m) => hub.send(m));
    hub.onMessage((m) => ws.send(m));
  });
  await login(page, fleet);
  const command = page.getByTestId('needs-you').getByTestId('asked-lines');
  await expect(command).toContainText('bar.txt');
  // A question of another length each time: the sheet grows and shrinks with it. React gave the page up (its error 185) within 2 to 41 of these.
  for (let i = 0; i < 45; i++) {
    await page.setViewportSize({ width: 390, height: 801 + (i % 2) * 3 });
    tell({ ...s, pendingPermission: { ...s.pendingPermission!, summary: Array.from({ length: [2, 3, 8, 17, 40][i % 5] }, (_, n) => `npm run step-${n}`).join('\n') } });
    await page.waitForTimeout(30);
    expect(await command.count(), `the tray after ${i + 1} changes; the page says: ${(await page.locator('body').innerText()).slice(0, 200)}`).toBe(1);
  }
  await expect(command, 'the last of them is there').toContainText('step-39');
  await fleet.ok('POST', `/api/sessions/${id}/answer`, { choice: 3 });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === id && !x.pendingPermission), 20_000, 'refused');
  await ctx.close();
});

test('the least room a folded sheet has, a long name in it and seven lines of hers over the dock: no answer lies over what it allows, and all of it is reached', async ({ browser }) => {
  const s = await fleet.readyWorker('alpha', 'the-very-long-name-of-a-session-that-rewrites-the-importer-of-the-new-price-list'), her = await fleet.session('Lysica');
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: `create file ${'packages/checkout-and-payments/'.repeat(8)}price.ts` });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.pendingPermission), 20_000, 'it asks');
  const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 320, height: 454 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await login(page, fleet);
  await fleet.ok('POST', `/api/sessions/${her.id}/prompt`, { text: 'one\ntwo\nthree\nfour\nfive\nsix\nseven' });
  await expect(page.getByTestId('lys-dock-last')).toContainText('seven', { timeout: 20_000 });
  const tray = page.getByTestId('needs-you');
  await expect(tray.getByTestId('decision-exact')).toContainText('packages/checkout');
  for (const [width, height] of [[320, 454], [360, 500], [360, 560]]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(300);
    const [who, asked, answers] = await tray.evaluate((e) => ['.decision-what > b', '.asked-for', '.decision-options'].map((c) => { const b = e.querySelector(c)!.getBoundingClientRect(); return { top: b.top, foot: b.bottom }; }));
    expect(asked.top, `under its name at ${width}x${height}`).toBeGreaterThanOrEqual(who.foot - 1);
    expect(answers.top, `over its answers at ${width}x${height}`).toBeGreaterThanOrEqual(asked.foot - 1);
    await page.screenshot({ path: test.info().outputPath(`least-room-${width}x${height}.png`), animations: 'disabled' });
    await tray.locator('.tray-list').evaluate((e) => { e.scrollTop = e.scrollHeight; });
    await expect.poll(() => wrong(page, '[data-testid="needs-you"]', ['quick-approve', 'quick-deny']), { message: `scrolled to its answers at ${width}x${height}` }).toEqual([]);
  }
  await fleet.ok('POST', `/api/sessions/${s.id}/answer`, { choice: 3 });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && !x.pendingPermission), 20_000, 'refused');
  await ctx.close();
});

test('she asks in her own panel on a short phone: the question and its answers are whole in sight, a long one opens at its beginning and scrolls over answers that stay, and the line to her comes back', async ({ browser }) => {
  const her = await fleet.session('Lysica');
  const asks = async (text: string) => {
    await fleet.ok('POST', `/api/sessions/${her.id}/prompt`, { text });
    await fleet.waitFor((st) => st.sessions.some((s) => s.id === her.id && s.pendingPermission), 20_000, `she asks about ${text.slice(0, 30)}`);
  };
  const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 375, height: 553 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await login(page, fleet);
  await page.goto(`${new URL(page.url()).origin}/#/lysica`);
  await expect(page.getByTestId('lys-input')).toBeVisible();
  const yes = page.getByTestId('lys-allow'), box = page.getByTestId('lys-permission');
  /** How much of an element its scrolling box shows, from 0 to 1. */
  const inSight = (testId: string) => page.getByTestId(testId).evaluate((e) => {
    const r = e.getBoundingClientRect(), b = e.closest('.lys-ask')!.getBoundingClientRect();
    return Math.max(0, Math.min(r.bottom, b.bottom, innerHeight) - Math.max(r.top, b.top, 0)) / r.height;
  });
  await asks('create file hers-1.txt');
  await expect(box).toBeVisible();
  await expect.poll(() => inSight('lys-allow')).toBeGreaterThan(0.95);
  expect(await inSight('lys-asked')).toBeGreaterThan(0.95);
  // Every answer, none cut in its button: whatever the letters, a row that is too long goes on in a second one.
  expect(await box.evaluate((e) => [...e.querySelectorAll('.btn')].map((b) => [b.scrollWidth > b.clientWidth, b.getBoundingClientRect().bottom <= Math.min(e.getBoundingClientRect().bottom, innerHeight)]))).toEqual(Array(3).fill([false, true]));
  await page.screenshot({ path: test.info().outputPath('phone-she-asks.png'), animations: 'disabled' });
  await expect(yes).not.toHaveAttribute('aria-disabled', 'true');
  await yes.tap();
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === her.id && s.state === 'idle'), 20_000, 'allowed, and done');
  await expect(page.getByTestId('lys-input')).toBeVisible();
  await asks(`create file ${'deeper/'.repeat(200)}hers-2.txt`);
  await expect(box).toBeVisible();
  const words = box.getByTestId('asked-lines');
  // Nothing is scrolled here: what answers her is in sight as it comes, whatever she asks.
  for (const [width, height] of [[360, 640], [375, 553]]) {
    await page.setViewportSize({ width, height });
    expect(await words.evaluate((e) => [e.scrollTop, e.scrollHeight > e.clientHeight + 40]), 'too long for the screen, from its beginning').toEqual([0, true]);
    expect(await box.evaluate((e) => e.scrollHeight - e.clientHeight), 'only its words scroll').toBeLessThan(2);
    for (const answer of ['lys-allow', 'lys-deny', 'lys-allow-always']) expect(await inSight(answer), `${answer} at ${width}x${height}`).toBeGreaterThan(0.95);
    expect(await wrong(page, '[data-testid="lys-permission"]', ['lys-allow', 'lys-deny']), `${width}x${height}`).toEqual([]);
  }
  await page.screenshot({ path: test.info().outputPath('phone-she-asks-long.png'), animations: 'disabled' });
  // Two apps on one phone's screen: no higher than a phone on its side, and no wider than one held upright. A little wider than high, or a little higher than wide.
  for (const [width, height] of [[360, 340], [412, 400], [360, 361], [412, 430]]) {
    await page.setViewportSize({ width, height });
    await expect(page.locator('.lys-stage'), 'the question has her place too').toBeHidden();
    await expect.poll(() => wrong(page, '[data-testid="lys-permission"]', ['lys-allow', 'lys-deny']), { message: `${width}x${height}` }).toEqual([]);
    expect(await words.evaluate((e) => e.clientWidth), 'a command has a phone\'s width for its lines').toBeGreaterThan(240);
    await page.screenshot({ path: test.info().outputPath(`phone-she-asks-low-${width}x${height}.png`), animations: 'disabled' });
  }
  await page.setViewportSize({ width: 375, height: 553 });
  await words.evaluate((e) => { e.scrollTop = e.scrollHeight; });
  await expect(box.getByTestId('asked-more'), 'read to its end').toHaveText(/^\d+ lines? above$/);
  // The keyboard comes to them as the eye does: yes, no, and last the one that gives away more.
  await yes.focus();
  for (const next of ['lys-deny', 'lys-allow-always']) { await page.keyboard.press('Tab'); await expect(page.getByTestId(next)).toBeFocused(); }
  // And what stands over them takes no second row for one button.
  for (const width of [334, 345, 355]) {
    await page.setViewportSize({ width, height: 640 });
    expect(await page.locator('.lys-controls .pill').evaluateAll((b) => new Set(b.map((x) => Math.round(x.getBoundingClientRect().top))).size), `her three buttons in one row at ${width}`).toBe(1);
  }
  await page.setViewportSize({ width: 375, height: 553 });
  // A tap on the words shows all of it, and yes is under its end, where a scroll of the owner's reaches it (a script scrolls what no finger can).
  await box.getByTestId('asked-more').tap();
  await expect(box.getByTestId('asked-more')).toHaveCount(0);
  expect(await words.evaluate((e) => e.scrollHeight - e.clientHeight), 'nothing of it is hidden').toBeLessThanOrEqual(1);
  expect(await inSight('lys-allow'), 'too long for the screen').toBeLessThan(0.5);
  await words.hover({ position: { x: 20, y: 20 } });
  await page.mouse.wheel(0, 2000);
  await expect.poll(() => inSight('lys-allow'), { message: 'scrolled to' }).toBeGreaterThan(0.95);
  await expect.poll(() => wrong(page, '[data-testid="lys-permission"]', ['lys-allow']), { message: 'opened, and scrolled to its answers' }).toEqual([]);
  await page.screenshot({ path: test.info().outputPath('phone-she-asks-opened.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 1366, height: 600 });
  await expect.poll(() => box.evaluate((e) => [e.scrollHeight - e.clientHeight <= 1, e.clientHeight > .6 * e.closest('.lys-panel')!.clientHeight]), { message: 'on a laptop it takes the conversation\'s place, and nothing scrolls' }).toEqual([true, true]);
  await page.setViewportSize({ width: 375, height: 553 });
  await expect(yes).not.toHaveAttribute('aria-disabled', 'true');
  await yes.tap();
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === her.id && s.state === 'idle'), 20_000, 'and so is the long one');
  await ctx.close();
});

test('she wants to reach a website, on a short phone: what the yes that stops the asking allows is whole in sight wherever its button is, also while she drives every worker', async ({ browser }) => {
  const her = await fleet.session('Lysica');
  const page = await (await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 375, height: 553 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })).newPage();
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/lysica`);
  /** What of her question is not whole in sight, of these: a finger on its first and its last line would touch something else. */
  const hidden = (ids: string[]) => page.evaluate((all) => all.filter((id) => {
    const e = document.querySelector(`[data-testid="${id}"]`), b = e?.getBoundingClientRect();
    return !e || !b || ![b.top + 3, b.bottom - 3].every((y) => e.contains(document.elementFromPoint(b.x + 20, y)));
  }), ids);
  const stops = (host: string) => `The yes that stops asking: «Yes, and don't ask again for ${host}»`, unread = `${'a-long-name.'.repeat(8)}example.com`;
  for (const [host, says] of [...['api.github.com', 'my-shop-assets.s3.eu-central-1.amazonaws.com', `${'pictures-of-the-spring.'.repeat(3)}aws.example.com`].map((h) => [h, stops(h)]), [unread, 'Fleet cannot read what the yes that stops asking would allow: see its terminal']]) {
    await fleet.ok('POST', `/api/sessions/${her.id}/prompt`, { text: `reach ${host}` });
    for (const drive of [false, true]) {
      await fleet.ok('POST', '/api/lysica/drive', { drive });
      await expect(page.getByTestId('panel').getByTestId('lys-drive-warning')).toBeVisible({ visible: drive });
      for (const [width, height] of [[375, 553], [360, 560], [320, 568], [360, 592], [360, 650], [360, 690], [360, 701], [360, 810], [390, 844]]) {
        await page.setViewportSize({ width, height });
        await expect(page.getByTestId('lys-lasting')).toHaveText(says);
        await expect.poll(() => hidden(['lys-lasting', 'lys-allow', 'lys-deny', 'lys-allow-always']), { message: `${host} at ${width}x${height}, driving: ${drive}` }).toEqual([]);
        expect(await page.getByTestId('lys-permission').evaluate((e) => e.scrollHeight - e.clientHeight), 'nothing is scrolled to').toBeLessThan(2);
      }
      await page.setViewportSize({ width: 375, height: 553 });
      await page.screenshot({ path: test.info().outputPath(`phone-she-reaches-${host.length}-${drive}.png`), animations: 'disabled' });
    }
    await expect(page.getByTestId('lys-deny')).not.toHaveAttribute('aria-disabled', 'true');
    await page.getByTestId('lys-deny').tap();
    await fleet.waitFor((st) => st.sessions.some((s) => s.id === her.id && s.state === 'idle'), 20_000, 'refused');
  }
  await fleet.ok('POST', '/api/lysica/drive', { drive: false });
  await page.context().close();
});

test('a worker that wants to reach two websites asks for each by its name on a phone, and a plan reads as a plan', async ({ browser }) => {
  const { id } = await fleet.session('site');
  const ask = async (text: string, tool: string) => {
    await fleet.ok('POST', `/api/sessions/${id}/prompt`, { text });
    await fleet.waitFor((st) => st.sessions.some((s) => s.id === id && s.pendingPermission?.tool === tool), 20_000, text);
  };
  const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await login(page, fleet);
  const card = page.getByTestId('needs-you').getByTestId('need-site'), yes = card.getByTestId('quick-approve');
  const tap = async () => { await expect(yes).not.toHaveAttribute('aria-disabled', 'true'); await yes.tap(); };
  /** Whether what is asked in there is set in a terminal's letters, and where its lines break. */
  const letters = (where: Locator) => where.getByTestId('asked-lines').evaluate((e) => [getComputedStyle(e).fontFamily.includes('monospace'), getComputedStyle(e).wordBreak]);
  await ask('reach files.example.com other.example.com', 'the network');
  await expect(card).toContainText('Wants to reach files.example.com');
  expect(await letters(card.getByTestId('decision-exact')), 'a name alone stands as a command does').toEqual([true, 'break-all']);
  await page.screenshot({ path: test.info().outputPath('phone-website.png'), animations: 'disabled' });
  await tap();
  await expect(card).toContainText('Wants to reach other.example.com');
  // In its own panel, beside the yes that stops the asking, what that one allows; and the audit log keeps it.
  await page.goto(`${fleet.url}/#/session/${id}`);
  const more = page.getByTestId('perm-2');
  await expect(page.getByTestId('perm-asked')).toHaveText('Wants to reach other.example.com');
  await expect(page.getByTestId('perm-lasting')).toHaveText('The yes that stops asking: «Yes, and don\'t ask again for other.example.com»');
  expect(await letters(page.getByTestId('perm-asked')), 'and so is what is said of a website').toEqual([false, 'normal']);
  await expect(more).not.toHaveAttribute('aria-disabled', 'true');
  await page.screenshot({ path: test.info().outputPath('phone-website-panel.png'), animations: 'disabled' });
  await more.tap();
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === id && s.state === 'idle' && s.lastMessage === 'Reached files.example.com, other.example.com'), 20_000, 'both reached');
  const answers = (await fleet.ok<{ events: FleetEvent[] }>('GET', '/api/audit?limit=100')).events.filter((e) => e.kind === 'audit.answer' && e.sessionId === id && (e.data as { permission: { tool: string } }).permission.tool === 'the network').map((e) => e.data as { choice: number; permission: { summary: string; always?: string } });
  expect(answers.map((a) => [a.choice, a.permission.summary, a.permission.always]).sort()).toEqual([
    [1, 'files.example.com', 'Yes, and don\'t ask again for files.example.com'], [2, 'other.example.com', 'Yes, and don\'t ask again for other.example.com'],
  ]);
  await page.goto(`${fleet.url}/#/`);
  await ask('plan fill the table', 'ExitPlanMode');
  await expect(card).toContainText('Wants to go ahead with its plan:\nfill the table');
  expect(await letters(card.getByTestId('decision-exact')), 'a plan is words').toEqual([false, 'normal']);
  await page.screenshot({ path: test.info().outputPath('phone-plan.png'), animations: 'disabled' });
  await tap();
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === id && s.lastMessage === 'Plan approved'), 20_000, 'the plan goes on');
  await ctx.close();
});

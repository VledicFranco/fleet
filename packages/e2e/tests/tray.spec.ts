// The tray while the page moves under a finger (UX.md rule 2): the sheet on a phone stands over the conversation with Lysica, which is
// under the canvas there. Where that is her line alone her words stand over it and push the sheet up, closing them lets it down, and no
// tap that was on its way answers another question; what she asks herself is answered in that conversation (her-question.spec.ts).
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import type { DecisionCard, SessionInfo } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { commandWrong, login, turn } from '../src/ui.ts';

let fleet: Fleet;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  await fleet.loggedInAccount('alpha', 'main');
  for (const name of ['api', 'site', 'notes']) await fleet.readyWorker('alpha', name);
  await fleet.readyLysica();
});
test.afterAll(async () => { await fleet?.stop(); });

test('her words move the folded sheet while a finger is on its way to it, and so does closing them: that tap answers nothing', async ({ browser }) => {
  const her = await fleet.session('Lysica');
  const asking = (st: { sessions: SessionInfo[] }) => st.sessions.filter((s) => s.pendingPermission);
  for (const name of ['api', 'site', 'notes']) await fleet.ok('POST', `/api/sessions/${(await fleet.session(name)).id}/prompt`, { text: `create file ${name}-moved.txt` });
  await fleet.waitFor((st) => asking(st).length === 3, 60_000, 'three permissions');
  const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 });
  const page = await ctx.newPage();
  await login(page, fleet);
  // Folded, the sheet stands on her line and shows the first of them with its answers; opened, it lies over her conversation and nothing she says moves it.
  const yes = page.getByTestId('needs-you').getByTestId('quick-approve');
  await expect(yes).toHaveCount(1);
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
      if (!document.querySelector('[data-testid="lys-said"]') === there) return;
      seen.disconnect();
      press();
      setTimeout(press, 120);
    }).observe(document.body, { childList: true, subtree: true });
  }, { there, at });
  const twice = () => expect.poll(() => page.evaluate(() => (window as unknown as { pressed: number }).pressed)).toBe(2);
  await expect(yes.first(), 'it has stood there long enough to be read').not.toHaveAttribute('aria-disabled', 'true');
  const stood = await middle();
  await pressAs(true, stood);
  await fleet.ok('POST', `/api/sessions/${her.id}/prompt`, { text: 'one\ntwo\nthree\nfour' });
  await twice();
  await expect(page.getByTestId('lys-said')).toContainText('four');
  await expect(yes.first()).not.toHaveAttribute('aria-disabled', 'true');
  const pushed = await middle();
  expect(stood.y - pushed.y, 'four lines of hers push the sheet up').toBeGreaterThan(60);
  await page.screenshot({ path: test.info().outputPath('phone-sheet-pushed.png'), animations: 'disabled' });
  // A second tap on the × of her words finds the sheet, which has come down into their place.
  await pressAs(false, pushed);
  await page.getByTestId('lys-said-close').tap();
  await twice();
  await page.waitForTimeout(1500);
  expect(asking(await fleet.state()), 'nothing that nobody read was answered').toHaveLength(3);
  // Opened, the sheet lies over her conversation, which is out of sight: what she says then moves no answer, and stands over her line once that is back.
  await page.getByTestId('needs-you-toggle').tap();
  await expect(yes).toHaveCount(3);
  await expect(page.getByTestId('chat-pane')).toBeHidden();
  await expect(yes.first()).not.toHaveAttribute('aria-disabled', 'true');
  const open = await middle();
  await fleet.ok('POST', `/api/sessions/${her.id}/prompt`, { text: 'five\nsix\nseven\neight' });
  await expect.poll(async () => (await fleet.session('Lysica')).lastMessage).toContain('eight');
  await page.waitForTimeout(500);
  expect(await middle(), 'her words move nothing of the open sheet').toEqual(open);
  await page.getByTestId('needs-you-toggle').tap();
  await expect(yes).toHaveCount(1);
  await expect(page.getByTestId('lys-said')).toContainText('eight');
  await page.getByTestId('lys-said-close').tap();
  await expect(page.getByTestId('lys-said')).toHaveCount(0);
  // And once it stands, one ordinary tap answers one.
  await yes.first().tap();
  await fleet.waitFor((st) => asking(st).length === 2, 60_000, 'one of them answered');
  // The open sheet empties, answered elsewhere: it is open only while something waits. The next question stands folded on her line, not over her conversation.
  await page.getByTestId('needs-you-toggle').tap();
  await expect(yes).toHaveCount(2);
  for (const s of asking(await fleet.state())) await fleet.ok('POST', `/api/sessions/${s.id}/answer`, { choice: 1 });
  await fleet.waitFor((st) => asking(st).length === 0, 60_000, 'all answered');
  await expect(yes).toHaveCount(0);
  await expect(page.getByTestId('chat-pane')).toBeVisible();
  await fleet.ok('POST', `/api/sessions/${(await fleet.session('api')).id}/prompt`, { text: 'create file api-later.txt' });
  await expect(yes).toHaveCount(1);
  await expect(page.getByTestId('needs-you-toggle'), 'the next question finds the sheet folded').toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('chat-pane'), 'her line under it').toBeVisible();
  for (const s of asking(await fleet.waitFor((st) => asking(st).length === 1, 60_000, 'it asks again'))) await fleet.ok('POST', `/api/sessions/${s.id}/answer`, { choice: 1 });
  await fleet.waitFor((st) => asking(st).length === 0, 60_000, 'all answered');
  await ctx.close();
});

test('a phone that is turned while something waits keeps its map and its tray, before and after the session that asks was open', async ({ browser }) => {
  const s = await fleet.session('api');
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'create file turned.txt' });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.pendingPermission), 60_000, 'it asks');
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
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && !x.pendingPermission), 60_000, 'refused');
});

test('H-21 AC-1 AC-2 AC-3: a decision asked while the phone was in the pocket without a network is in front as it is looked at again, no tap that was on its way answers it, and while it is looked at the next one waits behind', async ({ browser }) => {
  const s = await fleet.session('api'), until = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
  const ask = (what: string, hours: number) => fleet.ok<DecisionCard>('POST', '/api/cards', { what, why: 'Its tests pass.', recommend: 'now', undo: 'One click puts the old page back.', until: until(hours), options: [{ id: 'now', label: 'Put it online', cost: 'a minute offline' }, { id: 'later', label: 'Wait for tomorrow', cost: 'nothing' }] });
  const state = async (c: DecisionCard) => (await fleet.ok<DecisionCard>('GET', `/api/cards/${c.id}`)).state;
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'create file pocket.txt' });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.pendingPermission), 60_000, 'it asks');
  for (const [width, height] of [[390, 844], [360, 640]]) {
    const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage(), tray = page.getByTestId('needs-you'), size = `${width}x${height}`;
    await login(page, fleet);
    await expect(tray.getByTestId('need-api')).toBeVisible();
    await expect(tray.getByTestId('quick-approve')).not.toHaveAttribute('aria-disabled', 'true');
    await turn(page, true);
    await ctx.setOffline(true);
    const first = await ask('Put the new shop page online tonight?', 20);
    await page.waitForTimeout(500);
    await expect(tray.getByTestId('need-api')).toBeVisible();
    // Told in the step in which the card comes to the front: what lies there is pressed then, and until 300 ms after.
    const pressed = await page.evaluateHandle(() => ({ over: new Promise<number>((done) => {
      const from = document.querySelector('[data-testid="quick-approve"]')!.getBoundingClientRect(), [x, y] = [from.x + from.width / 2, from.y + from.height / 2];
      let taps = 0;
      new MutationObserver((_, seen) => {
        if (!document.querySelector('[data-testid="needs-you"] [data-testid="decision-card"]')) return;
        seen.disconnect();
        const press = () => { taps++; document.elementFromPoint(x, y)?.closest('button')?.click(); document.querySelector<HTMLElement>('[data-testid="card-option-now"]')?.click(); };
        press();
        for (const ms of [100, 200, 300]) setTimeout(press, ms);
        setTimeout(() => done(taps), 320);
      }).observe(document.body, { childList: true, subtree: true });
    }) }));
    await turn(page, false);
    await ctx.setOffline(false);
    await expect(tray.getByTestId('decision-card'), `${size}: in front`).toContainText('Put the new shop page online', { timeout: 30_000 });
    expect(await pressed.evaluate((p) => p.over)).toBe(4);
    await expect(tray.getByTestId('need-api')).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath(`phone-back-${size}.png`), animations: 'disabled' });
    // It ends sooner, so the fixed order has it first; this one is being read.
    const next = await ask('Order the flour today?', 2);
    await expect(tray.getByTestId('needs-you-toggle')).toContainText('3');
    await expect(tray.getByTestId('decision-card'), `${size}: it moves for no other`).toContainText('Put the new shop page online');
    expect(await Promise.all([first, next].map(state)), 'nothing that nobody read was answered').toEqual(['open', 'open']);
    await tray.getByTestId('card-option-later').tap();
    await expect.poll(() => state(first)).toBe('answered');
    await expect(tray.getByTestId('decision-card')).toContainText('Order the flour today?');
    expect(await state(next)).toBe('open');
    await fleet.ok('POST', `/api/cards/${next.id}/answer`, { option: 'later' });
    await ctx.close();
  }
  await fleet.ok('POST', `/api/sessions/${s.id}/answer`, { choice: 3 });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && !x.pendingPermission), 60_000, 'refused');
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
  await fleet.waitFor((st) => st.sessions.some((s) => s.name === 'orders' && s.state === 'idle'), 60_000, 'let in');
  await expect(tray).toHaveCount(0);
  // A decision card of ordinary size takes no more of the screen than it did when its name and its question ran on in one line.
  const card = await fleet.ok<{ id: string }>('POST', '/api/cards', { what: 'Put the new shop page online tonight?', why: 'Its tests pass.', recommend: 'now', undo: 'One click puts the old page back.', until: new Date(Date.now() + 3_600_000).toISOString(),
    options: [{ id: 'now', label: 'Put it online', cost: 'a minute offline' }, { id: 'later', label: 'Wait for tomorrow', cost: 'one more night of lost orders' }] });
  await expect(tray.getByTestId('decision-card')).toContainText(/Answer by 1[12]:\d\d/);
  await page.screenshot({ path: test.info().outputPath('phone-card.png'), animations: 'disabled' });
  const asked = await drawn();
  expect([asked.louder, asked.over]).toEqual([true, true]);
  expect(asked.sheet).toBeLessThanOrEqual(246);
  // Under the sheet her line stands alone: a finger finds the line her conversation is dragged by in 43 px, up to the sheet's answers, and takes nothing of them (UX.md, «On a touch screen»).
  expect(await page.getByTestId('chat-grip').evaluate((g) => {
    const b = g.getBoundingClientRect(), x = b.left + b.width / 2, reach = -parseFloat(getComputedStyle(g, '::before').top), answers = [...document.querySelectorAll('[data-testid="needs-you"] .decision-options .btn')];
    return { high: Math.round(b.height + reach), found: [b.top - reach + 1, b.top - 1, b.bottom - 1].every((y) => g.contains(document.elementFromPoint(x, y))), answers: answers.length, whole: answers.every((e) => { const r = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(r.left + r.width / 2, r.bottom - 1)); }) };
  })).toEqual({ high: 43, found: true, answers: 2, whole: true });
  await fleet.ok('POST', `/api/cards/${card.id}/answer`, { option: 'later' });
  await ctx.close();
});

test('a worker asks about a file whose path is as long as the screen: on a short phone yes and no stay in sight, in the folded sheet and in its own panel, and what is not whole over them says so at every height', async ({ browser }) => {
  const s = await fleet.session('notes'), file = `${'packages/checkout-and-payments/'.repeat(25)}price.ts`;
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: `create file ${file}` });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.pendingPermission), 60_000, 'it asks');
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
  // On its side the answers are under the path: a finger on it goes to its end, and on to them.
  await page.setViewportSize({ width: 640, height: 360 });
  await page.goto(`${fleet.url}/#/`);
  await page.goto(`${fleet.url}/#/session/${s.id}`);
  const lying = page.getByTestId('permission-panel').getByTestId('asked-lines');
  await expect(lying).toContainText('packages/checkout');
  const onPath = async () => { const b = (await lying.boundingBox())!; await page.mouse.move(b.x + b.width / 2, b.y + b.height - 20); };
  await onPath();
  for (let i = 0; i < 40 && (await covered(['perm-1', 'perm-3', 'perm-2'])).length; i++) { await page.mouse.wheel(0, 40); await page.waitForTimeout(100); await onPath(); }
  expect(await covered(['perm-1', 'perm-3', 'perm-2']), 'on its side, from the path to the answers').toEqual([]);
  expect(await lying.evaluate((e) => e.scrollHeight - e.clientHeight - e.scrollTop), 'and the path was read to its end on the way').toBeLessThan(2);
  await page.setViewportSize({ width: 360, height: 780 });
  // A window can have any height: over more than a line's, a pixel at a time, a part of it never looks like the whole.
  for (const [root, hash, answers] of [[sheet, '#/', ['quick-approve', 'quick-deny']], [panel, `#/session/${s.id}`, ['perm-1', 'perm-3']]] as const) {
    await page.goto(`${fleet.url}/${hash}`);
    await expect(page.locator(root).getByTestId('asked-more')).toBeVisible();
    await expect.poll(() => commandWrong(page, root, [...answers])).toEqual([]);
    for (let height = 640; height < 660; height++) {
      await page.setViewportSize({ width: 360, height });
      await expect.poll(() => commandWrong(page, root, [...answers]), { message: `${root} at 360x${height}` }).toEqual([]);
    }
  }
  // A tap on the words, or Enter, shows all of it where it stands, and its answers under its end. The keyboard goes with it, and its place is seen.
  for (const [root, hash] of [[panel, `#/session/${s.id}`], [sheet, '#/']]) {
    await page.goto(`${fleet.url}/${hash}`);
    const at = page.locator(root), lines = at.getByTestId('asked-lines');
    if (root === panel) { await at.getByTestId('asked-more').focus(); await page.keyboard.press('Enter'); } else await at.getByTestId('asked-more').tap();
    await expect(at.getByTestId('asked-more')).toHaveCount(0);
    await expect(lines).toBeFocused();
    expect(await lines.evaluate((e) => { const { outlineStyle, outlineWidth } = getComputedStyle(e); return outlineStyle === 'none' ? 'no line' : `${outlineStyle} ${outlineWidth}`; })).toBe(root === panel ? 'solid 2px' : 'no line');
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
  await expect.poll(() => commandWrong(page, sheet, ['quick-approve', 'quick-deny']), { message: 'in the open sheet' }).toEqual([]);
  await page.screenshot({ path: test.info().outputPath('long-path-open.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 1366, height: 768 });
  await expect.poll(() => commandWrong(page, sheet, ['quick-approve', 'quick-deny']), { message: 'on a laptop' }).toEqual([]);
  await page.screenshot({ path: test.info().outputPath('long-path-laptop.png'), animations: 'disabled' });
  await fleet.ok('POST', `/api/sessions/${s.id}/answer`, { choice: 3 });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && !x.pendingPermission), 60_000, 'refused');
  await ctx.close();
});

test('the window\'s height changes, as a phone\'s address bar does it, just as the hub tells of the session that asks: the map and the tray stay', async ({ browser }) => {
  const { id } = await fleet.session('notes');
  await fleet.ok('POST', `/api/sessions/${id}/prompt`, { text: 'create file bar.txt' });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === id && x.pendingPermission), 60_000, 'it asks');
  const s = await fleet.session('notes');
  const ctx = await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block', viewport: { width: 390, height: 801 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  let tell!: (session: SessionInfo) => void, told = false;
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const hub = ws.connectToServer();
    tell = (session) => { told = true; ws.send(JSON.stringify({ t: 'session', session })); };
    ws.onMessage((m) => hub.send(m));
    // Once this test tells of the session the hub does not: its own word would put the real question back over the last of them.
    hub.onMessage((m) => { if (!told || (JSON.parse(String(m)) as { t: string }).t !== 'session') ws.send(m); });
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
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === id && !x.pendingPermission), 60_000, 'refused');
  await ctx.close();
});

test('in the opened tray every word of what is asked ends inside its card: a permission\'s, which go on under the card\'s arrow, and those of a question of Claude\'s own, whose two buttons are in sight as the tray opens', async ({ browser }) => {
  const s = await fleet.readyWorker('alpha', 'supplier'), at = new Date().toISOString();
  const summary = 'Which supplier shall the shop use from now on, when the old one raises what it asks for by a tenth in the new year? It decides what the prices are read from.\n1. The one we have, at the higher price\n2. The cheaper one, which delivers a day later\n3. Both, each for what it does best';
  const out: string[] = [];
  for (const [width, height, touch] of [[390, 844, true], [360, 640, true], [740, 360, true], [740, 340, true], [844, 390, true], [1440, 900, false]] as const) {
    const ctx = await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block', viewport: { width, height }, ...(touch ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}) }), page = await ctx.newPage();
    let tell!: (tool: string) => void;
    await page.routeWebSocket(/\/ws$/, (ws) => {
      const hub = ws.connectToServer();
      // No stand-in for Claude Code draws such a question: this page alone is told of it, and of nothing the hub says of a session meanwhile.
      tell = (tool) => { ws.send(JSON.stringify({ t: 'session', session: { ...s, state: 'awaiting-permission', pendingPermission: { tool, summary, at } } })); };
      ws.onMessage((m) => hub.send(m));
      hub.onMessage((m) => { if (typeof m !== 'string' || (JSON.parse(m) as { t: string }).t !== 'session') ws.send(m); });
    });
    await login(page, fleet);
    await expect(page.getByTestId('session-card-supplier'), 'what the hub says of everything is there first').toBeAttached();
    const card = page.getByTestId('needs-you').getByTestId('need-supplier'), toggle = page.getByTestId('needs-you-toggle');
    for (const [tool, has] of [['Bash', 'quick-approve'], ['AskUserQuestion', 'quick-dismiss']] as const) {
      tell(tool);
      await expect(page.getByTestId('needs-you')).toBeVisible();
      if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
      await expect(card.getByTestId(has)).toBeAttached();
      const words = card.locator('.asked-for'), list = (await page.getByTestId('needs-you').locator('.tray-list').boundingBox())!, last = (await card.getByTestId(has).boundingBox())!;
      if (tool === 'AskUserQuestion' && last.y + last.height > list.y + list.height) out.push(`${width}x${height}: «Dismiss the question» ends ${Math.round(last.y + last.height - list.y - list.height)} px under what is in sight`);
      await words.scrollIntoViewIfNeeded();
      const past = await words.evaluate((e) => {
        const all = document.createRange(), card = e.closest('.decision')!.getBoundingClientRect(), list = e.closest('.tray-list')!.getBoundingClientRect();
        all.selectNodeContents(e);
        return Math.round(Math.max(...[e.getBoundingClientRect(), ...all.getClientRects()].map((r) => r.right)) - Math.min(card.right, list.right));
      });
      if (past > 0) out.push(`${tool} at ${width}x${height}: ${past} px past its card`);
      await page.screenshot({ path: test.info().outputPath(`words-${tool}-${width}x${height}.png`), animations: 'disabled' });
    }
    await ctx.close();
  }
  expect(out).toEqual([]);
  await fleet.ok('DELETE', `/api/sessions/${s.id}`);
});

test('the least room a folded sheet has, a long name in it and seven lines of hers over her line under it: no answer lies over what it allows, and all of it is reached', async ({ browser }) => {
  const s = await fleet.readyWorker('alpha', 'the-very-long-name-of-a-session-that-rewrites-the-importer-of-the-new-price-list'), her = await fleet.session('Lysica');
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: `create file ${'packages/checkout-and-payments/'.repeat(8)}price.ts` });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.pendingPermission), 60_000, 'it asks');
  const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 320, height: 454 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await login(page, fleet);
  await fleet.ok('POST', `/api/sessions/${her.id}/prompt`, { text: 'one\ntwo\nthree\nfour\nfive\nsix\nseven' });
  await expect(page.getByTestId('lys-said')).toContainText('seven');
  await expect(page.getByTestId('lys-said')).toBeVisible();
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
    await expect.poll(() => commandWrong(page, '[data-testid="needs-you"]', ['quick-approve', 'quick-deny']), { message: `scrolled to its answers at ${width}x${height}` }).toEqual([]);
  }
  await fleet.ok('POST', `/api/sessions/${s.id}/answer`, { choice: 3 });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && !x.pendingPermission), 60_000, 'refused');
  await ctx.close();
});

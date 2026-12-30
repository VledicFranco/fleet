// On a 360 px phone, what a session's panel and the list show of what somebody named stays on the screen and whole (UX.md,
// cut text): the Move-to menu beside a long account, a long browser profile's and secrets' chips, the terminal's title, what
// the timeline says of a long prompt, Continue login for a long account, and the banners of a folder to trust and of an
// account out of usage. A menu is the one thing that cuts, by itself, and its list shows each account whole (UX.md). Then
// what a phone's screen has room for: who asks first in the list, an audit log to read, a session's keys and prompt box, where its terminal
// stands as the owner types, what became there of the keys and of a long message, and, with the hub away, since when beside why.
import { test, expect, type Locator } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { encodeTermFrame, type AccountInfo, type SessionInfo, type TermSnapshot } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { covered, drawnIn, expectScreen, login, openSession } from '../src/ui.ts';

let fleet: Fleet;
test.beforeAll(async () => { fleet = await Fleet.start({ nodes: ['alpha'] }); });
test.afterAll(async () => { await fleet?.stop(); });

// The longest names the protocol takes, with nothing to break at: an account's 64 letters (messages.ts), a vault name's and a
// browser profile's 64 (names.ts).
const long = (start: string) => (start + 'AndTheCornerOfTheSquareAndItsStorefrontAndItsVansAndMore').slice(0, 64);
const MINE = long('WorkAccountForTheShop'), OTHER = long('SecondAccountForTheShop'), WAITS = long('ThirdAccountStillLogging');
const PROFILE = long('BrowserProfileForTheShop'), SECRETS = [long('SHOP_KEY_FOR_THE_TILL'), long('TILL_KEY_FOR_THE_SHOP')];
const SHORT = ['GITHUB_TOKEN', 'NPM_TOKEN', 'STRIPE_KEY'];
const NAME = 'TheCornerShopOfTheSquareAndItsStorefrontWorktree', FOLDER = 'TheCornerShopWorktreeForTheStorefrontAndTheVans';
const TRUST = 'TheBakeryOnTheCornerOfTheSquareAndItsNewStorefrontWhereTheVansWaitEveryDay';
const SAID = 'RemembertheordersofthecornershopfromMondaytoSundayandeveryvanthatcarriesthem';

test('a session\'s panel and the list keep what somebody named on a phone\'s screen, whole', async ({ page }) => {
  expect([MINE, OTHER, WAITS, PROFILE, ...SECRETS].map((n) => n.length)).toEqual([64, 64, 64, 64, 64, 64]);
  expect(TRUST.length, 'a folder longer than any name').toBeGreaterThan(64);
  const mine = await fleet.loggedInAccount('alpha', MINE);
  await fleet.loggedInAccount('alpha', OTHER);
  // A login left open: the list offers to continue it.
  const waits = await fleet.ok<AccountInfo>('POST', '/api/accounts', { nodeId: await fleet.nodeId('alpha'), name: WAITS });
  await fleet.ok('POST', `/api/accounts/${waits.id}/login`);
  for (const name of [...SECRETS, ...SHORT]) await fleet.ok('PUT', `/api/vault/${name}`, { value: 'x' });
  const cwd = path.join(fleet.root('alpha'), FOLDER);
  fs.mkdirSync(cwd, { recursive: true });
  const s = await fleet.readyWorker('alpha', NAME, { accountId: mine.id, cwd, autoRotate: false, secrets: [...SECRETS, ...SHORT], browser: { profile: PROFILE } });
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: SAID });
  await expect.poll(async () => (await fleet.session(NAME)).lastPrompt).toBe(SAID);

  await page.setViewportSize({ width: 360, height: 740 });
  await login(page, fleet);
  const panel = page.getByTestId('panel'), body = panel.locator('.panel-body');
  const sideways = () => body.evaluate((e) => e.scrollWidth - e.clientWidth);
  const whole = async (where: string, el: Locator, lines: 'wraps' | 'one' | 'any' = 'wraps') => {
    const said = `${where}: «${await el.textContent()}»`;
    // As it stays, at two looks in a row: what is beside it (the terminal, still attaching) may push it for a moment, or push it only then.
    let fit = 0;
    await expect(async () => {
      const before = fit, drawn = await drawnIn(el);
      fit = 0;
      if (lines === 'wraps') expect(drawn.lines, `${said} on more than one line`).toBeGreaterThan(1);
      if (lines === 'one') expect(drawn.lines, `${said} on one line`).toBe(1);
      expect(drawn.past, `${said} inside what holds it`).toBeLessThanOrEqual(1);
      expect(drawn.hidden, `${said} with nothing hidden at its foot`).toBeLessThanOrEqual(1);
      fit = before + 1;
      expect(fit, `${said} so at two looks in a row`).toBe(2);
    }).toPass({ timeout: 60_000 });
  };

  await openSession(page, fleet, s.id);
  // On a phone the controls are under Settings, closed: opened, nothing of them pushes the panel sideways either.
  await panel.getByTestId('session-settings').click();
  await expect(panel.getByTestId('handoff-account')).toBeVisible();
  await expect.poll(sideways, { message: 'how far the session\'s panel scrolls sideways' }).toBeLessThanOrEqual(1);
  // A setting a row: what it is at the left, what it is set to at the right, and its button there too when it has a line of its own.
  const rows = await panel.locator('.control').evaluateAll((all) => all.map((e) => { const [box, first, last] = [e, e.firstElementChild!, e.lastElementChild!].map((x) => x.getBoundingClientRect()); return [first.left, last.right, box.bottom].map(Math.round); }));
  expect(rows).toHaveLength(3);
  expect(new Set(rows.map(([left]) => left)).size, `the left edges of the settings: ${JSON.stringify(rows)}`).toBe(1);
  expect(new Set(rows.map(([, right]) => right)).size, `their right edges: ${JSON.stringify(rows)}`).toBe(1);
  expect((await panel.getByTestId('kill-session').boundingBox())!.y - rows[2][2], 'the space between the last of them and Stop').toBeGreaterThanOrEqual(7);
  await expect(panel.getByTestId('session-browser').locator('.chip')).toHaveText(`browser: ${PROFILE}`);
  await whole('the browser profile', panel.getByTestId('session-browser').locator('.chip'));
  // A long secret wraps; a short one moves to the next line whole, never broken into a narrow column.
  await expect(panel.getByTestId('session-secret')).toHaveText([...SECRETS, ...SHORT]);
  for (const [i, name] of [...SECRETS, ...SHORT].entries()) await whole(`the secret ${name}`, panel.getByTestId('session-secret').nth(i), SHORT.includes(name) ? 'one' : 'wraps');
  // Their key stays beside the first, never alone on a line above it.
  const key = (await panel.getByTestId('session-secrets').locator('svg').first().boundingBox())!, first = (await panel.getByTestId('session-secret').first().boundingBox())!;
  expect([key.y >= first.y - 1, key.y + key.height <= first.y + first.height + 1], `the key ${JSON.stringify(key)} beside its first secret ${JSON.stringify(first)}`).toEqual([true, true]);
  // Its name is the panel's title, whole, and stays in sight down at the terminal, which on a phone does not say it again.
  const name = panel.getByTestId('session-name');
  await expect(name).toHaveText(NAME);
  await expect(panel).toHaveAccessibleName(NAME);
  await whole('the session\'s name', name);
  expect(await name.evaluate((e) => e.getBoundingClientRect().width), 'the width of the session\'s name').toBeGreaterThanOrEqual(200);
  await expect(panel.locator('.term-title')).toBeHidden();
  await panel.getByTestId('fit-terminal').evaluate((e) => e.scrollIntoView({ block: 'start' }));
  expect(await body.evaluate((e) => e.scrollTop), 'the panel scrolled down to the terminal').toBeGreaterThan(100);
  await expect(name).toBeInViewport({ ratio: 1 });
  // Its button stays at the right, «attaching…» or not.
  const atRight = () => panel.getByTestId('fit-terminal').evaluate((b) => {
    const bar = b.parentElement!, st = getComputedStyle(bar);
    return Math.round(bar.getBoundingClientRect().right - bar.clientLeft - parseFloat(st.paddingRight) - b.getBoundingClientRect().right);
  });
  expect(Math.abs(await atRight()), 'how far «Fit to window» stands from the toolbar\'s right').toBeLessThanOrEqual(1);
  // The prompt is said by more than one event (it was sent, it was received): any one of them, as it is.
  const said = panel.getByTestId('session-events').locator('.ev-detail').filter({ hasText: new RegExp(`^${SAID}$`) }).first();
  await expect(said).toHaveText(SAID);
  await whole('what the timeline says of the prompt', said);
  // The menu cuts its own line and lists every account whole; it, and its control, stay on the screen.
  const menu = panel.getByTestId('handoff-account');
  await expect(menu.locator('option')).toContainText([OTHER]);
  await whole('the Move-to menu', menu, 'any');
  await whole('the Move-to control', menu.locator('..'), 'any');
  await whole('Hand off', panel.getByTestId('handoff-submit'), 'any');

  // A phone's bar keeps no button for the list (TopBar.tsx): it is opened by its route.
  await page.goto(`${fleet.url}/#/list`);
  const go = page.getByTestId('continue-login');
  await expect(go).toHaveText(`Continue login: ${WAITS}`);
  await expect.poll(sideways, { message: 'how far the list scrolls sideways' }).toBeLessThanOrEqual(1);
  await whole('Continue login', go);

  // The folder Claude Code asks the owner to trust.
  const folder = path.join(fleet.root('alpha'), TRUST);
  fs.mkdirSync(folder, { recursive: true });
  const asks = await fleet.ok<SessionInfo>('POST', '/api/sessions', { nodeId: await fleet.nodeId('alpha'), cwd: folder, name: 'bakery' });
  await expect.poll(async () => (await fleet.session('bakery')).gate).toBe('trust');
  await openSession(page, fleet, asks.id);
  await expect(panel.getByTestId('gate-banner')).toContainText(TRUST);
  await expect.poll(sideways, { message: 'how far the panel scrolls sideways at the trust question' }).toBeLessThanOrEqual(1);
  await whole('the folder to trust', panel.getByTestId('gate-banner').locator('code'), 'any');
  // As far from what is under it as from what is over it.
  expect(await panel.getByTestId('gate-banner').evaluate(async (e) => {
    await Promise.all([e, e.previousElementSibling!].flatMap((x) => x.getAnimations()).map((a) => a.finished));
    const b = e.getBoundingClientRect(), next = [...document.querySelectorAll('.session-main .term-pane, .session-main .card')].map((x) => x.getBoundingClientRect()).filter((r) => r.height).map((r) => r.top);
    return Math.round(Math.min(...next) - b.bottom) - Math.round(b.top - e.previousElementSibling!.getBoundingClientRect().bottom);
  }), 'the space under the question less the space over it, once it has come in').toBe(0);

  // The account whose usage ran out.
  fleet.setFakeUsage(mine, { weekPct: 100, sessionPct: 100 });
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'next step' });
  await expect.poll(async () => { const x = await fleet.session(NAME); return x.state === 'limited' || !!x.limitHit; }).toBe(true);
  await openSession(page, fleet, s.id);
  await expect(panel.getByTestId('limit-banner')).toContainText(MINE);
  await expect.poll(sideways, { message: 'how far the panel scrolls sideways at the usage limit' }).toBeLessThanOrEqual(1);
  // Its sentence is one: the account and what follows it stay together, wrapped inside the banner.
  await whole('the account out of usage', panel.getByTestId('limit-banner').locator('div').first());
  // Nothing but text lies between the account and what follows it, right behind it: a box of its own around the account (or
  // any element between them) was a flex item apart, which put the colon on the next line. (Where its line breaks is the browser's, so it is not what is checked.)
  const next = await panel.getByTestId('limit-banner').locator('div').first().evaluate((d, name) => {
    const texts: Text[] = [], walk = document.createTreeWalker(d, NodeFilter.SHOW_TEXT);
    for (let t = walk.nextNode(); t; t = walk.nextNode()) texts.push(t as Text);
    const at = texts.findIndex((t) => t.data.includes(name)), end = texts[at].data.indexOf(name) + name.length;
    const [node, i] = end < texts[at].data.length ? [texts[at], end] : [texts[at + 1], 0];
    return { char: node.data[i], beside: node.parentElement === d && texts[at].parentElement === d && (node === texts[at] || texts[at].nextSibling === node) };
  }, MINE);
  expect(next.beside, `«${next.char}» in the banner's sentence beside the account, in no box of its own`).toBe(true);
});

test('a dialog about a secret with the longest name says it whole, and keeps its close button and its words inside it, on a phone and on a computer', async ({ page }) => {
  const name = long('A_VERY_LONG_SECRET_NAME_FOR_THE_WAREHOUSE_API_');
  await fleet.ok('PUT', `/api/vault/${name}`, { value: 'x' });
  await login(page, fleet);
  for (const [width, height] of [[360, 640], [390, 844], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await page.goto(`${fleet.url}/#/vault`);
    for (const [opens, dialog] of [['vault-reveal', 'vault-reveal-dialog'], ['vault-delete', 'confirm-dialog']]) {
      await page.getByTestId(`vault-row-${name}`).getByTestId(opens).click();
      const box = page.getByTestId(dialog);
      await expect(box.getByRole('heading')).toContainText(name);
      const past = await box.evaluate(async (e) => {
        await Promise.all(e.getAnimations().map((a) => a.finished));
        const st = getComputedStyle(e), right = Math.min(e.getBoundingClientRect().right, innerWidth) - parseFloat(st.paddingRight);
        const words = document.createTreeWalker(e, NodeFilter.SHOW_TEXT), ends: Array<[string, number]> = [];
        for (let t = words.nextNode(); t; t = words.nextNode()) { const r = document.createRange(); r.selectNodeContents(t); for (const c of r.getClientRects()) ends.push([t.textContent!.slice(0, 20), c.right]); }
        for (const b of e.querySelectorAll('button')) ends.push([b.getAttribute('aria-label') ?? b.textContent!, b.getBoundingClientRect().right]);
        return ends.filter(([, x]) => x > right + 1);
      });
      expect(past, `${dialog} at ${width} × ${height}: what stands past its edge`).toEqual([]);
      await page.screenshot({ path: test.info().outputPath(`dialog-${opens}-${width}.png`), animations: 'disabled' });
      await box.getByTestId('modal-close').click();
      await expect(box).toHaveCount(0);
    }
  }
  await fleet.ok('DELETE', `/api/vault/${name}`);
});

test('the list on a phone: who asks you stands first and says what for, and no line of a row holds only its time', async ({ page }) => {
  const account = await fleet.loggedInAccount('alpha', 'main');
  const asks = await fleet.readyWorker('alpha', 'shop', { accountId: account.id });
  await fleet.readyWorker('alpha', 'later', { accountId: account.id });
  await fleet.ok('POST', '/api/cards', {
    sessionId: asks.id, what: 'Put the new page online?', why: 'Its tests pass.', recommend: 'now', undo: 'One click puts the old page back.',
    options: [{ id: 'now', label: 'Put it online', cost: 'a minute offline' }, { id: 'later', label: 'Wait', cost: 'nothing' }],
  });
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/list`);
  const row = page.getByTestId('session-row-shop');
  await expect(row.getByTestId('state-badge')).toHaveText('asks you');
  await expect(row.getByTestId('row-wants')).toHaveText('Asks you: Put the new page online?');
  // Both rest, and the other did something last.
  const order = await page.locator('.session-row').evaluateAll((all) => all.map((e) => e.getAttribute('data-testid')));
  expect(order.filter((id) => id === 'session-row-shop' || id === 'session-row-later')).toEqual(['session-row-shop', 'session-row-later']);
  await expect(page.getByTestId('session-row-later').getByTestId('session-takes')).toBeVisible();
  for (const width of [390, 360, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const alone = await page.locator('.session-row .meta').evaluateAll((all) => all.filter((meta) => {
      const at = (e: Element) => e.getBoundingClientRect(), last = meta.querySelector('.meta-last')!.lastElementChild!, time = at(last);
      return ![...meta.querySelectorAll('span')].some((e) => !e.contains(last) && at(e).width > 0 && at(e).top < time.bottom && at(e).bottom > time.top);
    }).map((meta) => meta.textContent));
    expect(alone, `rows whose time has a line of its own at ${width} px`).toEqual([]);
  }
});

test('beside every word for what a session asks its name is whole: on the map, and in the list on the narrowest phone', async ({ browser }) => {
  const s = await fleet.readyWorker('alpha', 'price-list', { accountId: (await fleet.loggedInAccount('alpha', 'prices')).id }), at = new Date().toISOString();
  const ASKS: Array<Partial<SessionInfo>> = [
    { state: 'gate', gate: 'trust', otherFolder: true }, { state: 'gate', gate: 'trust' }, { state: 'gate', gate: 'other' }, { state: 'gate', gate: 'login' }, { state: 'gate', gate: 'onboarding' },
    { state: 'limited', limitHit: { at, message: 'Claude usage limit reached.' } }, { state: 'awaiting-permission', pendingPermission: { tool: 'Write', summary: 'a.txt', at } },
  ];
  const ctx = await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block' });
  const page = await ctx.newPage();
  let tell!: (more: Partial<SessionInfo>) => void;
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const hub = ws.connectToServer();
    tell = (more) => { ws.send(JSON.stringify({ t: 'session', session: { ...s, ...more } })); };
    ws.onMessage((m) => hub.send(m));
    // What the hub itself says of a session would put what it really does back over what this test tells.
    hub.onMessage((m) => { if ((JSON.parse(String(m)) as { t: string }).t !== 'session') ws.send(m); });
  });
  await login(page, fleet);
  const cut: string[] = [];
  for (const [at, size, where, name] of [['', { width: 1440, height: 900 }, 'session-card-price-list', '.mc-name'], ['list', { width: 320, height: 568 }, 'session-row-price-list', '.session-title']] as const) {
    await page.setViewportSize(size);
    await page.goto(`${fleet.url}/#/${at}`);
    const badge = page.getByTestId(where).getByTestId('state-badge');
    for (const asks of ASKS) {
      const was = await badge.textContent();
      tell(asks);
      await expect(badge, 'each says another word than the one before it').not.toHaveText(was!);
      const { past, lines } = await page.getByTestId(where).locator(name).evaluate((e) => { const all = document.createRange(); all.selectNodeContents(e); return { past: e.scrollWidth - e.clientWidth, lines: new Set([...all.getClientRects()].map((r) => Math.round(r.top))).size }; });
      if (past > 0 || lines > 1) cut.push(`${where} beside «${await badge.textContent()}»: ${past} px of its name cut, on ${lines} lines`);
    }
  }
  await ctx.close();
  await fleet.ok('DELETE', `/api/sessions/${s.id}`); // a computer takes eight, and the tests after this one start theirs
  expect(cut).toEqual([]);
});

test('the audit log on a phone: what was done, by whom, to which session and when each have room, and Fleet\'s own name for it begins the details', async ({ page }) => {
  const account = await fleet.loggedInAccount('alpha', 'books');
  const s = await fleet.readyWorker('alpha', 'storefront', { accountId: account.id });
  const card = await fleet.ok<{ id: string }>('POST', '/api/cards', {
    sessionId: s.id, what: 'Put the new page online?', why: 'Its tests pass.', recommend: 'now', undo: 'One click puts the old page back.',
    options: [{ id: 'now', label: 'Put it online', cost: 'a minute offline' }, { id: 'later', label: 'Wait', cost: 'nothing' }],
  });
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/audit`);
  const row = page.locator('[data-testid="audit-row"][data-kind="audit.card.create"]').filter({ hasText: 'storefront' });
  await expect(row.getByTestId('audit-kind')).toBeVisible();
  // On a wide screen the cells of a row stand on one middle, however many lines each has.
  const middles = await row.locator('.chip, [data-testid="audit-kind"]').first().evaluate((chip) => [chip, chip.closest('tr')!].map((e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; }));
  expect(Math.abs(middles[0] - middles[1]), 'how far who did it stands from the middle of its row').toBeLessThanOrEqual(2);
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(row.getByTestId('audit-kind')).toBeHidden();
    expect(await row.locator('td').last().evaluate((e) => getComputedStyle(e, '::before').content), 'Fleet\'s own name for it').toMatch(/^"card\.create"? /);
    // One that was about no session has its time at the left, and no empty half before it.
    const alone = page.locator('[data-testid="audit-row"]:has(.audit-none)').first();
    expect(await alone.evaluate((e) => Math.round(e.querySelector('td')!.getBoundingClientRect().left - e.querySelector('td:last-child')!.getBoundingClientRect().left)), `at ${width} px`).toBe(0);
    const cells = await row.locator('td').evaluateAll((all) => all.map((e) => { const r = e.getBoundingClientRect(); return { says: e.textContent!, left: Math.round(r.left), right: Math.round(r.right), width: r.width }; }));
    const [when, who, what, session, details] = cells;
    for (const c of [when, what, session, details]) expect(c.width, `«${c.says}» at ${width} px`).toBeGreaterThanOrEqual(60);
    for (const i of [0, 3]) expect((await drawnIn(row.locator('td').nth(i))).lines, `the lines of «${cells[i].says}» at ${width} px`).toBe(1);
    expect([who.right, when.right], 'who and when end where the details do').toEqual([details.right, details.right]);
    expect([what.left, session.left], 'what and where begin where they do').toEqual([details.left, details.left]);
    expect(details.says, 'the question before the card\'s id').toMatch(new RegExp(`^what=Put the new page online\\?.*${card.id}`));
  }
  expect(await page.getByTestId('panel').locator('.panel-body').evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
});

test('as a session\'s page opens on a phone its keys and its prompt box are in sight, whole: under a long answer, on a phone on its side, and with a permission asked, whose answers they never cover', async ({ page }) => {
  await login(page, fleet);
  const s = await fleet.readyWorker('alpha', 'foot');
  const opens = async (what: string, sizes: Array<[number, number]>) => {
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await page.goto(`${fleet.url}/#/`);
      await openSession(page, fleet, s.id);
      for (const id of what === 'a long answer' ? ['composer'] : what === 'a website' ? ['composer', 'perm-1', 'perm-lasting'] : ['composer', 'perm-1']) await expect(page.getByTestId(id)).toBeAttached();
      await expect.poll(() => covered(page), { message: `${what}, at ${width} × ${height}` }).toEqual([]);
      expect(await page.locator('.panel-body').evaluate((e) => e.scrollTop), 'as it opens').toBe(0);
      await page.screenshot({ path: test.info().outputPath(`foot-${what.replaceAll(' ', '-')}-${width}.png`), animations: 'disabled' });
    }
  };
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: `The shelves\n\n${'It lists each lamp with its price and the shelf it stands on. '.repeat(9)}` });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.state === 'idle' && !!x.lastMessage?.startsWith('Echo: The shelves')), 60_000, 'its long answer');
  await opens('a long answer', [[360, 640], [390, 664], [390, 844], [844, 390]]);
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: `create file ${'shelves-and-lamps/'.repeat(30)}list.txt` });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.state === 'awaiting-permission'), 60_000, 'its permission');
  await opens('a permission', [[360, 640], [390, 664], [390, 844]]);
  await fleet.ok('POST', `/api/sessions/${s.id}/answer`, { choice: 3 });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.state === 'idle'), 60_000, 'refused');
  // What the yes that stops the asking allows stands over the answers and never scrolls: with a long name they still clear the keys.
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'reach my-shop-assets.s3.eu-central-1.amazonaws.com' });
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.state === 'awaiting-permission'), 60_000, 'its website');
  await opens('a website', [[360, 640], [390, 664], [390, 844]]);
  await fleet.ok('DELETE', `/api/sessions/${s.id}`);
});

test('a phone on its side: nothing of a dialog or a panel is under the camera or the rounded corners, and a quiet button keeps its words on one line', async ({ page }) => {
  await login(page, fleet);
  await page.setViewportSize({ width: 844, height: 390 });
  const device = await page.context().newCDPSession(page);
  await device.send('Emulation.setSafeAreaInsetsOverride' as never, { insets: { left: 47, right: 47, bottom: 21 } } as never);
  const inside = (what: string, el: Locator) => expect(async () => { const b = (await el.boundingBox())!; expect([b.x >= 47, b.x + b.width <= 844 - 47], `${what}: ${JSON.stringify(b)}`).toEqual([true, true]); }).toPass({ timeout: 60_000 });
  await page.keyboard.press('n');
  await inside('New session', page.getByTestId('new-session-dialog'));
  await page.keyboard.press('Escape');
  for (const name of ['audit', 'accounts']) {
    await page.goto(`${fleet.url}/#/${name}`);
    const panel = page.getByTestId('panel');
    await inside(`the title of ${name}`, panel.locator('h1'));
    await inside(`the close button of ${name}`, panel.getByTestId('back-to-fleet'));
    await inside(`what ${name} holds`, panel.locator('.card, .account').first());
  }
  // A quiet button beside long words, as a card's «Opens in Settings» is.
  const quiet = page.getByTestId('panel').locator('.quiet-lent');
  await page.locator('.panel-body').evaluate((e) => e.insertAdjacentHTML('afterbegin', `<div class="row gap"><span>${'words that go on and on '.repeat(12)}</span><button class="link-btn quiet-lent">Opens in Settings</button></div>`));
  expect((await drawnIn(quiet)).lines).toBe(1);
});

/** How much of it is really in sight, with nothing over it. */
const seen = (el: Locator) => el.evaluate((e) => {
  const r = e.getBoundingClientRect(), at = [0.05, 0.25, 0.5, 0.75, 0.95];
  const on = at.flatMap((x) => at.map((y) => document.elementFromPoint(r.left + r.width * x, r.top + r.height * y))).filter((top) => top && e.contains(top));
  return on.length / 25;
});

test('the network goes while the owner types in a session on a phone: what became of the keys is in sight, and so is the line to look at; a long message that is sent again leaves the page its room', async ({ page, context }) => {
  const account = await fleet.loggedInAccount('alpha', 'van');
  const s = await fleet.readyWorker('alpha', 'oven', { accountId: account.id });
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'Say in a few words how the build of the shop went, and what is left to do' });
  await expect.poll(async () => (await fleet.session('oven')).lastMessage ?? '').toContain('Echo');
  const typed = async () => ((await fleet.ok<{ text: string }>('GET', `/api/sessions/${s.id}/screen`)).text.split('\n').findLast((l) => l.startsWith('❯')) ?? '').slice(1).trim();
  /** The terminal's line with the prompt, where a finger would find it: true when nothing lies over it, or else what lies there and where all of it stands. */
  const promptInSight = () => page.evaluate(() => {
    const screen = document.querySelector('.xterm-screen')!, r = screen.getBoundingClientRect(), t = (window as unknown as { __fleetTerm: { screen: () => string; rows: number } }).__fleetTerm;
    const y = r.top + ((t.screen().split('\n').findLastIndex((l) => l.startsWith('❯')) + 0.5) * r.height) / t.rows;
    const found = document.elementFromPoint(r.left + 60, y);
    if (found?.closest('.xterm')) return true;
    const at = (what: string) => { const e = document.querySelector(what), b = e?.getBoundingClientRect(); return e && b ? `${what} ${Math.round(b.top)}-${Math.round(b.bottom)} scrolled ${Math.round(e.scrollTop)}/${e.scrollHeight - e.clientHeight}` : `no ${what}`; };
    return [`the line at ${Math.round(y)}, under ${found ? found.closest('[data-testid]')?.getAttribute('data-testid') ?? found.className : 'nothing'}`,
      ...['.panel-body', '.session-header', '.term-wrap', '.xterm-screen', '.session-foot', '[data-testid="keys-lost"]', '[data-testid="terminal-error"]', '[data-testid="session-offline"]'].map(at)].join('; ');
  });
  await login(page, fleet);
  for (const [width, height] of [[390, 844], [360, 640]]) {
    const at = `${width}x${height}`;
    await page.setViewportSize({ width, height });
    await openSession(page, fleet, s.id);
    await expectScreen(page, /❯/);
    await page.getByTestId('terminal-frame').click(); // not what it holds, whose middle is out of sight at the right
    await page.keyboard.type('put out');
    await expect.poll(typed).toBe('put out');
    await context.setOffline(true);
    await page.keyboard.type(' none');
    const note = page.getByTestId('keys-lost'), goOn = page.getByTestId('keys-go-on');
    await expect(note).toContainText('none are sent now');
    await expect.poll(() => seen(note), `${at}, away`).toBe(1);
    await context.setOffline(false);
    await expect(goOn).toBeEnabled();
    await page.keyboard.type(' the lamps');
    await expect(note).toContainText('none were sent since');
    await expect.poll(() => seen(note), `${at}, back`).toBe(1);
    expect(await seen(goOn), `${at}: all but its round corners`).toBeGreaterThan(0.8);
    await expect.poll(promptInSight, `${at}: the line to look at`).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`keys-lost-${at}.png`) });
    // What was typed as the network went may have got there or not: that is what the owner looks for. What followed it did not.
    const stands = await typed();
    expect(stands, 'no hole in it').toMatch(/^put out( none?| no?)?$/);
    // A press that lands as the page moves under it, by what the timeline gets just now, is not taken: the next one is.
    await expect(async () => {
      await expect(goOn).not.toHaveAttribute('aria-disabled', 'true');
      await goOn.click();
      await expect(note).toHaveCount(0, { timeout: 1000 });
    }).toPass({ timeout: 60_000 });
    await page.keyboard.type(' all');
    await expect.poll(typed).toBe(`${stands} all`);
    await fleet.ok('POST', `/api/sessions/${s.id}/keys`, { data: '\x7f'.repeat(20) });
    // A message of many sentences that never gets there: while it is sent again, its words lie over no more than a corner of the page.
    const long = 'The build of the shop went well, but for the till: look at it once more, and tell me what is left to do before we open. '.repeat(11);
    await page.route('**/api/sessions/*/prompt', (r) => r.abort());
    await page.getByTestId('composer').fill(long);
    await page.getByTestId('composer-send').click();
    const looking = page.getByTestId('composer-looking');
    await expect(looking).toContainText('The build of the shop went well');
    await expect(looking.getByRole('status'), 'a screen reader is not read all of it').toHaveText('Fleet keeps trying. It goes in only once:');
    await page.screenshot({ path: test.info().outputPath(`looking-${at}.png`) });
    expect((await page.locator('.composer-wrap').boundingBox())!.height, at).toBeLessThan(180);
    await page.unroute('**/api/sessions/*/prompt');
    await expect(looking).toHaveCount(0);
    await expect(page.getByTestId('composer')).toHaveValue('');
    await expect.poll(async () => { const now = await fleet.session('oven'); return now.state === 'idle' && now.lastPrompt?.startsWith('The build of the shop went well'); }).toBe(true);
  }
  await fleet.ok('DELETE', `/api/sessions/${s.id}`); // the computer takes eight, and the next test needs one
});

test('a space typed while the cursor of a session stands at the top of its screen leaves its terminal at its end, and who scrolls away stays there', async ({ page }) => {
  const s = await fleet.readyWorker('alpha', 'lamps', { accountId: (await fleet.loggedInAccount('alpha', 'lamps')).id });
  let snapshot: TermSnapshot | undefined, tell!: (m: string | Buffer) => void;
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const hub = ws.connectToServer();
    tell = (m) => ws.send(m);
    ws.onMessage((m) => hub.send(m));
    hub.onMessage((m) => { if (typeof m === 'string' && m.includes('"t":"term.snapshot"')) snapshot = JSON.parse(m) as TermSnapshot; ws.send(m); });
  });
  await login(page, fleet);
  await page.setViewportSize({ width: 360, height: 640 });
  await openSession(page, fleet, s.id);
  await expectScreen(page, /❯/);
  const frame = page.getByTestId('terminal-frame'), field = page.locator('.xterm-helper-textarea');
  const fromEnd = () => frame.evaluate((e) => Math.round(e.scrollHeight - e.clientHeight - e.scrollTop));
  await frame.click();
  await expect.poll(fromEnd).toBe(0);
  // The network is back while Claude Code draws: what it holds comes whole, and then the end of that drawing, which puts the cursor back where the
  // terminal, begun anew, was never told to keep it. Its number is one the hub gives to nothing.
  tell(JSON.stringify(snapshot));
  tell(Buffer.from(encodeTermFrame({ sessionId: s.id, seq: snapshot!.seq + 0.5, data: '\x1b8' })));
  await expect(field).toHaveCSS('top', '0px');
  expect(await fromEnd(), 'before a key').toBe(0);
  await page.keyboard.type(' lamps');
  await expectScreen(page, /❯\s+lamps/);
  await expect.poll(fromEnd, 'the end of the terminal').toBe(0);
  // In a frame of its own: until one is drawn after a key, what moves is the browser's doing.
  await frame.evaluate((e) => new Promise<void>((done) => { requestAnimationFrame(() => { e.scrollTop = 0; done(); }); }));
  await page.keyboard.type('x');
  await expectScreen(page, /lampsx/);
  expect(await frame.evaluate((e) => e.scrollTop), 'who scrolled up').toBe(0);
  await fleet.ok('DELETE', `/api/sessions/${s.id}`);
});

test('the hub away: a phone says since when, in words, and what failed for it stands under that, never over it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const account = await fleet.loggedInAccount('alpha', 'desk');
  const s = await fleet.readyWorker('alpha', 'till', { accountId: account.id });
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'create file a.txt' });
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/session/${s.id}`);
  await expect(page.getByTestId('perm-1')).toBeEnabled();
  await fleet.stopHub();
  try {
    const note = page.getByTestId('panel-lost');
    await expect(note).toBeVisible();
    await expect(page.getByTestId('perm-1')).toBeDisabled();
    // In another panel, opened while it is away, too.
    await page.evaluate(() => { location.hash = '#/accounts'; });
    await expect(note).toBeVisible();
    await page.getByTestId('account-menu-desk').click();
    await page.getByTestId('account-probe-desk').click();
    const toast = page.getByTestId('toast').filter({ hasText: 'that did not work' });
    await expect(toast).toContainText('Fleet is out of reach: nothing came back.');
    for (const [width, height] of [[390, 844], [360, 640], [844, 390]]) {
      await page.setViewportSize({ width, height });
      await expect(note, `${width}x${height}`).toBeInViewport({ ratio: 1 });
      await expect(note.locator('.hud-note-text')).toBeInViewport({ ratio: 1 });
      const a = (await note.boundingBox())!, b = (await toast.boundingBox())!;
      expect(a.y + a.height <= b.y || b.y + b.height <= a.y || a.x + a.width <= b.x || b.x + b.width <= a.x, `the note ${JSON.stringify(a)} and the toast ${JSON.stringify(b)} apart at ${width}x${height}`).toBe(true);
    }
  } finally { await fleet.startHub(); }
});

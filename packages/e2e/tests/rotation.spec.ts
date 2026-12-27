// The owner's primary use case (RFC §4.6 / D-2): several of their own accounts on a computer; when one
// depletes, work moves to another with headroom — automatically or with one click; and the map ties each session to its
// account and shows a move (H-14).
import { test, expect, type Browser, type Page } from '@playwright/test';
import { Fleet } from '../src/harness.ts';
import { login, openPanel, openSession, expectScreen } from '../src/ui.ts';
import type { AccountInfo, SessionInfo } from '@fleet/protocol';

let fleet: Fleet;
let personal: AccountInfo;
let work: AccountInfo;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  personal = await fleet.loggedInAccount('alpha', 'personal');
  work = await fleet.loggedInAccount('alpha', 'work');
});
test.afterAll(async () => { await fleet?.stop(); });
test.describe.configure({ mode: 'serial' });

test('usage probe (/usage panel, no tokens) fills the meters; new sessions go to the account with most headroom', async ({ page }) => {
  fleet.setFakeUsage(personal, { weekPct: 70, sessionPct: 20 });
  fleet.setFakeUsage(work, { weekPct: 15, sessionPct: 5 });
  await login(page, fleet);
  await openPanel(page, 'accounts');
  for (const name of ['personal', 'work']) {
    await page.getByTestId(`account-menu-${name}`).click();
    await page.getByTestId(`account-probe-${name}`).click();
  }
  await expect(page.getByTestId('account-row-personal')).toContainText('70%');
  await expect(page.getByTestId('account-row-work')).toContainText('15%');
  await page.screenshot({ path: test.info().outputPath('accounts-usage.png'), fullPage: true });
  const s = await fleet.readyWorker('alpha', 'auto-picked');
  expect(s.accountId).toBe(work.id);
});

test('auto-rotate: account hits its limit mid-task -> session hands off to the other account and continues the same conversation', async ({ page }) => {
  // Start on "personal" explicitly, with auto-rotate on.
  const s = await fleet.readyWorker('alpha', 'long-task', { accountId: personal.id, autoRotate: true });
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'step one' });
  await expect.poll(async () => (await fleet.session('long-task')).lastMessage).toBe('Echo: step one');
  await login(page, fleet);
  await openSession(page, fleet, s.id);
  // personal runs dry.
  fleet.setFakeUsage(personal, { weekPct: 100, sessionPct: 100 });
  await page.getByTestId('composer').fill('step two');
  await page.getByTestId('composer-send').click();
  await expect.poll(async () => (await fleet.account('personal')).status).toBe('depleted');
  // Rotation: same session id, now on "work", resumed with --resume and nudged with "continue".
  await expect.poll(async () => { const x = await fleet.session('long-task'); return `${x.accountId}|${x.lastMessage}`; }).toBe(`${work.id}|Echo: continue`);
  const after = await fleet.session('long-task');
  expect(after.id).toBe(s.id);
  expect(after.previousAccounts).toContain(personal.id);
  // The resumed TUI shows the earlier conversation (transcript was carried over to the new account).
  await expectScreen(page, /Echo: step one/);
  await expect(page.getByTestId('session-account')).toContainText('work');
  // The two accounts are two logins, and nobody was there as it went over: its page says so (ADR-036).
  await expect(page.getByTestId('session-events').locator('li', { hasText: 'Started again under another login than before' })).toHaveText([/the login of the account work/]);
  await page.screenshot({ path: test.info().outputPath('after-rotation.png') });
  const kinds = (await fleet.state()).events.map((e) => e.kind);
  for (const k of ['account.depleted', 'session.handoff', 'rotation.complete', 'session.trust.auto']) expect(kinds).toContain(k);
});

test('depleted accounts are skipped when placing new sessions; with none left the hub says so', async () => {
  const s = await fleet.readyWorker('alpha', 'placed-after-depletion');
  expect(s.accountId).toBe(work.id);
  fleet.setFakeUsage(work, { weekPct: 100, sessionPct: 100 });
  await fleet.ok('POST', `/api/accounts/${work.id}/probe`);
  expect((await fleet.account('work')).status).toBe('depleted');
  const none = await fleet.api<{ error: string }>('POST', '/api/sessions', { nodeId: await fleet.nodeId('alpha'), cwd: fleet.root('alpha') });
  expect(none.status).toBe(409);
  expect(none.data.error).toMatch(/no ready account/);
});

test('reset: a probe showing headroom brings an account back; manual hand-off from the UI', async ({ page }) => {
  fleet.setFakeUsage(personal, { weekPct: 3, sessionPct: 1 });
  await fleet.ok('POST', `/api/accounts/${personal.id}/probe`);
  expect((await fleet.account('personal')).status).toBe('ready');
  const s = await fleet.session('placed-after-depletion');
  await login(page, fleet);
  await openSession(page, fleet, s.id);
  await page.getByTestId('handoff-account').selectOption(personal.id);
  await page.getByTestId('handoff-submit').click();
  await expect(page.getByTestId('session-account')).toContainText('personal');
  await expect(page.getByTestId('panel').getByTestId('state-badge')).toHaveText(/idle/);
  await page.getByTestId('composer').fill('still the same session');
  await page.getByTestId('composer-send').click();
  await expect(page.getByTestId('session-last-message')).toContainText('Echo: still the same session');
});

test('one handoff of a session at a time: a second asked meanwhile (by a new release of the hub, say) is refused', async () => {
  const s = await fleet.session('placed-after-depletion');
  expect(s.accountId).toBe(personal.id);
  const [a, b] = await Promise.all([
    fleet.api<{ error?: string; accountId?: string }>('POST', `/api/sessions/${s.id}/handoff`, { accountId: work.id }),
    fleet.api<{ error?: string; accountId?: string }>('POST', `/api/sessions/${s.id}/handoff`, { accountId: work.id }),
  ]);
  const [won, lost] = a.status === 200 ? [a, b] : [b, a];
  expect(won.status).toBe(200);
  expect(won.data.accountId).toBe(work.id);
  expect(lost.status).toBe(409);
  expect(lost.data.error).toMatch(/a handoff of this session is already under way/);
  await expect.poll(async () => (await fleet.session('placed-after-depletion')).state).toBe('idle');
  expect((await fleet.session('placed-after-depletion')).previousAccounts, 'handed off once: work, personal, now work').toEqual([work.id, personal.id]);
});

// ---- the map (H-14): on the fleet the tests above leave, three sessions on «work», which is out of usage, and none on «personal»
interface Screen { width: number; height: number; touch?: boolean }
const SCREENS: Screen[] = [{ width: 1440, height: 900 }, { width: 1180, height: 820, touch: true }, { width: 390, height: 844, touch: true }, { width: 360, height: 640, touch: true }];
/** The map on such a screen, without motion unless asked for, and with a clock the test moves on. */
async function mapOn(browser: Browser, s: Screen, motion = false): Promise<Page> {
  const ctx = await browser.newContext({ reducedMotion: motion ? 'no-preference' : 'reduce', viewport: { width: s.width, height: s.height }, ...(s.touch ? { hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : {}) });
  // Not every browser's click says whether a finger or a mouse made it: here none does.
  await ctx.addInitScript(() => addEventListener('click', (e) => Object.defineProperty(e, 'pointerType', { value: undefined }), true));
  const page = await ctx.newPage();
  await page.clock.install();
  await login(page, fleet);
  await expect(page.getByTestId('session-card-long-task')).toBeInViewport();
  return page;
}
const map = (page: Page) => page.getByTestId('fleet-map');
/** Every tie drawn: which, and how far its ends are from the left edge of its two cards, half-way down, in pixels of the screen. */
const drawn = (page: Page) => page.getByTestId('tie').evaluateAll((all) => all.map((e) => {
  const path = e as unknown as SVGPathElement, on = path.getScreenCTM()!;
  const off = (at: DOMPoint, card: string) => { const p = at.matrixTransform(on), b = document.querySelector(`[data-id="${card}"]`)!.getBoundingClientRect(); return Math.round(Math.hypot(p.x - b.x, p.y - b.y - b.height / 2)); };
  const { how, from, to } = path.dataset as Record<string, string>;
  return { how, from, to, off: [off(path.getPointAtLength(0), from), off(path.getPointAtLength(path.getTotalLength()), to)] };
}));
/** Every session's and account's card as it is seen from here: its words, and those that are cut or lie outside of it. */
const cards = (page: Page) => page.locator('.mc-session, .mc-account').evaluateAll((all) => all.map((card) => {
  const face = card.querySelector<HTMLElement>('.mc-mid-text')!, b = card.getBoundingClientRect();
  const bad = [face, ...face.querySelectorAll<HTMLElement>('b, small, .use')].filter((e) => { const r = e.getBoundingClientRect(); return r.top < b.top || r.bottom > b.bottom || r.right > b.right || e.scrollWidth > e.clientWidth + 1; });
  // An account's two figures are a line together, each its label and its number.
  const says = [...face.children].flatMap((e) => (e.matches('.mc-uses') ? [...e.children] : [e])).map((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' '));
  return { says, bad: bad.map((e) => e.innerText) };
}));

for (const s of SCREENS) {
  test(`H-14 AC-1 at ${s.width}x${s.height}: at rest the cards say which account each session runs on and what is used of it, and no line is drawn; a look at an account ties each of its sessions to it`, async ({ browser }) => {
    const page = await mapOn(browser, s);
    for (let i = 0; i < 8 && (await map(page).getAttribute('data-distance')) !== 'mid'; i++) await page.keyboard.press('-');
    await expect(map(page)).toHaveAttribute('data-distance', 'mid');
    const seen = await cards(page);
    expect(seen.flatMap((c) => c.bad), 'cut, or outside of its card').toEqual([]);
    const running = (await fleet.state()).sessions.filter((x) => x.role === 'worker' && x.state !== 'exited');
    expect(running.map((x) => x.accountId), 'the fleet the tests above leave').toEqual([work.id, work.id, work.id]);
    const spare = (await fleet.account('personal')).usage!;
    expect(seen.map((c) => c.says.map((w) => w.replace(/^read .*/, 'read …'))).sort()).toEqual([...running.map((x) => [x.name, 'work']), ['personal', `Week ${Math.round(spare.weekPct!)}%`, `5 h ${Math.round(spare.sessionPct!)}%`, 'read …'], ['work', 'Week 100%', '5 h 100%', 'out of usage']].sort());
    expect(await drawn(page), 'at rest').toEqual([]);
    await page.screenshot({ path: test.info().outputPath('rest.png') });

    const account = page.getByTestId('account-card-work').getByTestId('card-open');
    if (s.touch) {
      // A tap opens its page, and the ties are there when the owner is back.
      await account.tap();
      await page.clock.runFor(1000);
      await page.getByTestId('back-to-fleet').tap();
      await expect(page.getByTestId('panel')).toHaveCount(0);
    } else {
      await account.hover();
      await page.clock.runFor(200);
    }
    const ties = running.map((x) => ({ how: 'now', from: `s:${x.id}`, to: `a:${work.id}`, off: [0, 0] }));
    const byFrom = (a: { from: string }, b: { from: string }) => a.from.localeCompare(b.from);
    await expect.poll(async () => (await drawn(page)).sort(byFrom)).toEqual(ties.sort(byFrom));
    await page.screenshot({ path: test.info().outputPath('look.png') });
    // No line stays that nobody asks for: with a mouse once it is elsewhere, after a tap in 12 s or by one on the empty map.
    if (!s.touch) await page.mouse.move(5, s.height / 2);
    else if (s.width < 1000) await page.clock.runFor(13_000);
    else {
      const [x, y] = await page.evaluate(() => {
        for (let y = innerHeight - 1; y > 0; y -= 10) for (let x = 5; x < innerWidth; x += 10) if (document.elementFromPoint(x, y)?.matches('.react-flow__pane')) return [x, y];
        throw new Error('no empty place on the map');
      });
      // With the clock stopped, or the 12 s would end the look without it.
      await page.clock.pauseAt(await page.evaluate(() => Date.now() + 500));
      await expect(page.getByTestId('tie')).toHaveCount(ties.length);
      await page.touchscreen.tap(x, y);
    }
    await expect(page.getByTestId('tie')).toHaveCount(0);
    if (!s.touch) {
      // The keyboard's focus is a look too, for as long as it is there.
      await page.getByTestId('account-card-personal').getByTestId('card-open').focus();
      await page.keyboard.press('Tab');
      await expect(account).toBeFocused();
      await expect.poll(async () => (await drawn(page)).sort(byFrom)).toEqual(ties);
      await page.keyboard.press('Tab');
      await expect(page.getByTestId('tie')).toHaveCount(0);
    }
    await page.context().close();
  });
}

test('H-14 AC-2: a session that moves to another account shows it on a phone, with the accounts out of view too: from which to which on its card, the new tie and the old one dotted, for 12 s; nothing moves under reduced motion', async ({ browser }) => {
  const page = await mapOn(browser, { width: 390, height: 844, touch: true });
  const { id, name } = await fleet.session('auto-picked');
  const card = page.getByTestId(`session-card-${name}`), said = card.getByTestId('moved').filter({ visible: true });
  // A place on the map itself: what stands over it at its foot (what waits, her conversation) takes a wheel for itself.
  const ground = await page.evaluate(() => { for (let y = 80; y < innerHeight; y += 20) if (document.elementFromPoint(60, y)?.closest('.react-flow')) return y; return null; });
  expect(ground, 'the map is in reach of a finger').not.toBeNull();
  await page.mouse.move(60, ground!);
  for (let i = 0; i < 40 && await page.getByTestId('account-card-work').evaluate((e) => e.getBoundingClientRect().top < innerHeight); i++) { await page.mouse.wheel(0, -60); await page.clock.runFor(50); }
  await expect(page.getByTestId('account-card-work')).not.toBeInViewport();
  expect(await card.evaluate((e) => { const b = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(b.x + b.width / 2, b.bottom - 4)); }), 'its card is clear of what stands over the map').toBe(true);
  await expect(said).toHaveCount(0);
  await fleet.ok('POST', `/api/sessions/${id}/handoff`, { accountId: personal.id });
  await expect(said).toHaveText('work→personal');
  expect((await drawn(page)).map((t) => [t.how, t.from, t.to])).toEqual([['left', `s:${id}`, `a:${work.id}`], ['moved', `s:${id}`, `a:${personal.id}`]]);
  expect(await page.getByTestId('tie').evaluateAll((all) => all.flatMap((e) => e.getAnimations().map((a) => Number(a.effect!.getTiming().duration))).filter((ms) => ms > 1)), 'nothing is animated').toEqual([]);
  await page.screenshot({ path: test.info().outputPath('move-phone.png') });
  await page.clock.runFor(13_000);
  await expect(page.getByTestId('tie')).toHaveCount(0);
  await expect(said).toHaveCount(0);
  await expect(card.locator('.mc-mid')).toContainText('personal');
  await page.context().close();
});

test('H-14 AC-2: with motion the new tie draws itself once', async ({ browser }) => {
  await expect.poll(async () => (await fleet.session('auto-picked')).state).toBe('idle');
  const page = await mapOn(browser, { width: 1440, height: 900 }, true);
  const { id } = await fleet.session('auto-picked');
  await fleet.ok('POST', `/api/sessions/${id}/handoff`, { accountId: work.id });
  const drawing = (how: string) => page.locator(`[data-testid="tie"][data-how="${how}"]`).evaluateAll((all) => all.map((e) => e.getAnimations().map((a) => [(a as CSSAnimation).animationName, a.playState, a.effect!.getTiming().iterations])));
  await expect.poll(() => drawing('moved')).toEqual([[['tie-drawn', 'finished', 1]]]);
  expect(await drawing('left'), 'the old one stands').toEqual([[]]);
  await page.screenshot({ path: test.info().outputPath('move-desktop.png') });
  await page.context().close();
});

test('H-14 AC-2: a move made while the owner sees the map from far, where no card is drawn, shows for 12 s once they come nearer, and again as long after a dialog that lay over it', async ({ browser }) => {
  await expect.poll(async () => (await fleet.session('auto-picked')).state).toBe('idle');
  const page = await mapOn(browser, { width: 1440, height: 900 });
  const { id, name } = await fleet.session('auto-picked');
  const said = page.getByTestId(`session-card-${name}`).getByTestId('moved').filter({ visible: true });
  const go = async (key: string, to: string) => {
    for (let i = 0; i < 10 && (await map(page).getAttribute('data-distance')) !== to; i++) { await page.keyboard.press(key); await page.clock.runFor(50); }
    await expect(map(page)).toHaveAttribute('data-distance', to);
  };
  await go('-', 'far');
  await fleet.ok('POST', `/api/sessions/${id}/handoff`, { accountId: personal.id });
  await expect(page.getByTestId('tie'), 'the page knows of it, and shows none of it').toHaveCount(2);
  await expect(page.getByTestId('tie').filter({ visible: true })).toHaveCount(0);
  await expect(said).toHaveCount(0);
  await page.clock.runFor(60_000);
  await go('+', 'mid');
  await expect(said).toHaveText('work→personal');
  await expect(page.getByTestId('tie').filter({ visible: true })).toHaveCount(2);
  await page.screenshot({ path: test.info().outputPath('move-from-far.png') });
  await page.keyboard.press('n');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.clock.runFor(60_000);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(said, 'what a dialog covers is not looked at').toHaveText('work→personal');
  await page.clock.runFor(13_000);
  await expect(page.getByTestId('tie')).toHaveCount(0);
  await expect(said).toHaveCount(0);
  await page.context().close();
});

test('a session that went on after its account ran out stays on it, in the middle of its turn, when its terminal is fitted to a phone\'s width; the next limit moves it', async ({ browser }) => {
  const usage = async (weekPct: number, ...accounts: AccountInfo[]) => { for (const a of accounts) { fleet.setFakeUsage(a, { weekPct, sessionPct: 1 }); await fleet.ok('POST', `/api/accounts/${a.id}/probe`); } };
  const now = async () => { const x = await fleet.session('on-a-phone'); return `${x.state} on ${x.accountId === personal.id ? 'personal' : 'work'}: ${x.lastMessage}`; };
  await usage(3, personal);
  await usage(100, work);
  const s = await fleet.readyWorker('alpha', 'on-a-phone', { accountId: personal.id, autoRotate: true });
  // It runs out while no other account has anything left, so it stays; then both have, and the owner says go on.
  fleet.setFakeUsage(personal, { weekPct: 100, sessionPct: 1 });
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'step one' });
  await expect.poll(now).toBe('limited on personal: null');
  await usage(3, personal, work);
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'sleep 12000' });
  await expect.poll(now).toBe('busy on personal: null');
  const moves = async () => (await fleet.ok<{ events: Array<{ kind: string }> }>('GET', `/api/sessions/${s.id}/events?limit=200`)).events.filter((e) => e.kind === 'session.state' || e.kind === 'session.handoff').length;
  const before = await moves();

  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await login(page, fleet);
  await openSession(page, fleet, s.id);
  // As the page asks for a size, at the 47 columns that this phone has room for: narrower than the notice.
  await page.evaluate((sessionId) => {
    const ws = new WebSocket(`ws://${location.host}/ws`);
    ws.onopen = () => ws.send(JSON.stringify({ t: 'resize', sessionId, cols: 47, rows: 30 }));
  }, s.id);
  await expect.poll(async () => (await fleet.session('on-a-phone')).cols).toBe(47);
  await expectScreen(page, /You've hit your weekly limit · resets Dec\s*\n\s+16 at 10pm/);
  await page.screenshot({ path: test.info().outputPath('old-notice-on-a-phone.png') });
  await expect.poll(now).toBe('idle on personal: Echo: sleep 12000');
  expect(await moves(), 'its turn ended, and nothing else happened to it').toBe(before + 1);
  expect((await fleet.account('personal')).status).toBe('ready');

  fleet.setFakeUsage(personal, { weekPct: 100, sessionPct: 1 });
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'step two' });
  await expect.poll(now).toBe('idle on work: Echo: continue');
  await ctx.close();
});

test('no account left: the page says so and offers no switch, in the tray, on the session, under Lysica and in New session; once one has room again it offers it', async ({ page }) => {
  // Lysica on the account that stays longest, and she and the worker are told something once nothing is left.
  const { id: her } = await fleet.ok<SessionInfo>('POST', '/api/lysica', {});
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === her && (s.gate === 'trust' || s.state === 'idle')), 60_000, 'Lysica at her gate');
  if ((await fleet.session('Lysica')).gate === 'trust') await fleet.ok('POST', `/api/sessions/${her}/trust`);
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === her && s.state === 'idle'), 60_000, 'Lysica ready');
  const worker = (await fleet.session('placed-after-depletion')).id;
  for (const a of [personal, work]) { fleet.setFakeUsage(a, { weekPct: 100, sessionPct: 100 }); await fleet.ok('POST', `/api/accounts/${a.id}/probe`); }
  for (const a of ['personal', 'work']) await expect.poll(async () => (await fleet.account(a)).status, { message: a }).toBe('depleted');
  for (const id of [her, worker]) await fleet.ok('POST', `/api/sessions/${id}/prompt`, { text: 'go on, please' });
  await fleet.waitFor((st) => [her, worker].every((id) => st.sessions.some((s) => s.id === id && s.state === 'limited')), 60_000, 'both out of usage');

  await login(page, fleet);
  await page.goto(`${fleet.url}/#/`);
  const card = page.getByTestId('needs-you').locator('.decision').filter({ hasText: 'placed-after-depletion' });
  await expect(card).toContainText('No other account on its computer has usage left.');
  await expect(card.getByTestId('quick-handoff')).toHaveCount(0);
  await expect(page.getByTestId('lys-status')).toContainText(/Out of usage.*no other account is free/);
  await page.screenshot({ path: test.info().outputPath('none-left.png'), animations: 'disabled' });
  // On a phone the folded sheet says it too, without a tap.
  await page.setViewportSize({ width: 360, height: 640 });
  await expect(page.getByTestId('needs-you-toggle')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('needs-you').getByText('No other account on its computer has usage left.')).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: test.info().outputPath('none-left-phone.png'), animations: 'disabled' });
  await page.setViewportSize({ width: 1280, height: 720 });
  await openSession(page, fleet, worker);
  await expect(page.getByTestId('limit-banner')).toContainText('No other account on its computer has usage left.');
  await expect(page.getByTestId('limit-handoff')).toHaveCount(0);
  await expect(page.getByTestId('handoff-submit')).toBeDisabled();
  await page.goto(`${fleet.url}/#/`);
  await page.getByTestId('new-session').click();
  await expect(page.getByTestId('new-session-dialog')).toContainText(/No account is ready on alpha\..*(personal|work) is out of usage/);
  await expect(page.getByTestId('new-session-dialog')).not.toContainText('A session needs a logged-in Claude account');

  // One that only has to log in is what helps: it is named, and its login is one tap away.
  const third = await fleet.ok<AccountInfo>('POST', '/api/accounts', { nodeId: personal.nodeId, name: 'third' });
  await expect.poll(async () => (await fleet.account('third')).status).toBe('needs-login');
  await openSession(page, fleet, worker);
  await expect(page.getByTestId('limit-banner')).toContainText('third is not logged in to Claude.');
  await expect(page.getByTestId('limit-login')).toHaveText(/Log in to third/);
  await page.goto(`${fleet.url}/#/`);
  await expect(page.getByTestId('lys-status')).toContainText(/Out of usage.*third is not logged in/);
  await expect(card).toContainText('third is not logged in to Claude.');
  await card.getByTestId('need-login').click();
  await expect.poll(async () => { const login = (await fleet.state()).sessions.find((s) => s.accountId === third.id && s.role === 'login'); return login !== undefined && page.url().endsWith(`#/session/${login.id}`); }).toBe(true);
  const { id: login3 } = (await fleet.state()).sessions.find((s) => s.accountId === third.id && s.role === 'login')!;
  await fleet.ok('DELETE', `/api/sessions/${login3}`);
  await expect.poll(async () => (await fleet.state()).sessions.find((s) => s.id === login3)?.state ?? 'exited').toBe('exited');
  await fleet.ok('DELETE', `/api/accounts/${third.id}`);

  // One has room again: the switch is there, and works.
  fleet.setFakeUsage(personal, { weekPct: 3, sessionPct: 1 });
  await fleet.ok('POST', `/api/accounts/${personal.id}/probe`);
  expect((await fleet.account('personal')).status).toBe('ready');
  await page.goto(`${fleet.url}/#/`);
  if ((await fleet.session('placed-after-depletion')).accountId !== personal.id) await card.getByTestId('quick-handoff').click();
  await expect.poll(async () => (await fleet.session('placed-after-depletion')).accountId).toBe(personal.id);
});

test('two ran out on one account and the first goes on: the other is still told that a word is enough, in the tray, on its page and under Lysica, until that account runs out once more', async ({ page }) => {
  const hour = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString(), hit = (h: number, message: string) => ({ at: hour(h), message });
  const worker = await fleet.session('placed-after-depletion'), first = await fleet.session('auto-picked');
  /** What the hub says, five hours later: the account's figures are of the window that the first one's word began. */
  let again: ReturnType<typeof hit> | null = null;
  const later = <T extends { id: string }>(x: T): T => (x.id === personal.id ? { ...x, status: 'ready', depletedUntil: null, usage: { sessionPct: 2, sessionResetsAt: hour(4.5), weekPct: 60, weekResetsAt: hour(50), observedAt: hour(0), source: 'statusline' } }
    : x.id === work.id ? { ...x, status: 'depleted', depletedUntil: hour(3), usage: null }
      : x.id === first.id ? { ...x, accountId: personal.id, state: 'exited', limitHit: again }
        : x.id === worker.id || (x as { role?: string }).role === 'supervisor' ? { ...x, accountId: personal.id, state: 'limited', limitHit: hit(-2, "You've hit your session limit · resets 3am (UTC)") } : x);
  await page.routeWebSocket(/\/ws$/, (ws) => {
    const hub = ws.connectToServer();
    hub.onMessage((m) => {
      if (typeof m !== 'string') { ws.send(m); return; }
      const said = JSON.parse(m) as { t: string; accounts?: AccountInfo[]; sessions?: SessionInfo[]; account?: AccountInfo; session?: SessionInfo };
      if (said.t === 'fleet') { said.accounts = said.accounts!.map(later); said.sessions = said.sessions!.map(later); }
      if (said.t === 'account') said.account = later(said.account!);
      if (said.t === 'session') said.session = later(said.session!);
      ws.send(JSON.stringify(said));
    });
  });
  await login(page, fleet);
  for (const [ran, helps, hers] of [
    [null, 'Its account has usage again: tell it to go on.', 'Has usage again'],
    [hit(-0.1, "You've hit your session limit · resets 8am (UTC)"), 'once its own has some again (resets 8am (UTC)).', 'Out of usage · resets 8am (UTC), no other account is free'],
  ] as const) {
    again = ran;
    await page.goto(`${fleet.url}/#/`);
    await page.reload();
    await expect(page.getByTestId('needs-you').locator('.decision').filter({ hasText: worker.name })).toContainText(helps);
    await expect(page.getByTestId('lys-status')).toContainText(hers);
    await page.screenshot({ path: test.info().outputPath(`${ran ? 'once-more' : 'goes-on'}.png`), animations: 'disabled' });
    await openSession(page, fleet, worker.id);
    await expect(page.getByTestId('limit-banner')).toContainText(helps);
    await expect(page.getByTestId('handoff-account').locator('option').first()).toHaveText('None has usage left');
  }
});

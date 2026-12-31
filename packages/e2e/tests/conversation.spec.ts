// Lysica on a phone (UX.md «What asks, and what Lysica says»): what comes never takes away what is being read, a long answer is
// shown from its beginning, the width is for the words, why she cannot wake is said whole, and Send never leaves the
// screen, nor why words to her came back. Last, with a mouse: her line has the keys as she wakes (UX.md, rule 10).
import { test, expect, type Browser, type Page } from '@playwright/test';
import { Fleet } from '../src/harness.ts';
import { login, picture, waitsForHistory } from '../src/ui.ts';

// It routes requests, which a page the service worker has taken can slip past (README, «Boundary»).
test.use({ serviceWorkers: 'block' });

let fleet: Fleet;
let her: string;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  await fleet.loggedInAccount('alpha', 'main');
  her = (await fleet.readyLysica()).id;
});
test.afterAll(async () => { await fleet?.stop(); });

/** Her page on a phone, with an earlier conversation of ten questions and answers. `first`: before it is opened. `late`: until when that conversation is on its way. */
async function phone(browser: Browser, size: { width: number; height: number }, first?: (page: Page) => Promise<void>, late?: Promise<void>, reducedMotion: 'reduce' | 'no-preference' = 'reduce'): Promise<Page> {
  const ctx = await browser.newContext({ reducedMotion, serviceWorkers: 'block', viewport: size, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  if (late) await waitsForHistory(page);
  // Before the page is there: her conversation is beside the canvas from the first address on, and asks for its history at once.
  await page.route('**/api/sessions/*/events*', async (route) => {
    await late;
    const res = await route.fetch();
    const body = (await res.json()) as { events: object[] };
    const at = '2026-01-01T09:30:15Z', sessionId = her;
    body.events.unshift(...Array.from({ length: 10 }, (_, k) => [
      { id: k / 100, kind: 'hook.UserPromptSubmit', at, sessionId, data: { prompt: `Question ${k}?`, sentBy: 'human' } },
      { id: k / 100 + 0.001, kind: 'hook.PreToolUse', at, sessionId, data: { tool: 'Bash', input: 'git log --oneline' } },
      { id: k / 100 + 0.002, kind: 'hook.Stop', at, sessionId, data: { lastMessage: `Answer ${k}: ${'so many words that they go on over the width of a phone, '.repeat(4)}` } },
    ]).flat());
    await route.fulfill({ status: res.status(), json: body });
  });
  await login(page, fleet);
  if (first) { await first(page); await page.reload(); }
  await page.goto(`${fleet.url}/#/lysica`);
  await expect(page.getByTestId('lys-thread')).toHaveAttribute('data-history', late ? 'loading' : 'loaded');
  return page;
}
const says = (text: string) => fleet.ok('POST', `/api/sessions/${her}/prompt`, { text });
const stands = (page: Page) => page.getByTestId('lys-thread').evaluate((e) => ({ top: Math.round(e.scrollTop), left: Math.round(e.scrollHeight - e.clientHeight - e.scrollTop) }));

test('it opens at its very end also when its last answer has a sticker, which comes after the words; a table\'s heads are whole words', async ({ browser }) => {
  await says('thanks');
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === her && s.state === 'idle' && s.lastMessage === 'Echo: thanks'), 60_000, 'her answer');
  let art = () => undefined as void;
  const page = await phone(browser, { width: 390, height: 844 }, async (p) => {
    const late = new Promise<void>((r) => { art = r; });
    await p.route('**/manifest.json', async (route) => { await late; await route.continue(); });
  });
  await expect(page.getByTestId('lys-her').last()).toContainText('Echo: thanks');
  await expect.poll(async () => (await stands(page)).left).toBeLessThan(3);
  art();
  await expect(page.locator('.lys-msg.her').last().locator('img').last()).toBeVisible();
  await page.waitForFunction(() => [...document.images].every((i) => i.complete));
  await expect.poll(async () => (await stands(page)).left, 'under its end once the sticker is there').toBeLessThan(3);
  await expect(page.locator('.lys-msg.her').last().locator('time')).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: test.info().outputPath('phone-sticker.png'), animations: 'disabled' });
  await says('done\n\n| File | Lines | Why |\n|---|---|---|\n| the-importer-of-the-new-price-list/read-every-price-of-the-spring.ts | 214 | It reads each price, and says which it could not |');
  // In her answer: what was asked holds the same table.
  const heads = page.getByTestId('lys-her').last().locator('.lys-table th');
  await expect(heads).toHaveCount(3);
  for (const width of [1440, 1024]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await heads.evaluateAll((all) => all.map((e) => { const r = document.createRange(); r.selectNodeContents(e); return [e.textContent, new Set([...r.getClientRects()].map((c) => Math.round(c.top))).size]; })), `at ${width} px`).toEqual([['File', 1], ['Lines', 1], ['Why', 1]]);
  }
  await page.context().close();
});

test('reading back in her conversation, an answer that comes moves nothing: «New» says it came and goes there; at its end the conversation follows, a long answer from its first line', async ({ browser }) => {
  const page = await phone(browser, { width: 390, height: 844 });
  await expect.poll(async () => (await stands(page)).left, 'it opens at its end').toBeLessThan(3);
  await page.getByTestId('lys-thread').evaluate((e) => { e.scrollTop = 300; });
  await says('is it green?');
  await expect(page.getByTestId('lys-new')).toBeVisible();
  await expect(page.getByTestId('lys-thread')).toContainText('Echo: is it green?');
  await expect(page.getByTestId('lys-status')).toHaveAttribute('data-state', 'idle');
  expect((await stands(page)).top).toBe(300);
  await page.screenshot({ path: test.info().outputPath('phone-new.png'), animations: 'disabled' });
  await page.getByTestId('lys-new').tap();
  await expect(page.getByTestId('lys-her').last()).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId('lys-new')).toHaveCount(0);
  await expect.poll(async () => (await stands(page)).left).toBeLessThan(3);
  // An answer longer than what she has to show it in.
  await says(Array.from({ length: 30 }, (_, k) => `${k + 1}. a line of a long answer`).join('\n'));
  await expect(page.getByTestId('lys-her').last()).toContainText('Echo: 1. a line');
  await expect(page.getByTestId('lys-status')).toHaveAttribute('data-state', 'idle');
  await page.waitForTimeout(600);
  const first = await page.getByTestId('lys-her').last().evaluate((e) => { const b = e.closest('.lys-thread')!.getBoundingClientRect(), r = e.getBoundingClientRect(); return { below: Math.round(r.top - b.top), taller: r.height > b.height }; });
  expect(first.taller).toBe(true);
  expect(first.below, 'its first line, under the soft edge').toBeGreaterThan(10);
  expect(first.below).toBeLessThan(40);
  await page.screenshot({ path: test.info().outputPath('phone-long-answer.png'), animations: 'disabled' });
  await page.context().close();
});

test('her earlier conversation is slow to come: who reads further up in what is there by then stays where they are as it does, also with her newest answer unread, and nothing says that something new came', async ({ browser }) => {
  for (const n of [1, 2, 3, 4]) {
    // The newest is longer than any of the views: a page that opens at it, over her line first or not, has not shown it to its end.
    await says(`found ${n}: ${'some words more of what she found. '.repeat(n === 4 ? 80 : 12)}`.trim());
    await fleet.waitFor((st) => st.sessions.some((s) => s.id === her && s.state === 'idle' && !!s.lastMessage?.startsWith(`Echo: found ${n}`)), 60_000, `found ${n}`);
  }
  // «New» says nothing of what comes so late: it stands there for her newest answer alone, further down, for as long as no page has shown that one to its end (A-25).
  const { lastReply } = await fleet.ok<{ lastReply: { id: number } }>('GET', '/api/lysica');
  for (const [size, unread] of [true, false].flatMap((is) => [{ width: 390, height: 844 }, { width: 844, height: 390 }].map((x) => [x, is] as const))) {
    if (!unread) await fleet.ok('PUT', '/api/state/lysica.seen', { value: lastReply.id });
    let come = () => undefined as void;
    const page = await phone(browser, size, undefined, new Promise((r) => { come = r; })), thread = page.getByTestId('lys-thread');
    const answer = page.getByTestId('lys-her').filter({ hasText: 'Echo: found 2' });
    const under = () => answer.evaluate((e) => Math.round(e.getBoundingClientRect().top - e.closest('.lys-thread')!.getBoundingClientRect().top));
    await expect(answer).toBeVisible();
    await page.waitForTimeout(500); // it has opened, and is at rest
    await thread.evaluate((e, by) => { e.scrollTop += by; }, (await under()) - 60);
    expect(await under()).toBe(60);
    await expect(thread).not.toContainText('Question 0?');
    come();
    await expect(thread).toHaveAttribute('data-history', 'loaded');
    await expect(thread).toContainText('Question 0?');
    await page.waitForTimeout(500);
    expect(Math.abs((await under()) - 60), `px that it moved at ${size.width}x${size.height}${unread ? ', her newest answer unread' : ''}`).toBeLessThanOrEqual(1);
    await expect(page.getByTestId('lys-new')).toHaveCount(unread ? 1 : 0);
    await page.context().close();
  }
});

test('with motion, her earlier conversation comes while the page is on its way to her new answer, to what the owner sent or where «New» leads: it arrives there, not at the oldest lines', async ({ browser }) => {
  const long = (what: string) => `${what}: ${'some words more of what she found. '.repeat(20)}`.trim();
  for (const n of [1, 2, 3, 4]) { await says(long(`before ${n}`)); await fleet.waitFor((st) => st.sessions.some((s) => s.id === her && s.state === 'idle' && s.lastMessage === `Echo: ${long(`before ${n}`)}`), 60_000, `before ${n}`); }
  for (const how of ['she answers', 'the owner sends', 'New is tapped']) {
    let come = () => undefined as void;
    const page = await phone(browser, { width: 390, height: 844 }, undefined, new Promise((r) => { come = r; }), 'no-preference'), thread = page.getByTestId('lys-thread');
    const hers = page.getByTestId('lys-her').filter({ hasText: `Echo: ${how}` });
    await expect(page.getByTestId('lys-her').filter({ hasText: 'Echo: before 4' })).toBeVisible();
    await page.waitForTimeout(1000); // it has opened, and is at rest
    // A page that opened at the first line of a long answer stays there: only who is at the end is taken to the next.
    await thread.evaluate((e, end) => { e.scrollTop = end ? e.scrollHeight : e.scrollTop - 900; }, how === 'she answers');
    if (how === 'the owner sends') { await page.getByTestId('lys-input').fill(long(how)); await page.getByTestId('lys-send').click(); } else await says(long(how)); // her reply to the owner leads to the end by itself: that way is held by the page's reading.test.ts
    if (how === 'New is tapped') await page.getByTestId('lys-new').click();
    if (how === 'the owner sends') await expect(thread).toContainText(how); else await expect(hers).toHaveCount(1);
    come();
    await expect(thread).toContainText('Question 0?');
    await expect(hers).toHaveCount(1);
    await expect(hers, `${how}: where the page stands`).toBeInViewport();
    await page.waitForTimeout(1000);
    await expect(hers, `${how}: and stays`).toBeInViewport({ timeout: 1000 });
    await page.context().close();
  }
});

/** The page's own way in her conversation has ended: for 1 s, frame by frame, that stood where it is, as high and with as many lines. The page counts a move for 800 ms (GLIDE_MS, lysica/reading.tsx) from when it last set
 * out, and sets out anew where the conversation or its view grows meanwhile, also once it is there. Who is scrolled by a script and not by a hand before that is taken on by what comes next: a limit that file names. */
const rests = (page: Page) => page.getByTestId('lys-thread').evaluate((e) => new Promise<void>((done) => {
  let was = '', since = 0;
  const look = () => {
    const is = [e.scrollTop, e.scrollHeight, e.clientHeight, e.querySelectorAll('.lys-msg').length, e.getAttribute('data-history')].join(' '), now = performance.now();
    if (is !== was) { was = is; since = now; }
    if (now - since > 1000) done(); else requestAnimationFrame(look);
  };
  look();
}));

test('PageUp at the end of her conversation, and an answer comes as the browser begins to scroll: the reader goes up all the same, «New» says that it came, and the next answer moves them no more', async ({ browser }) => {
  const answers = async (words: string) => { await says(words); await fleet.waitFor((st) => st.sessions.some((s) => s.id === her && s.state === 'idle' && s.lastMessage === `Echo: ${words}`), 60_000, words); };
  type Held = typeof window & { from?: string | null; held?: (() => void)[] };
  for (const keys of ['on the conversation', 'on nothing, after a click in it']) {
    await answers(`before, ${keys}`);
    const page = await phone(browser, { width: 1280, height: 800 }, async (p) => void await p.addInitScript(() => {
      // What the hub says waits from the words `from` on, until the test lets it go: not before, for a page that hears nothing for long takes its hub for gone.
      const on = Object.getOwnPropertyDescriptor(WebSocket.prototype, 'onmessage')!;
      Object.defineProperty(WebSocket.prototype, 'onmessage', { ...on, set(f: (e: MessageEvent) => void) { on.set!.call(this, (e: MessageEvent) => { const w = window as Held; if (w.from && (w.held || String(e.data).includes(w.from))) (w.held ??= []).push(() => f.call(this, e)); else f.call(this, e); }); } });
    }), undefined, 'no-preference'), thread = page.getByTestId('lys-thread');
    await expect(thread).toContainText(`Echo: before, ${keys}`);
    await rests(page);
    if (keys === 'on the conversation') await thread.focus(); else await page.getByTestId('lys-her').last().click();
    expect(await page.evaluate(() => document.activeElement!.getAttribute('data-testid'))).toBe(keys === 'on the conversation' ? 'lys-thread' : null);
    await page.evaluate((from) => { (window as Held).from = from; }, `Echo: as they go, ${keys}`);
    await answers(`as they go, ${keys}`);
    await page.waitForFunction(() => (window as Held).held);
    await rests(page);
    expect((await stands(page)).left, 'it went along to its end').toBeLessThan(3);
    await expect(thread).not.toContainText(`Echo: as they go, ${keys}`);
    await page.evaluate(() => addEventListener('keydown', () => requestAnimationFrame(() => { const w = window as Held, held = w.held!; w.from = null; for (const f of held) f(); }), { once: true }));
    const from = (await stands(page)).top;
    await page.keyboard.press('PageUp');
    await expect(thread).toContainText(`Echo: as they go, ${keys}`);
    await rests(page);
    const { top } = await stands(page);
    expect(from - top, `px that PageUp went up, the keys ${keys}`).toBeGreaterThan(200);
    await expect(page.getByTestId('lys-new')).toBeVisible();
    await answers(`later, ${keys}`);
    await expect(thread).toContainText(`Echo: later, ${keys}`);
    await rests(page);
    expect((await stands(page)).top, `after the next answer, the keys ${keys}`).toBe(top);
    await page.context().close();
  }
});

test('what she said while the hub was out of reach, there later than newer answers, comes in above them and moves nobody: not who reads on, nor who touched nothing; «New» goes up to the first of it', async ({ browser }) => {
  const answers = async (words: string) => { await says(words); await fleet.waitFor((st) => st.sessions.some((s) => s.id === her && s.state === 'idle' && s.lastMessage === `Echo: ${words}`), 60_000, words); };
  const long = (what: string) => `${what}: ${'some words more of what she found. '.repeat(12)}`.trim();
  await answers('are you there?'); // short: both pages open at the end of the conversation
  // Three of the owner's pages, whose lines come in with their motion: a browser holds no place of its own while they do.
  const pages = await Promise.all([{ width: 390, height: 844 }, { width: 1280, height: 800 }, { width: 844, height: 390 }].map(async (viewport) => {
    const page = await (await browser.newContext({ serviceWorkers: 'block', viewport })).newPage();
    let off = false, cut = () => undefined as void, tell = () => undefined as void, told = Promise.resolve();
    await page.routeWebSocket('**/ws', (ws) => { if (off) { void ws.close(); return; } ws.connectToServer(); cut = () => void ws.close({ code: 4000 }); });
    await waitsForHistory(page);
    await page.route('**/api/sessions/*/events*', async (route) => { await told; await route.continue(); });
    await login(page, fleet);
    await page.goto(`${fleet.url}/#/lysica`);
    await expect(page.getByTestId('lys-thread')).toHaveAttribute('data-history', 'loaded');
    return {
      page,
      away: async () => { off = true; told = new Promise((r) => { tell = r; }); cut(); await expect(page.getByTestId('lys-status')).toHaveText('Out of reach'); },
      back: () => { off = false; }, history: () => tell(),
      /** How far under the top of the conversation the answer that begins so stands, whatever motion it is still in. */
      stands: (what: string) => page.getByTestId('lys-her').filter({ hasText: `Echo: ${what}` }).evaluate((e) => {
        const [line, box] = [e, e.closest('.lys-thread')!].map((x) => x as HTMLElement);
        return Math.round(line.offsetTop - box.offsetTop - box.scrollTop);
      }),
    };
  }));
  for (const p of pages) await p.away();
  for (const n of [1, 2, 3]) await answers(long(`missed ${n}`));
  // The hub greets with the newest 200 events of the whole fleet: none of those three is among them.
  for (let k = 0; k < 210; k++) await fleet.ok('POST', '/api/lysica/drive', { drive: k % 2 === 0 });
  for (const n of [1, 2, 3, 4, 5, 6]) await answers(long(`newer ${n}`));
  for (const { page, back, history, stands } of pages) {
    back();
    await expect(page.getByTestId('lys-her').last()).toContainText('newer 6');
    const onItsWay = page.viewportSize()!.height < 400; // there what she said meanwhile comes while the page still moves
    if (onItsWay) { history(); await expect(page.getByTestId('lys-thread')).toContainText('Echo: missed 1'); }
    await expect.poll(() => stands('newer 1'), { message: 'the page goes to the first of them' }).toBeLessThan(40);
    await rests(page);
    const shown = await stands('newer 1');
    expect(shown, 'its first line, under the soft edge').toBeGreaterThan(5);
    expect(shown).toBeLessThan(40);
    if (onItsWay) await expect(page.getByTestId('lys-new'), 'the way of the page past what was missed is no reading').toBeVisible();
    // On the wide one nobody touches anything; on the narrow ones they have read on to the third.
    const wide = page.viewportSize()!.width > 1000, reads = wide ? 'newer 1' : 'newer 3';
    if (!wide) await page.getByTestId('lys-thread').evaluate((e, by) => { e.scrollTop += by; }, (await stands(reads)) - 120);
    const stood = await stands(reads);
    if (!onItsWay) await expect(page.getByTestId('lys-thread')).not.toContainText('missed 1');
    history();
    await expect(page.getByTestId('lys-thread')).toContainText('Echo: missed 1');
    await page.waitForTimeout(700); // until those lines are in
    expect(Math.abs((await stands(reads)) - stood), `px that «${reads}» moved`).toBeLessThanOrEqual(1);
    await page.screenshot({ path: test.info().outputPath(`missed-${page.viewportSize()!.width}.png`), animations: 'disabled' });
    // At its end what is new above is still that: it was not seen.
    await page.getByTestId('lys-thread').evaluate((e) => { e.scrollTop = e.scrollHeight; });
    await page.waitForTimeout(300);
    await page.getByTestId('lys-new').click();
    await expect.poll(() => stands('missed 1'), 'it goes up to its first line').toBeGreaterThan(5);
    expect(await stands('missed 1')).toBeLessThan(40);
    await expect(page.getByTestId('lys-new')).toHaveCount(0);
    await page.context().close();
  }
});

test('on a phone her words have at least 80 % of the conversation, what she did is one folded line that opens to an act a line, and a time has no seconds', async ({ browser }) => {
  for (const size of [{ width: 390, height: 844 }, { width: 360, height: 640 }]) {
    const page = await phone(browser, size);
    // Her acts are folded under her answer: one line, which a tap opens.
    const steps = page.getByTestId('lys-steps').first();
    await expect(steps).toHaveAttribute('aria-expanded', 'false');
    expect((await steps.boundingBox())!.height, 'the folded line: one line, as high as a finger needs').toBeLessThanOrEqual(44);
    await expect(page.getByTestId('lys-trail').first().locator('.lys-act').first()).toBeHidden();
    await steps.tap();
    await expect(steps).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('lys-trail').first().locator('.lys-act').first()).toBeVisible();
    const drawn = await page.getByTestId('lys-thread').evaluate((e) => {
      const room = e.clientWidth - 2 * parseFloat(getComputedStyle(e).paddingLeft);
      return {
        share: Math.min(...[...e.querySelectorAll('.lys-msg.her .lys-bubble')].slice(0, 10).map((b) => b.getBoundingClientRect().width / room)),
        acts: Math.max(...[...e.querySelectorAll('.lys-act')].map((c) => c.getBoundingClientRect().height)),
        times: [...e.querySelectorAll('time')].map((t) => t.textContent ?? '').filter((t) => /:\d\d:\d\d/.test(t)),
      };
    });
    expect(drawn.share, `at ${size.width} px`).toBeGreaterThanOrEqual(0.8);
    expect(drawn.acts, 'an act that was opened has its words on one line').toBeGreaterThan(0);
    expect(drawn.acts).toBeLessThan(32);
    expect(drawn.times).toEqual([]);
    await page.context().close();
  }
});

test('she cannot wake: on the smallest phone her conversation under the canvas says why in full, once, with «Try now» in reach, and at her own address under a title of one line', async ({ browser }) => {
  const reason = 'every account on alpha with headroom is at its session cap; she resumes when a place frees up, or start her afresh';
  const page = await phone(browser, { width: 360, height: 640 });
  let keeper: object = { enabled: true, state: 'waiting', reason, lastError: null, nextTryAt: null };
  await page.route('**/api/lysica', async (route) => {
    const res = await route.fetch();
    await route.fulfill({ json: { ...((await res.json()) as object), session: null, retired: [her], keeper } });
  });
  await page.goto(`${fleet.url}/#/`);
  await page.reload();
  const why = page.getByTestId('lys-keeper-reason');
  // Her line alone says it in one piece, with no title over it.
  await expect(why).toHaveText(`Can't wake yet: ${reason}`);
  await expect(page.getByTestId('lys-waking').locator('h2')).toHaveCount(0);
  expect(await why.evaluate((e) => e.scrollHeight - e.clientHeight), 'none of it is cut').toBeLessThan(2);
  const pane = (await page.getByTestId('chat-pane').boundingBox())!;
  expect(pane.y + pane.height).toBeLessThanOrEqual(640);
  await page.screenshot({ path: test.info().outputPath('phone-cannot-wake-canvas.png'), animations: 'disabled' });
  // Under the canvas there is less room than it takes: what does not stand there is a swipe away, in her conversation.
  for (const id of ['lys-keeper-reason', 'lys-wake-btn']) {
    await page.getByTestId(id).scrollIntoViewIfNeeded();
    await expect(page.getByTestId(id), `${id}, scrolled to`).toBeInViewport({ ratio: 1 });
    expect(await page.getByTestId(id).evaluate((e) => { const b = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)); }), `nothing lies over ${id}`).toBe(true);
  }
  await page.goto(`${fleet.url}/#/lysica`);
  await expect(page.getByTestId('lys-status')).toHaveText("Can't wake yet");
  await expect(page.getByTestId('lys-keeper-reason')).toHaveText(reason);
  const lines = await page.getByTestId('lys-waking').locator('h2').evaluate((e) => Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).fontSize)));
  expect(lines, 'the title is one line').toBeLessThan(2);
  await page.screenshot({ path: test.info().outputPath('phone-cannot-wake.png'), animations: 'disabled' });
  // In a laptop's window, beside the canvas, the button that helps is whole with nothing scrolled, where she cannot wake and asleep: who commands and her
  // switch stand under it, a scroll away where there is no room for all (lysica.css, .lys-panel:has(> .lys-wake)).
  for (const asleep of [false, true]) {
    if (asleep) keeper = { enabled: false, state: 'asleep', reason: null, lastError: null, nextTryAt: null };
    for (const [width, height] of [[1366, 650], [1024, 600]] as const) {
      await page.setViewportSize({ width, height });
      await page.goto(`${fleet.url}/#/`);
      await page.reload();
      await expect(page.getByTestId('lys-wake-btn'), `${width}x${height}`).toHaveText(asleep ? /Wake her/ : /Try now/);
      await expect(page.getByTestId('lys-wake-btn'), `${width}x${height}, nothing scrolled`).toBeInViewport({ ratio: 1 });
    }
  }
  await page.screenshot({ path: test.info().outputPath('laptop-asleep.png'), animations: 'disabled' });
  await page.unrouteAll({ behavior: 'ignoreErrors' }); await page.context().close();
});

test('on the smallest phone Send stays at the right end of her line, also with the stickers open and with a talk button that cannot hear beside it', async ({ browser }) => {
  const page = await phone(browser, { width: 360, height: 640 });
  const row = async () => {
    const [panel, line, send] = await Promise.all([page.locator('.lys-panel'), page.locator('.lys-inputrow'), page.getByTestId('lys-send')].map(async (l) => (await l.boundingBox())!));
    return { under: Math.round(line.y + line.height - (panel.y + panel.height)), right: Math.round(line.x + line.width - (send.x + send.width)) };
  };
  // This hub has no voice: the talk button is there, off, and says why.
  await expect(page.getByTestId('lys-mic')).toHaveCount(0);
  await expect(page.getByTestId('lys-mic-off')).toBeDisabled();
  // Send is there once there is something to send.
  await expect(page.getByTestId('lys-send')).toBeHidden();
  await page.getByTestId('lys-input').fill('and the shop');
  expect((await row()).right, 'beside the line\'s own edge').toBeLessThan(10);
  await page.getByTestId('lys-stickers').tap();
  await expect(page.getByTestId('lys-stickerbar')).toBeVisible();
  expect((await row()).under, 'the whole line is in her panel').toBeLessThanOrEqual(0);
  expect((await page.getByTestId('lys-stickerbar').boundingBox())!.height, 'a row of stickers is in sight').toBeGreaterThan(70);
  await page.screenshot({ path: test.info().outputPath('phone-stickers.png'), animations: 'disabled' });
  await page.getByTestId('lys-input').fill('');
  await page.context().close();
});

test('on the smallest phone and on one on its side, why words to her came back is in sight under her line once its toast is gone, and her line and Send are whole', async ({ browser }) => {
  const STOP = 'A Stop came after this was sent, so nothing was typed: send it again if you still want it', KEYS = 'Keys came into its terminal after this was sent, and it would go in with what they wrote as one: send it again once that is sent or cleared';
  for (const [width, height] of [[320, 568], [844, 390]]) {
    const page = await phone(browser, { width, height }), line = page.getByTestId('lys-input'), why = page.getByTestId('lys-back');
    const refuse: Array<() => Promise<void>> = [];
    await page.route('**/api/sessions/*/prompt', (r) => { const { mark } = r.request().postDataJSON() as { mark: string }, error = refuse.length === 2 ? KEYS : STOP; refuse.push(() => r.fulfill({ status: 409, json: { error, mark } })); });
    const send = async (...all: string[]) => {
      const before = refuse.length;
      for (const words of all) { await line.fill(words); await page.getByTestId('lys-send').tap(); }
      await expect.poll(() => refuse.length).toBe(before + all.length);
      for (const no of refuse.slice(before)) await no();
      await expect(page.getByTestId('toast')).toHaveCount(0);
    };
    /** How much of it stands in her panel, in pixels, and how much it scrolls. */
    const inSight = (id: string) => page.getByTestId(id).evaluate((e) => { const b = e.getBoundingClientRect(), p = e.closest('.lys-panel')!.getBoundingClientRect(); return { shown: Math.round(Math.min(b.bottom, p.bottom) - Math.max(b.top, p.top)), high: Math.round(b.height), scrolls: e.scrollHeight - e.clientHeight }; });
    const whole = async (id: string) => { const { shown, high } = await inSight(id); expect(shown, `${id} at ${width}x${height}`).toBe(high); };
    await send('start the tests on the shop');
    await expect(why).toHaveText(STOP);
    for (const id of ['lys-back', 'lys-input', 'lys-send']) await whole(id);
    expect((await inSight('lys-back')).scrolls, 'none of it is cut').toBeLessThan(2);
    await page.screenshot({ path: test.info().outputPath(`phone-why-${width}.png`), animations: 'disabled' });
    // Two long ones, for two reasons: more than there is room for scrolls.
    await send('and then the docs, word for word as they are written, with every picture and every table that is in there', 'and the shop');
    await expect(why).toContainText('«and the shop»');
    for (const id of ['lys-back', 'lys-input', 'lys-send']) await whole(id);
    expect((await inSight('lys-back')).shown, 'two lines of it at least').toBeGreaterThan(30);
    await page.screenshot({ path: test.info().outputPath(`phone-why-two-${width}.png`), animations: 'disabled' });
    await line.fill('');
    await page.context().close();
  }
});

test('it opens at the first line of her newest answer when that is longer than the view, on a phone and a wide screen; at its end once the owner said something since', async ({ browser }) => {
  await says(`Report\n\n${'She goes on about the shelves and the lamps. '.repeat(120)}`);
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === her && s.state === 'idle' && !!s.lastMessage?.startsWith('Echo: Report')), 60_000, 'her long answer');
  const page = await phone(browser, { width: 390, height: 844 });
  const starts = () => page.getByTestId('lys-her').last().evaluate((e) => Math.round(e.getBoundingClientRect().top - e.closest('[data-testid="lys-thread"]')!.getBoundingClientRect().top));
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.reload();
    await expect(page.getByTestId('lys-thread')).toHaveAttribute('data-history', 'loaded');
    await expect(page.getByTestId('lys-her').last()).toContainText('Report');
    await page.waitForFunction(() => [...document.images].every((i) => i.complete));
    await expect.poll(starts, { message: `where its first line stands at ${width} px` }).toBeGreaterThanOrEqual(0);
    expect(await starts()).toBeLessThan(60);
    expect((await stands(page)).left, 'it is longer than the view').toBeGreaterThan(40);
  }
  await page.screenshot({ path: test.info().outputPath('opens-at-her-answer.png'), animations: 'disabled' });
  await page.context().close();
});

test('«New» lies on nothing but the conversation: where what she wants to be allowed leaves the conversation no height on a short phone, the button is cut with it, takes no tap, and the tabs it once lay on take theirs', async ({ browser }) => {
  const page = await phone(browser, { width: 375, height: 553 });
  await expect.poll(async () => (await stands(page)).top, 'it opens far down: at its end, or at the first line of a long newest answer').toBeGreaterThan(600);
  await page.getByTestId('lys-thread').evaluate((e) => { e.scrollTop = 300; });
  await says('is it blue?');
  await expect(page.getByTestId('lys-new'), 'read further up, an answer came').toBeVisible();
  await expect(page.getByTestId('lys-status')).toHaveAttribute('data-state', 'idle');
  await says(`create file ${'deeper/'.repeat(200)}news.txt`);
  await expect(page.getByTestId('lys-permission')).toBeVisible();
  /** The places where «New» would take a tap (its middle and its corners) that are not in the conversation's box. */
  const outside = () => page.evaluate(() => {
    const b = document.querySelector('[data-testid="lys-new"]')!.getBoundingClientRect(), box = document.querySelector('[data-testid="lys-thread"]')!.parentElement!.getBoundingClientRect();
    return [[b.left + b.width / 2, b.top + b.height / 2], [b.left + 3, b.top + 3], [b.right - 3, b.top + 3], [b.left + 3, b.bottom - 3], [b.right - 3, b.bottom - 3]]
      .filter(([x, y]) => document.elementFromPoint(x!, y!)?.closest('[data-testid="lys-new"]') && !(x! >= box.left && x! <= box.right && y! >= box.top && y! <= box.bottom)).map(([x, y]) => `${Math.round(x!)},${Math.round(y!)}`);
  });
  for (const [width, height] of [[375, 553], [360, 640]] as const) {
    await page.setViewportSize({ width, height });
    await expect(page.getByTestId('lys-new'), `${width}x${height}: it is still owed`).toHaveCount(1);
    await expect.poll(() => page.getByTestId('lys-thread').evaluate((e) => e.clientHeight), { message: `${width}x${height}: the question leaves the conversation less than that button is high` }).toBeLessThan(20);
    expect(await outside(), `${width}x${height}: where «New» takes a tap outside the conversation`).toEqual([]);
  }
  await page.getByTestId('lys-tab-her').tap({ timeout: 60_000 });
  await expect(page.getByTestId('lysica-view'), 'her tab took its tap').toHaveAttribute('data-tab', 'her');
  await fleet.ok('POST', `/api/sessions/${her}/keys`, { keys: ['enter'] });
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === her && s.state === 'idle'), 60_000, 'allowed, and done');
  await page.unrouteAll({ behavior: 'ignoreErrors' }); await page.context().close();
});

// Two ways there by a mouse: the bar's link keeps the keyboard, and her face, in a window so narrow that her conversation then takes the canvas's place, loses it to nothing.
for (const [by, width, left] of [['nav-lysica', 1280, 'on the link the click left them on'], ['lys-face', 640, 'on nothing, her face being under her conversation now']] as const) test(`her address gone to by a click on ${by === 'nav-lysica' ? 'the bar' : 'her face'} at ${width} px while she sleeps, and nothing pressed or written since: as she wakes, her line has the keys, which were ${left}`, async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: { width, height: 800 } })).newPage();
  await login(page, fleet);
  await fleet.ok('POST', '/api/lysica/sleep', {});
  await expect(page.getByTestId('lys-waking'), 'the page knows that she sleeps').toBeVisible();
  await expect(page.getByTestId(by)).toBeInViewport();
  await page.getByTestId(by).click();
  await expect(page).toHaveURL(/#\/lysica$/);
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName), { message: `the keyboard is ${left}` }).toBe(by === 'nav-lysica' ? by : 'BODY');
  her = (await fleet.readyLysica()).id;
  await expect(page.getByTestId('lys-input')).toBeFocused();
  await page.context().close();
});

// A standing rule from its first question to its end (H-10), with Lysica's own tools: she asks whether to end an idle worker, the owner
// answers on the card and makes a rule of it, the next one is ended without a card, and once the owner took the rule back on her page,
// on a phone, she has to ask again. A worker that was ended is started again. Once the workers stand idle, the hub's clock and the
// computer's are put thirteen hours forward: they have done nothing for so long, by either.
import { test, expect, type Locator, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { FleetEvent, NodeResources, SessionInfo } from '@fleet/protocol';
import { Fleet, FLEET_ROOT, humanWindowPassed } from '../src/harness.ts';
import { login, swipe } from '../src/ui.ts';

let fleet: Fleet;
let mcp: Client;
const workers = new Map<string, SessionInfo>();
const late = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-late-')), 'ahead');

test.beforeAll(async () => {
  const clock = { NODE_OPTIONS: `--import ${pathToFileURL(path.join(FLEET_ROOT, 'packages/e2e/src/late-clock.mjs')).href}`, E2E_CLOCK_AHEAD: late };
  fleet = await Fleet.start({ nodes: ['alpha'], nodeEnv: clock, hubEnv: { FLEET_LYSICA_KEEP: 'on', ...clock } });
  await fleet.loggedInAccount('alpha', 'main');
  await fleet.waitFor((s) => s.sessions.some((x) => x.role === 'supervisor' && x.gate === 'trust'), 60_000, 'Lysica at her trust gate');
  for (const name of ['oven', 'till', 'sign']) workers.set(name, await fleet.readyWorker('alpha', name));
  fs.writeFileSync(late, String(13 * 3_600_000));
  // A rule spares the question and gives no power: whether she may end a worker is the owner's switch.
  await fleet.ok('POST', '/api/lysica/drive', { drive: true });
  // Her own MCP server, as her computer starts it for her: the real one, with her token.
  mcp = new Client({ name: 'e2e-rules', version: '0.0.0' });
  await mcp.connect(new StdioClientTransport({
    command: process.execPath, args: ['--import', import.meta.resolve('tsx'), path.join(FLEET_ROOT, 'packages/mcp/src/main.ts')],
    env: { ...(process.env as Record<string, string>), FLEET_HUB_URL: fleet.url, FLEET_API_TOKEN: fleet.apiToken }, cwd: FLEET_ROOT,
  }));
});
test.afterAll(async () => { await mcp?.close(); await fleet?.stop(); fs.rmSync(path.dirname(late), { recursive: true, force: true }); });
test.describe.configure({ mode: 'serial' });

/** What she hears from a tool of hers. */
async function hers<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const r = (await mcp.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
  expect(r.isError ?? false, r.content[0].text).toBe(false);
  return JSON.parse(r.content[0].text) as T;
}
const asks = (worker: string) => hers<Record<string, unknown>>('fleet_card_ask', {
  what: `End the worker ${worker}?`, why: 'It has done nothing since yesterday.', recommend: 'end', undo: 'Start it again from its page.',
  options: [{ id: 'end', label: 'End it', cost: 'nothing' }, { id: 'keep', label: 'Leave it', cost: 'its memory' }],
  act: { kind: 'session.stop', option: 'end', session: worker }, rule: { idleHours: 12, perDay: 5, days: 30 }, workstreams: [],
});
const stateOf = async (name: string) => (await fleet.state()).sessions.find((s) => s.id === workers.get(name)!.id)?.state;
/**
 * Until its computer said what the worker takes, and said so by the clock that was put forward: by an older word it has not been idle for so long there.
 * The first word on it has no CPU yet, and then nobody can say that nothing is at work.
 */
const quiet = (name: string) => expect.poll(async () => {
  const [node] = (await fleet.ok<{ nodes: NodeResources[] }>('GET', '/api/resources')).nodes;
  if (!(Date.parse(node?.at) > Date.now() + 12 * 3_600_000)) return 'nothing yet by its new clock';
  return node.sessions.find((s) => s.sessionId === workers.get(name)!.id)?.cpuPct ?? 'not known';
}, { timeout: 60_000 }).toBeLessThan(10);
const WORDS = 'Without asking you, end any worker, one you started too, once it has done nothing for 12 hours. What it left running ends with it. At most 5 in 24 hours, for 30 days.';

test('H-10 AC-1 AC-2 AC-6: a card is answered, its rule granted by its words, and the next act of that kind is done and logged, not asked', async ({ page }) => {
  await login(page, fleet);
  expect(await asks('oven')).toMatchObject({ state: 'open', rule: 'offered' });
  const tray = page.getByTestId('needs-you');
  await expect(tray.getByTestId('decision-rule')).toHaveCount(0);
  // Her card is answered in her conversation beside the canvas, and the rule that answer offers is the tray's, once (ADR-039).
  await page.getByTestId('asked-here').getByTestId('decision-card').getByTestId('card-option-end').click();
  await expect(page.getByTestId('asked-here').getByTestId('decision-rule')).toHaveCount(0);
  const offer = tray.getByTestId('decision-rule'), head = tray.getByTestId('needs-you-toggle');
  await expect(offer).toContainText(WORDS);
  // She still stands at her folder, which her conversation asks about: the tray beside it does not say that nothing needs the owner.
  await expect(page.getByTestId('lys-trust')).toBeVisible();
  await expect(head).toHaveText('A rule?');
  await fleet.ok('POST', `/api/sessions/${(await fleet.session('Lysica')).id}/trust`);
  await expect(head).toHaveText('Nothing needs you');
  await page.screenshot({ path: test.info().outputPath('rule-offered.png'), animations: 'disabled' });
  await offer.getByTestId('rule-grant').click();
  await expect(offer).toHaveCount(0);
  expect(await stateOf('oven'), 'a yes to a card is hers to act on: the hub does nothing by it').toBe('idle');

  await quiet('till');
  await humanWindowPassed();
  const done = await asks('till');
  expect(done).toMatchObject({ state: 'done', session: workers.get('till')!.id, used: 1, perDay: 5 });
  await expect.poll(() => stateOf('till')).toBe('exited');
  await expect(page.getByTestId('decision-card')).toHaveCount(0);
  expect((await fleet.ok<{ cards: unknown[] }>('GET', '/api/cards')).cards, 'one card, of the first').toHaveLength(1);
  const { events } = await fleet.ok<{ events: FleetEvent[] }>('GET', '/api/audit?limit=100');
  const of = (kind: string) => events.filter((e) => e.kind === kind).map((e) => [e.actor, e.data.credential, e.data.rule, e.sessionId]);
  expect(of('audit.rule.grant')).toEqual([['human', 'page-cookie', done.underRule, null]]);
  expect(of('audit.rule.act')).toEqual([['supervisor', 'api-token', done.underRule, workers.get('till')!.id]]);

  // Her conversation says which of the two it was, as it comes and on a page opened later; and the list of events says it once.
  const her = await fleet.session('Lysica'), acts = page.locator('.lys-act');
  await page.goto(`${fleet.url}/#/lysica`);
  for (const later of [false, true]) {
    if (later) { await page.setViewportSize({ width: 390, height: 780 }); await page.reload(); }
    await expect(acts).toHaveText([/Asked you on a card\s*End the worker oven\?/, /Ended till under a rule of yours$/]);
    // What she did is folded into one line of steps, which opens.
    for (const steps of await page.getByTestId('lys-steps').all()) if ((await steps.getAttribute('aria-expanded')) !== 'true') await steps.click();
    await expect(acts.last()).toBeVisible();
    await acts.last().scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath(`rule-in-her-conversation${later ? '-on-a-phone' : ''}.png`), animations: 'disabled' });
  }
  await page.goto(`${fleet.url}/#/session/${her.id}`);
  await expect(page.getByTestId('session-events').locator('li', { hasText: 'under a rule of yours' })).toHaveText([/Ended a worker under a rule of yours.*till/]);
  await page.goto(`${fleet.url}/#/list`);
  await expect(page.getByTestId('list-view').locator('.ev', { hasText: 'under a rule of yours' })).toHaveText([/Ended an idle worker under a rule of yours.*till/]);
});

/** A finger swipes over `on`, as often as an owner would, until it can press the middle of `to`. */
async function swipedTo(page: Page, on: Locator, to: Locator, what: string): Promise<void> {
  const there = () => to.evaluate((e) => { const b = e.getBoundingClientRect(); return e.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)); });
  for (let i = 0; i < 6 && !(await there()); i++) await swipe(page, on, -120);
  expect(await there(), what).toBe(true);
}

test('H-10 AC-3: on a phone the owner takes the rule back in her conversation, behind the tab of her name, which a finger reaches on its side and with two apps on one screen too, and at once she has to ask again', async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block', viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await login(page, fleet);
  const rules = page.getByTestId('lys-rules'), stage = page.locator('.lys-stage'), back = rules.getByTestId('rule-take-back');
  await page.goto(`${fleet.url}/#/lysica`);
  for (const [width, height] of [[568, 320], [412, 400], [844, 390]]) {
    await page.setViewportSize({ width, height });
    await page.reload();
    await page.getByTestId('lys-tab-her').tap();
    await expect(rules).toBeAttached();
    await swipedTo(page, stage, rules.locator('summary'), `what she does without asking, at ${width}x${height}`);
    await rules.locator('summary').tap();
    await swipedTo(page, stage, back, `«Take it back» at ${width}x${height}`);
    await page.screenshot({ path: test.info().outputPath(`rule-taken-back-${width}x${height}.png`), animations: 'disabled' });
  }
  await page.setViewportSize({ width: 390, height: 780 });
  await page.reload();
  await page.getByTestId('lys-tab-her').tap();
  await rules.locator('summary').tap();
  await expect(rules.getByTestId('lys-rule')).toContainText(WORDS);
  // 30 days by the hub's clock, which is ahead of this page's.
  await expect(rules.getByTestId('lys-rule-state')).toHaveText('1 of 5 done in the last 24 hours · ends in 31d');
  await page.screenshot({ path: test.info().outputPath('rule-on-a-phone.png'), animations: 'disabled' });
  // With «drives every worker» off the rule gives her nothing, and says so.
  await fleet.ok('POST', '/api/lysica/drive', { drive: false });
  await expect(rules.getByTestId('lys-rule-state')).toContainText('may end no worker there now, so it does nothing: you are asked.');
  await page.screenshot({ path: test.info().outputPath('rule-not-allowed.png'), animations: 'disabled' });
  await fleet.ok('POST', '/api/lysica/drive', { drive: true });
  await expect(rules.getByTestId('lys-rule-state')).toHaveText('1 of 5 done in the last 24 hours · ends in 31d');
  await back.tap();
  await expect(rules).toHaveCount(0);
  await ctx.close();

  await quiet('sign');
  await humanWindowPassed();
  expect(await asks('sign')).toMatchObject({ state: 'open', rule: 'offered' });
  expect(await stateOf('sign')).toBe('idle');
  expect(await hers('fleet_rules', {})).toEqual({ rules: [], offered: 0 });
});

/** Which buttons of a card a finger does not touch everywhere on them, but for their round corners, once it scrolled to each: each with what lies over it and where it stands. */
function covered(card: Locator): Promise<string[]> {
  return card.evaluate((c) => [...c.querySelectorAll('.decision-options .btn')].flatMap((e) => {
    e.scrollIntoView({ block: 'nearest' });
    const b = e.getBoundingClientRect();
    const over = [.15, .5, .85].flatMap((x) => [.15, .5, .85].map((y) => document.elementFromPoint(b.x + b.width * x, b.y + b.height * y))).find((hit) => !e.contains(hit));
    if (over === undefined) return [];
    return [`${e.textContent} (${Math.round(b.y)} to ${Math.round(b.bottom)} of ${innerHeight}) under ${over ? `${over.tagName}.${String(over.className)}` : 'nothing: it is off the screen'}`];
  }));
}

test('H-10 AC-1: where her conversation is the page, which has no tray, the rule stands where its card was answered, in the same words; on a phone on its side and with two apps on one screen, there and in the tray, it is behind every question and covers no answer; beside the canvas the question is in her conversation and the rule in the tray, each once', async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block', viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/lysica`);
  const here = page.getByTestId('asked-here'), tray = page.getByTestId('needs-you'), toggle = page.getByTestId('needs-you-toggle');
  const parts = (at: Locator) => ({ card: at.getByTestId('decision-card'), offer: at.getByTestId('decision-rule') });
  // The one about «sign» still stands there.
  await expect(parts(here).offer).toHaveCount(0);
  const yes = parts(here).card.getByTestId('card-option-end');
  await yes.scrollIntoViewIfNeeded();
  await expect(yes).not.toHaveAttribute('aria-disabled', 'true');
  await yes.tap();
  await expect(parts(here).offer).toContainText(WORDS);
  await expect(parts(here).card).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('rule-on-her-page.png'), animations: 'disabled' });
  // The next question comes while the rule still stands there.
  const her = (await fleet.state()).sessions.find((s) => s.role === 'supervisor')!;
  await fleet.ok('POST', '/api/cards', {
    what: 'Order the flour for next week today?', why: 'The mill closes at noon, and what is there lasts until Tuesday.',
    options: [{ id: 'now', label: 'Order it', cost: '80 euros' }, { id: 'later', label: 'Wait', cost: 'perhaps no bread on Wednesday' }],
    recommend: 'now', undo: 'The mill takes it back until tonight.', sessionId: her.id,
  });
  // With nothing scrolled the question is whole over the rule, also where the two have half of her conversation at most: it is not made smaller for it.
  for (const [width, height] of [[390, 844], [430, 932]]) {
    await page.setViewportSize({ width, height });
    const { card, offer } = parts(here);
    await expect(card).toContainText('Order the flour');
    await expect(offer).toContainText(WORDS);
    await expect.poll(() => card.evaluate((e) => [e.parentElement!.scrollTop, e.scrollHeight - e.clientHeight]), { message: `${width}x${height}` }).toEqual([0, 0]);
    for (const answer of await card.locator('.decision-options .btn').all()) await expect(answer, `${width}x${height}`).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: test.info().outputPath(`rule-under-a-question-${width}x${height}.png`), animations: 'disabled' });
  }
  const SIZES = [[844, 390], [568, 320], [412, 400], [390, 780], [390, 844], [1280, 800]];
  /** Where her conversation stands beside the canvas, with the tray in sight beside it (app/split.ts, FOOT_MEDIA). */
  const beside = (width: number, height: number) => width > 700 && height > 480;
  /** There the question is hers to show and the rule the tray's: each once, no answer covered. */
  const apart = async (where: string) => {
    await expect(parts(here).card).toContainText('Order the flour');
    await expect(parts(here).offer).toHaveCount(0);
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
    await expect(parts(tray).offer).toContainText(WORDS);
    await expect(parts(tray).card).toHaveCount(0);
    await expect.poll(() => covered(parts(here).card), { message: `its answers, ${where}` }).toEqual([]);
    await expect.poll(() => covered(parts(tray).offer), { message: `the rule's, ${where}` }).toEqual([]);
  };
  const inOrder = async (at: Locator, where: string) => {
    const { card, offer } = parts(at);
    await expect(card).toContainText('Order the flour');
    await expect(offer).toContainText(WORDS);
    await expect.poll(async () => { const [a, b] = [(await card.boundingBox())!, (await offer.boundingBox())!]; return a.y + a.height <= b.y; }, { message: `the question before the rule, ${where}` }).toBe(true);
    await expect.poll(() => covered(card), { message: `its answers, ${where}` }).toEqual([]);
    await expect.poll(() => covered(offer), { message: `the rule's, ${where}` }).toEqual([]);
  };
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    if (beside(width, height)) await apart(`beside the canvas at ${width}x${height}, her address`); else await inOrder(here, `her page at ${width}x${height}`);
    await page.screenshot({ path: test.info().outputPath(`rule-behind-a-question-${width}x${height}.png`), animations: 'disabled' });
  }
  // Her page closed, it is in the tray alone.
  await page.goto(fleet.url);
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    if (beside(width, height)) { await apart(`beside the canvas at ${width}x${height}`); continue; }
    await expect(toggle).toContainText('1');
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.tap();
    await inOrder(tray, `the tray at ${width}x${height}`);
    await page.screenshot({ path: test.info().outputPath(`rule-in-the-tray-${width}x${height}.png`), animations: 'disabled' });
  }
  await page.goto(`${fleet.url}/#/lysica`);
  await expect(parts(here).card).toContainText('Order the flour');
  await expect(parts(here).offer).toHaveCount(0);
  await page.goto(fleet.url);
  // Beside the canvas, where the sizes ended, her question is answered in her conversation.
  const later = parts(here).card.getByTestId('card-option-later');
  await later.scrollIntoViewIfNeeded();
  await expect(later).not.toHaveAttribute('aria-disabled', 'true');
  await later.tap();
  await expect(parts(here).card).toHaveCount(0);
  // Alone on a phone's sheet it is whole, folded too, and «Not now» is an answer: it is gone.
  await expect(parts(tray).card).toHaveCount(0);
  if ((await toggle.getAttribute('aria-expanded')) === 'true') await toggle.tap();
  for (const [width, height] of [[390, 780], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await expect(toggle).toContainText('Nothing needs you');
    await expect.poll(() => parts(tray).offer.locator('.decision-what').evaluate((e) => e.scrollHeight - e.clientHeight), { message: `its words are whole at ${width}x${height}` }).toBeLessThan(2);
    await expect.poll(() => covered(parts(tray).offer), { message: `its answers at ${width}x${height}` }).toEqual([]);
    await page.screenshot({ path: test.info().outputPath(`rule-alone-${width}x${height}.png`), animations: 'disabled' });
  }
  // Folded on a phone on its side its head names it, and is as narrow as a count: it and the canvas's button stand on one line over her conversation, clear of it and of each other, and her line is wide enough to read.
  for (const [width, height] of [[844, 390], [568, 320], [412, 400], [345, 330]]) {
    await page.setViewportSize({ width, height });
    await expect(toggle.locator('.tray-rule')).toBeInViewport({ ratio: 1 });
    await expect.poll(() => page.evaluate(() => {
      const [head, pane, line, button] = ['[data-testid="needs-you"]', '.chat-pane', '.chat-pane textarea', '.hud-controls'].map((q) => document.querySelector(q)!.getBoundingClientRect());
      const clear = (a: DOMRect, b: DOMRect) => a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
      return [clear(head, pane), clear(button, pane), clear(head, button), line.width >= 80];
    }), { message: `its head, her line and the button at ${width}x${height}` }).toEqual([true, true, true, true]);
    await page.screenshot({ path: test.info().outputPath(`rule-folded-${width}x${height}.png`), animations: 'disabled' });
  }
  await page.setViewportSize({ width: 390, height: 780 });
  const not = parts(tray).offer.getByTestId('rule-decline');
  await expect(not).not.toHaveAttribute('aria-disabled', 'true');
  await not.tap();
  await expect(parts(tray).offer).toHaveCount(0);
  await ctx.close();
});

test('H-10: a worker that a rule ended is started again from its page, in the same conversation', async ({ page }) => {
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/session/${workers.get('till')!.id}`);
  // On a phone it stands apart from the button that takes the session off the list.
  await page.setViewportSize({ width: 390, height: 780 });
  // Measured in one moment: the page they stand on may still be sliding in, where their 8 px read as 7.9999.
  const between = await page.getByTestId('start-again').evaluate((again) => document.querySelector('[data-testid="forget-session"]')!.getBoundingClientRect().left - again.getBoundingClientRect().right);
  expect(between, 'between them').toBeGreaterThan(7.9);
  await page.screenshot({ path: test.info().outputPath('ended-under-a-rule.png'), animations: 'disabled' });
  // It takes no press for a second after it came.
  await expect(page.getByTestId('start-again')).not.toHaveAttribute('aria-disabled', 'true');
  // With a mark, by which the hub starts it once however often the browser sends it.
  const sent = page.waitForRequest((r) => r.url().endsWith('/start-again'));
  await page.getByTestId('start-again').click();
  expect((await sent).postDataJSON()).toEqual({ mark: expect.stringMatching(/^\w{32}$/) });
  await expect.poll(() => stateOf('till')).toBe('idle');
  await expect(page.getByTestId('start-again')).toHaveCount(0);
});

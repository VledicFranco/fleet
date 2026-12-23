// The core loop through the browser: account onboarding in the web terminal, spawning a session, the
// real TUI rendered by xterm.js == the node's headless screen, typing, composer, permissions, late join,
// resize, kill; a session in a git worktree of its own (N-7).
import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { SessionInfo, WorktreeFate } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { covered, login, openPanel, openSession, expectScreen, expectBrowserMatchesServer, browserScreen } from '../src/ui.ts';

let fleet: Fleet;
test.beforeAll(async () => { fleet = await Fleet.start({ nodes: ['alpha'] }); });
test.afterAll(async () => { await fleet?.stop(); });
test.describe.configure({ mode: 'serial' });

test('add an account and log in through the browser terminal (onboarding -> OAuth code -> ready)', async ({ page }) => {
  await login(page, fleet);
  // First run: nothing but an invitation to connect an account.
  await expect(page.getByTestId('onboarding')).toBeVisible();
  await page.getByTestId('onboard-login').click();
  await page.getByTestId('acc-name').fill('personal');
  // "Log in another subscription" creates the isolated account and opens Claude Code's own login.
  await page.getByTestId('acc-submit').click();
  await page.waitForURL(/#\/session\//);
  await page.waitForFunction(() => !!(window as unknown as { __fleetTerm?: unknown }).__fleetTerm);
  await expectScreen(page, /Choose the text style that looks best with your terminal/);
  await expect(page.getByTestId('login-open')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('01-onboarding.png') });
  await page.getByTestId('terminal').click();
  await page.keyboard.press('Enter');
  await expectScreen(page, /Select login method:/);
  await page.keyboard.press('Enter');
  await expectScreen(page, /Paste code here if prompted/);
  // The address in the terminal is a button, with its host in sight, and can be copied whole. Nothing here leaves the machine.
  const address = 'https://claude.ai/oauth/authorize?fake=1&code=true';
  await page.context().route('https://claude.ai/**', (r) => r.fulfill({ contentType: 'text/html', body: 'the login page' }));
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await expect(page.getByTestId('login-open')).toHaveText(/Open the login page\s*claude\.ai$/);
  const popup = page.waitForEvent('popup');
  await page.getByTestId('login-open').click();
  await expect.poll(async () => (await popup).url()).toBe(address);
  await (await popup).close();
  await page.getByTestId('login-copy').click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(address);
  await page.screenshot({ path: test.info().outputPath('02-oauth-url.png') });
  await page.getByTestId('terminal').click();
  await page.keyboard.type('CODE-FROM-MY-PHONE');
  await page.keyboard.press('Enter');
  await expectScreen(page, /Login successful/);
  await expect(page.getByTestId('login-open')).toHaveCount(0);
  await page.keyboard.press('Enter');
  // The node auto-trusts its own scratch dir, sees the main screen, checks `claude auth status`, closes the login session.
  await expect.poll(async () => (await fleet.account('personal')).status, { timeout: 15_000 }).toBe('ready');
  // The login is over: back to the canvas by itself, with the word that it worked.
  await page.waitForURL(/:\d+\/(#\/)?$/);
  await expect(page.getByTestId('panel')).toHaveCount(0);
  await expect(page.getByTestId('toast').filter({ hasText: 'personal is ready' })).toBeVisible();
  await openPanel(page, 'accounts');
  await expect(page.getByTestId('account-row-personal').getByTestId('account-status')).toHaveText(/ready/);
  await expect(page.getByTestId('account-row-personal')).toContainText('fake+');
});

test('spawn from the form: the Claude Code TUI renders in the browser and matches the server screen exactly', async ({ page }) => {
  await login(page, fleet);
  const cwd = path.join(fleet.root('alpha'), 'proj');
  await page.getByTestId('new-session').click();
  // The folder defaults to the computer's root; the picker lists what is under it.
  await expect(page.getByTestId('ns-cwd')).toHaveValue(fleet.root('alpha'));
  await page.getByTestId('ns-cwd-toggle').click();
  await page.getByTestId('ns-cwd-option').filter({ hasText: 'proj' }).click();
  await expect(page.getByTestId('ns-cwd')).toHaveValue(cwd);
  await page.getByTestId('ns-name').fill('w1');
  await page.getByTestId('ns-submit').click();
  await page.waitForURL(/#\/session\//);
  const s = await fleet.session('w1');
  await page.waitForFunction((id) => (window as unknown as { __fleetTerm?: { sessionId: string } }).__fleetTerm?.sessionId === id, s.id);
  await expectScreen(page, /Quick safety check/);
  await expect(page.getByTestId('panel').getByTestId('state-badge')).toHaveAttribute('data-state', 'gate');
  await expectBrowserMatchesServer(page, fleet, s.id);
  await page.screenshot({ path: test.info().outputPath('03-trust-gate.png') });
  // Answer the gate with the key bar (mobile-friendly path).
  await page.getByTestId('key-down').click();
  await page.getByTestId('key-enter').click();
  await expect(page.getByTestId('panel').getByTestId('state-badge')).toHaveText(/idle/);
  await expectScreen(page, /Claude Code v2\.1\.999/);
  await expectBrowserMatchesServer(page, fleet, s.id);
});

test('loading a session page does not jitter: the terminal is born at the session size and the pane keeps its width', async ({ page }) => {
  const s = await fleet.session('w1');
  // Seen on Windows: the page scrollbar appearing mid-load narrowed the layout, and xterm opened at 80×24 before the
  // snapshot resized it. Record every grid size the page exposes and every width the terminal pane takes.
  await page.addInitScript(() => {
    const w = window as unknown as { __grids: string[]; __widths: number[]; __fleetTerm?: { cols: number; rows: number } };
    w.__grids = [];
    w.__widths = [];
    let v: { cols: number; rows: number } | undefined;
    Object.defineProperty(window, '__fleetTerm', { configurable: true, get: () => v, set: (x) => { v = x; if (x) w.__grids.push(`${x.cols}x${x.rows}`); } });
    new MutationObserver(() => {
      const pane = document.querySelector('.term-pane');
      if (!pane || (pane as HTMLElement).dataset.watched) return;
      (pane as HTMLElement).dataset.watched = '1';
      new ResizeObserver((es) => { for (const e of es) w.__widths.push(Math.round(e.contentRect.width)); }).observe(pane);
    }).observe(document, { childList: true, subtree: true });
  });
  await login(page, fleet);
  await openSession(page, fleet, s.id);
  await expectBrowserMatchesServer(page, fleet, s.id);
  // Every entrance animation has run out (the ambient loops are infinite and never move a box).
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity));
  const seen = await page.evaluate(() => {
    const w = window as unknown as { __grids: string[]; __widths: number[] };
    return { grids: w.__grids, widths: w.__widths, gutter: getComputedStyle(document.querySelector('.panel-body')!).scrollbarGutter };
  });
  expect(seen.gutter).toBe('stable both-edges');
  expect(new Set(seen.grids), 'every grid the terminal had').toEqual(new Set([`${s.cols}x${s.rows}`]));
  expect(new Set(seen.widths).size, `pane widths: ${seen.widths.join(', ')}`).toBe(1);
});

test('composer prompt and direct typing in the terminal both reach Claude; Stop hook result shows up', async ({ page }) => {
  await login(page, fleet);
  const s = await fleet.session('w1');
  await openSession(page, fleet, s.id);
  await page.getByTestId('composer').fill('hello from the composer');
  await page.getByTestId('composer-send').click();
  await expect(page.getByTestId('session-last-message')).toContainText('Echo: hello from the composer');
  await page.getByTestId('terminal').click();
  await page.keyboard.type('typed straight into xterm');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('session-last-message')).toContainText('Echo: typed straight into xterm');
  await expectScreen(page, /⏺ Echo: typed straight into xterm/);
  await expectBrowserMatchesServer(page, fleet, s.id);
  // Multi-line prompt goes as one bracketed paste.
  await page.getByTestId('composer').fill('line one\nline two');
  await page.getByTestId('composer-send').click();
  await expect.poll(async () => (await fleet.session('w1')).lastPrompt).toBe('line one\nline two');
  await page.screenshot({ path: test.info().outputPath('04-conversation.png') });
});

test('permission dialog: panel appears, words sent meanwhile never answer it, Approve writes the file, events are recorded', async ({ page }) => {
  await login(page, fleet);
  const s = await fleet.session('w1');
  await openSession(page, fleet, s.id);
  await page.getByTestId('composer').fill('create file approved.txt');
  await page.getByTestId('composer-send').click();
  await expect(page.getByTestId('permission-panel')).toBeVisible();
  await expect(page.getByTestId('permission-panel')).toContainText('approved.txt');
  // Yes and no stand first, in every place that asks; what allows more than was asked comes last.
  await expect(page.getByTestId('permission-panel').getByRole('button')).toHaveText([/^\s*Approve$/, 'Deny', 'Approve and stop asking']);
  // What a yes allows is set as the tray sets it: in a terminal's letters, and broken at the line's end, never at a dash.
  expect(await page.getByTestId('permission-panel').locator('.asked-lines').evaluate((e) => [getComputedStyle(e).fontFamily.includes('monospace'), getComputedStyle(e).wordBreak])).toEqual([true, 'break-all']);
  await expectScreen(page, /Do you want to create approved\.txt\?/);
  await page.screenshot({ path: test.info().outputPath('05-permission.png') });
  // Claude Code drops what is typed into its question, and the Enter after it takes the marked «Yes».
  await page.getByTestId('composer').fill('no, do not write that');
  await expect(page.getByTestId('composer-send')).toBeDisabled();
  await page.getByTestId('composer').press('Control+Enter');
  await expect(page.getByTestId('composer-waits')).toContainText('answer that first. What you wrote stays here.');
  const sent = await fleet.api<{ error: string }>('POST', `/api/sessions/${s.id}/prompt`, { text: 'no, do not write that' });
  expect([sent.status, sent.data.error]).toEqual([409, 'It asks for a permission: answer that first']);
  expect((await fleet.session('w1')).state).toBe('awaiting-permission');
  expect(fs.existsSync(path.join(s.cwd, 'approved.txt')), 'nobody said yes').toBe(false);
  await page.getByTestId('perm-1').click();
  await expect(page.getByTestId('session-last-message')).toContainText('Created approved.txt');
  await expect(page.getByTestId('composer')).toHaveValue('no, do not write that');
  await expect(page.getByTestId('composer-send')).toBeEnabled();
  await page.getByTestId('composer').fill('');
  expect(fs.readFileSync(path.join(s.cwd, 'approved.txt'), 'utf8')).toBe('ok\n');
  const ev = await fleet.ok<{ events: Array<{ kind: string }> }>('GET', `/api/sessions/${s.id}/events?limit=200`);
  const kinds = ev.events.map((e) => e.kind);
  for (const k of ['hook.SessionStart', 'hook.UserPromptSubmit', 'hook.PreToolUse', 'hook.PermissionRequest', 'hook.PostToolUse', 'hook.Stop']) expect(kinds).toContain(k);
});

test('late join: a second browser attaching mid-session sees the identical screen; resize reflows', async ({ browser, page }) => {
  await login(page, fleet);
  const s = await fleet.session('w1');
  await openSession(page, fleet, s.id);
  await expectScreen(page, /Created approved\.txt/);
  const ctx2 = await browser.newContext({ viewport: { width: 760, height: 800 } });
  const page2 = await ctx2.newPage();
  await login(page2, fleet);
  await openSession(page2, fleet, s.id);
  await expect.poll(async () => (await browserScreen(page2)) === (await browserScreen(page)) ? 'same' : 'diff').toBe('same');
  await page2.screenshot({ path: test.info().outputPath('06-late-join.png') });
  // A live update reaches both viewers.
  await page.getByTestId('composer').fill('seen by both');
  await page.getByTestId('composer-send').click();
  await expectScreen(page2, /Echo: seen by both/);
  // Resize from the second (smaller) viewer: PTY + server model follow.
  await page2.getByTestId('fit-terminal').click();
  await expect.poll(async () => (await fleet.session('w1')).cols).toBeLessThan(120);
  await expectBrowserMatchesServer(page2, fleet, s.id);
  await ctx2.close();
});

test('the network goes in the middle of a line and of a message: no command with a hole in it runs, and only words that were not read come back', async ({ page, context }) => {
  await login(page, fleet);
  const s = await fleet.session('w1');
  await openSession(page, fleet, s.id);
  const read = async () => (await fleet.session('w1')).lastPrompt;
  await page.getByTestId('terminal').click();
  await page.keyboard.type('put out');
  await expectScreen(page, /❯ put out/);
  await context.setOffline(true);
  await page.keyboard.type(' none of');
  await expect(page.getByTestId('keys-lost')).toContainText('may be lost, and none are sent now');
  await context.setOffline(false);
  await expect(page.getByTestId('keys-go-on')).toBeEnabled();
  await page.keyboard.type(' the lamps');
  await page.keyboard.press('Enter');
  await page.screenshot({ path: test.info().outputPath('07-keys-lost.png') });
  await expect(page.getByTestId('keys-lost')).toContainText('none were sent since: look first');
  // What was typed as the network went may have got there or not; what followed it did not.
  const stands = /❯ (put out.*?)\s*$/m.exec(await browserScreen(page))![1];
  expect(' none of'.startsWith(stands.slice('put out'.length)), `no hole in «${stands}»`).toBe(true);
  await page.getByTestId('keys-go-on').click();
  await expect(page.getByTestId('keys-lost')).toHaveCount(0);
  await page.keyboard.type(' no lamp');
  await page.keyboard.press('Enter');
  await expect.poll(read, 'what stood there, and what was typed after it was looked at').toBe(`${stands} no lamp`);
  // The hub gets the message, and its reply is lost.
  await page.route('**/api/sessions/*/prompt', async (r) => { await r.fetch(); await r.abort(); }, { times: 1 });
  await page.getByTestId('composer').fill('read all the same');
  await page.getByTestId('composer-send').click();
  await expect(page.getByTestId('session-last-message')).toContainText('Echo: read all the same');
  await expect(page.getByTestId('composer-looking')).toHaveCount(0);
  await page.waitForTimeout(3500); // it came back into the box after three seconds
  await expect(page.getByTestId('composer')).toHaveValue('');
  await expect(page.getByTestId('composer-error')).toHaveCount(0);
  // This one never gets there.
  await page.route('**/api/sessions/*/prompt', (r) => r.abort(), { times: 1 });
  await page.getByTestId('composer').fill('never got there');
  await page.getByTestId('composer-send').click();
  await expect(page.getByTestId('composer-looking')).toContainText(/looks whether this arrived:\s*«never got there»/);
  await page.screenshot({ path: test.info().outputPath('07-looking.png') });
  await expect(page.getByTestId('composer')).toHaveValue('never got there');
  await expect(page.getByTestId('composer-error')).toContainText('found no sign that this arrived');
  await page.screenshot({ path: test.info().outputPath('07-back.png') });
  await page.getByTestId('composer').fill('');
  await page.getByTestId('composer').fill('quite another thing');
  await expect(page.getByTestId('composer-error'), 'said of its own words alone').toHaveCount(0);
  await page.getByTestId('composer').fill('');
  expect(await read()).toBe('read all the same');
});

test('Claude\'s last answer beside the terminal is set as Lysica\'s replies are: its heading, its lines, its table and its link, in the narrow column of a computer and on a phone', async ({ page }) => {
  await login(page, fleet);
  const s = await fleet.readyWorker('alpha', 'words');
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'done\n\n## What changed\nIt reads the new list.\nIt keeps the old one.\n\n> The old one ends tonight.\n\n| File | Lines |\n|---|---|\n| the-importer-of-the-new-price-list/read-every-price.ts | 214 |\n\nSee https://example.com/the-list' });
  await openSession(page, fleet, s.id);
  const answer = page.getByTestId('session-last-message');
  await expect(answer).toContainText('What changed', { timeout: 20_000 });
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    expect(await answer.evaluate((e) => {
      const [head, words, quote, cell, link] = ['[role="heading"]', '[role="heading"] + p', 'blockquote', 'td', 'a'].map((q) => e.querySelector(q)!);
      const all = document.createRange();
      all.selectNodeContents(words);
      return {
        bold: Number(getComputedStyle(head).fontWeight) > Number(getComputedStyle(words).fontWeight), lines: new Set([...all.getClientRects()].map((r) => Math.round(r.top))).size,
        quoted: getComputedStyle(quote).borderLeftWidth, cell: getComputedStyle(cell, '::before').content, link: getComputedStyle(link).display, past: e.scrollWidth - e.clientWidth,
      };
    }), `at ${width} px`).toEqual({ bold: true, lines: 2, quoted: '2px', cell: '"File: "', link: 'inline-block', past: 0 });
    await answer.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath(`answer-${width}.png`), animations: 'disabled' });
    // It goes on: faded where it does, and at its end no letter lies in the fade.
    expect(await answer.evaluate((e) => {
      e.scrollTop = e.scrollHeight;
      const fade = Number(/100% - ([\d.]+)px/.exec(getComputedStyle(e).maskImage)?.[1] ?? NaN), end = document.createRange();
      end.selectNodeContents(e);
      return e.getBoundingClientRect().bottom - end.getBoundingClientRect().bottom >= fade;
    }), `the end of it at ${width} px`).toBe(true);
  }
  // What it was told takes a tap only where two lines do not hold it.
  const told = page.getByTestId('session-last-prompt');
  expect(await told.evaluate((e) => e.tagName), 'eight lines of it').toBe('BUTTON');
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'Put the new page online, then look at it on a phone too, please.' });
  await expect(told).toContainText('Put the new page online', { timeout: 20_000 });
  await expect.poll(() => told.evaluate((e) => [e.tagName, e.scrollHeight <= e.clientHeight + 1])).toEqual(['DIV', true]);
  await fleet.ok('DELETE', `/api/sessions/${s.id}`);
});

/** How many px of the last line of a terminal that holds anything lie outside its frame, under it and over it. */
const lastLine = (page: Page) => page.evaluate(() => {
  const t = (window as unknown as { __fleetTerm: { screen(): string; rows: number } }).__fleetTerm;
  const frame = document.querySelector('[data-testid="terminal-frame"]')!.getBoundingClientRect(), grid = document.querySelector('.xterm-screen')!.getBoundingClientRect();
  const row = grid.height / t.rows, ends = grid.top + t.screen().split('\n').length * row;
  const out = (px: number) => (px > 1 ? Math.round(px) : 0);
  return { under: out(ends - frame.bottom), over: out(frame.top - (ends - row)) };
});

test('a session opens where it is: the end of its terminal and the prompt box in sight on a wide screen, and on a phone, where Fit makes it as narrow as the phone', async ({ page }) => {
  // As a wide and high window left it: more rows than any frame below holds.
  await page.setViewportSize({ width: 1440, height: 1300 });
  await login(page, fleet);
  const s = await fleet.session('w1');
  await openSession(page, fleet, s.id);
  await expectScreen(page, /Echo: seen by both/);
  await page.getByTestId('fit-terminal').click();
  await expect.poll(async () => (await fleet.session('w1')).rows).toBeGreaterThan(40);
  await expectBrowserMatchesServer(page, fleet, s.id);
  for (let i = 1; i <= 6; i++) { await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: `line ${i}` }); await expectScreen(page, new RegExp(`Echo: line ${i}`)); }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${fleet.url}/#/`);
  await openSession(page, fleet, s.id);
  await expectScreen(page, /Echo: line 6/);
  const ends = () => expect.poll(() => lastLine(page), { message: 'the last line of the terminal in its frame' }).toEqual({ under: 0, over: 0 });
  await ends();
  await expect(page.getByTestId('composer')).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: test.info().outputPath('07-wide.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await ends();
  for (const [width, height] of [[360, 640], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => covered(page), { message: `what cannot be tapped at ${width} × ${height}` }).toEqual([]);
  }
  const frame = page.getByTestId('terminal-frame');
  // More comes: it stays at the end. Who scrolled away from there stays where they are.
  const say = async (text: string) => { await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text }); await expectScreen(page, new RegExp(`Echo: ${text}`)); };
  await say('and more');
  await ends();
  await expect.poll(() => frame.evaluate((e) => e.scrollHeight - e.clientHeight)).toBeGreaterThan(40);
  await frame.evaluate((e) => { e.scrollTop = 0; });
  await say('and again');
  expect(await frame.evaluate((e) => e.scrollTop), 'who scrolled up').toBe(0);
  await page.getByTestId('fit-terminal').click();
  await expect.poll(async () => (await fleet.session('w1')).cols, { message: 'the columns a phone has room for' }).toBeLessThanOrEqual(60);
  await expectBrowserMatchesServer(page, fleet, s.id);
  await expect.poll(() => frame.evaluate((e) => e.scrollWidth - e.clientWidth), { message: 'how far the terminal scrolls sideways once it fits' }).toBeLessThanOrEqual(1);
  // What answers a question is on the bar without scrolling it, each as wide as a finger.
  const bar = page.locator('.keybar');
  for (const [width, height] of [[390, 844], [360, 640]]) {
    await page.setViewportSize({ width, height });
    await bar.scrollIntoViewIfNeeded();
    const right = (await bar.boundingBox())!;
    for (const key of ['esc', 'enter', 'up', 'down', '1', '2', '3']) { const b = (await page.getByTestId(`key-${key}`).boundingBox())!; expect(b.x + b.width, `${key} on the bar at ${width} px`).toBeLessThanOrEqual(right.x + right.width + 1); expect(b.width, key).toBeGreaterThanOrEqual(44); }
  }
});

test('Stop pressed twice stops a session and takes nothing off the list: «Remove from list» comes elsewhere, and takes no press for a second', async ({ page }) => {
  await login(page, fleet);
  for (const width of [390, 1440]) {
    const s = await fleet.readyWorker('alpha', `twice-${width}`);
    await page.setViewportSize({ width, height: 900 });
    await openSession(page, fleet, s.id);
    if (width < 700) await page.getByTestId('session-settings').click();
    const stop = (await page.getByTestId('kill-session').boundingBox())!;
    await page.getByTestId('kill-session').click();
    const remove = page.getByTestId('forget-session');
    await remove.waitFor();
    const box = (await remove.boundingBox())!, x = stop.x + stop.width / 2, y = stop.y + stop.height / 2;
    expect(x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height, `under the pointer at ${width} px`).toBe(false);
    await remove.click({ force: true });
    await page.waitForTimeout(1200);
    expect((await fleet.session(`twice-${width}`)).state).toBe('exited');
    await remove.click();
    await expect.poll(async () => (await fleet.state()).sessions.some((o) => o.id === s.id)).toBe(false);
  }
});

test('kill and forget', async ({ page }) => {
  await login(page, fleet);
  const s = await fleet.session('w1');
  await openSession(page, fleet, s.id);
  page.on('dialog', (d) => void d.accept());
  await page.getByTestId('kill-session').click();
  await expect(page.getByTestId('panel').getByTestId('state-badge')).toHaveText(/exited/, { timeout: 20_000 });
  // It ended: nothing is typed into it or set on it any more, and a terminal that holds nothing takes no room.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const gone of ['composer', 'key-enter', 'grant-select', 'autorotate-toggle', 'handoff-account', 'session-settings']) await expect(page.getByTestId(gone), gone).toHaveCount(0);
  await expect(page.getByTestId('terminal')).toBeHidden();
  await expect(page.getByTestId('session-last-message')).toContainText('Echo: and again');
  await expect(page.getByTestId('session-events')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('08-ended.png') });
  await page.getByTestId('forget-session').click();
  await expect.poll(async () => (await fleet.state()).sessions.some((x) => x.id === s.id)).toBe(false);
});

// A session's own git worktree (N-7, ADR-025), in one repository both tests share.
const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=fleet-e2e', '-c', 'user.email=someone@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
const sharedRepo = () => path.join(fleet.root('alpha'), 'shared');

test('N-7 AC-1, AC-2, AC-4: off by default; two sessions in one repository get two worktrees and share no file; a folder outside a repository is refused', async ({ page }) => {
  const repo = sharedRepo();
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'first');
  // AC-2: without the option the session runs in the folder itself, as before.
  const plain = await fleet.ok<SessionInfo>('POST', '/api/sessions', { nodeId: await fleet.nodeId('alpha'), cwd: repo, name: 'wt0' });
  expect([fs.realpathSync(plain.cwd), plain.worktree ?? null]).toEqual([fs.realpathSync(repo), null]);
  await fleet.ok('DELETE', `/api/sessions/${plain.id}`);
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === plain.id && x.state === 'exited'), 20_000, 'wt0 exited');
  await fleet.ok('POST', `/api/sessions/${plain.id}/forget`);

  await login(page, fleet);
  await page.getByTestId('new-session').click();
  await page.getByTestId('ns-cwd').fill(repo);
  await page.getByTestId('ns-cwd').press('Escape');
  await expect(page.getByTestId('ns-worktree')).not.toBeChecked();
  await expect(page.getByTestId('ns-worktree-more')).toHaveCount(0);
  await page.getByTestId('ns-worktree').check();
  await expect(page.getByTestId('ns-worktree-more'), 'what it takes and what goes with it, in sight').toContainText(/must be in a git repository\. .*node_modules.*by hand/);
  await page.getByTestId('ns-name').fill('wt1');
  await page.screenshot({ path: test.info().outputPath('10-worktree-dialog.png'), animations: 'disabled' });
  await page.getByTestId('ns-submit').click();
  await page.waitForURL(/#\/session\//);
  const one = await fleet.session('wt1');
  expect(one.worktree?.repo).toBe(fs.realpathSync(repo));
  expect(one.cwd).toBe(one.worktree?.path);
  await expect(page.getByTestId('session-branch')).toContainText(one.worktree!.branch);
  await page.getByTestId('panel').getByTestId('trust-folder').click();
  await expect(page.getByTestId('panel').getByTestId('state-badge')).toHaveText(/idle/);
  await page.screenshot({ path: test.info().outputPath('11-worktree-session.png'), animations: 'disabled' });

  // Off again for the next one (UX rule 5); in a folder that is no repository the start is refused, and the dialog stays.
  await login(page, fleet);
  await page.getByTestId('new-session').click();
  await expect(page.getByTestId('ns-worktree')).not.toBeChecked();
  await page.getByTestId('ns-cwd').fill(fleet.root('alpha'));
  await page.getByTestId('ns-cwd').press('Escape');
  await page.getByTestId('ns-worktree').check();
  await page.getByTestId('ns-name').fill('nowhere');
  await page.getByTestId('ns-submit').click();
  await expect(page.getByTestId('form-error')).toContainText('it needs a folder in a git repository');
  await expect(page.getByTestId('ns-submit')).toBeVisible();
  // On a phone the form is longer than the screen: what refused it is in view, whole, with the setting.
  git(repo, 'config', 'pull.rebase', 'true');
  await page.setViewportSize({ width: 360, height: 780 });
  await page.getByTestId('ns-cwd').fill(repo);
  await page.getByTestId('ns-cwd').press('Escape');
  await page.getByTestId('ns-submit').click();
  await expect(page.getByTestId('form-error')).toContainText(`No separate copy of ${fs.realpathSync(repo)}`);
  await expect(page.getByTestId('form-error')).toContainText('the repository sets pull.rebase in its own git settings');
  await expect(page.getByTestId('form-error')).toBeInViewport({ ratio: 1 });
  git(repo, 'config', '--unset', 'pull.rebase');
  await page.setViewportSize({ width: 1280, height: 800 });
  expect((await fleet.state()).sessions.some((x) => x.name === 'nowhere'), 'nothing started, not in the shared folder either').toBe(false);
  const refused = await fleet.api<{ error: string }>('POST', '/api/sessions', { nodeId: await fleet.nodeId('alpha'), cwd: fleet.root('alpha'), worktree: true });
  expect([refused.status, refused.data.error]).toEqual([400, expect.stringContaining('it needs a folder in a git repository')]);

  const two = await fleet.readyWorker('alpha', 'wt2', { cwd: repo, worktree: true });
  expect(two.worktree?.branch).not.toBe(one.worktree?.branch);
  for (const [s, file] of [[one, 'one.txt'], [two, 'two.txt']] as const) {
    await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: `create file ${file}` });
    await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.state === 'awaiting-permission'), 15_000, `${s.name} asks to write`);
    await fleet.ok('POST', `/api/sessions/${s.id}/answer`, { choice: 1 });
    await expect.poll(() => fs.existsSync(path.join(s.cwd, file))).toBe(true);
  }
  expect([fs.existsSync(path.join(one.cwd, 'two.txt')), fs.existsSync(path.join(two.cwd, 'one.txt')), fs.existsSync(path.join(repo, 'one.txt'))]).toEqual([false, false, false]);
  expect(git(repo, 'status', '--porcelain'), 'the shared folder sees neither').toBe('');
});

test('N-7 AC-3: Remove takes a clean, merged worktree with its branch; one with work in it stays, and Fleet says where and why', async ({ page }) => {
  const repo = sharedRepo();
  const [one, two] = [await fleet.session('wt1'), await fleet.session('wt2')];
  const three = await fleet.readyWorker('alpha', 'wt3', { cwd: repo, worktree: true });
  for (const s of [two, three]) await fleet.ok('DELETE', `/api/sessions/${s.id}`);
  await fleet.waitFor((st) => [two, three].every((s) => st.sessions.some((x) => x.id === s.id && x.state === 'exited')), 20_000, 'wt2 and wt3 exited');
  await login(page, fleet);

  // Untouched: removed from the list with its branch, and nothing warns.
  await openPanel(page, 'list');
  await page.getByTestId('panel').locator('summary', { hasText: 'Finished' }).click();
  await page.getByTestId('session-row-wt3').getByRole('button', { name: /Remove from list/ }).click();
  await expect(page.getByTestId('toast').filter({ hasText: 'Removing its separate copy too' })).toBeVisible();
  await expect.poll(() => fs.existsSync(three.worktree!.path), { timeout: 30_000 }).toBe(false);
  await expect.poll(() => git(repo, 'branch', '--list', three.worktree!.branch)).toBe('');
  await fleet.waitFor((st) => st.events.some((e) => e.kind === 'session.worktree' && e.sessionId === three.id && e.data.fate === 'removed'), 15_000, 'wt3 said removed');
  await expect(page.getByTestId('toast').filter({ hasText: 'Its separate copy stays' })).toHaveCount(0);

  // A new file in it: the panel's Remove keeps it, and says where and why.
  await openSession(page, fleet, one.id);
  page.on('dialog', (d) => void d.accept());
  await page.getByTestId('kill-session').click();
  await expect(page.getByTestId('panel').getByTestId('state-badge')).toHaveText(/exited/, { timeout: 20_000 });
  await page.getByTestId('forget-session').click();
  const kept = page.getByTestId('toast').filter({ hasText: 'Its separate copy stays' });
  await expect(kept).toContainText(one.worktree!.path);
  await expect(kept).toContainText('1 new file');
  await page.screenshot({ path: test.info().outputPath('12-worktree-kept.png'), animations: 'disabled' });
  expect(fs.existsSync(path.join(one.cwd, 'one.txt'))).toBe(true);
  await fleet.waitFor((st) => st.events.some((e) => e.kind === 'session.worktree' && e.sessionId === one.id && e.data.fate === 'kept'), 15_000, 'wt1 said kept');
  // The toast goes; the line that stays says whose copy it is, where and why, whole.
  await openPanel(page, 'list');
  const line = page.getByTestId('list-view').locator('.ev-warn', { hasText: 'separate copy stays' }).filter({ hasText: one.worktree!.path });
  await expect(line.locator('.chip').first()).toHaveText('wt1');
  await expect(line.locator('.ev-detail')).toHaveText(`It is in ${one.worktree!.path}, on ${one.worktree!.branch}. It has 1 new file.`);

  // The API's answer says the same, and the work is still there.
  const r = await fleet.ok<{ ok: true; worktree?: WorktreeFate }>('POST', `/api/sessions/${two.id}/forget`);
  expect(r.worktree).toEqual(expect.objectContaining({ path: two.worktree!.path, branch: two.worktree!.branch, fate: 'kept', reason: expect.stringContaining('1 new file') }));
  expect(fs.existsSync(path.join(two.cwd, 'two.txt'))).toBe(true);
  expect(git(repo, 'branch', '--list', one.worktree!.branch, two.worktree!.branch).split('\n').length).toBe(2);
});

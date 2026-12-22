// The core loop through the browser: account onboarding in the web terminal, spawning a session, the
// real TUI rendered by xterm.js == the node's headless screen, typing, composer, permissions, late join,
// resize, kill.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { Fleet } from '../src/harness.ts';
import { login, openPanel, openSession, expectScreen, expectBrowserMatchesServer, browserScreen } from '../src/ui.ts';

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
  await page.screenshot({ path: test.info().outputPath('01-onboarding.png') });
  await page.getByTestId('terminal').click();
  await page.keyboard.press('Enter');
  await expectScreen(page, /Select login method:/);
  await page.keyboard.press('Enter');
  await expectScreen(page, /Paste code here if prompted/);
  await page.screenshot({ path: test.info().outputPath('02-oauth-url.png') });
  await page.keyboard.type('CODE-FROM-MY-PHONE');
  await page.keyboard.press('Enter');
  await expectScreen(page, /Login successful/);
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

test('kill and forget', async ({ page }) => {
  await login(page, fleet);
  const s = await fleet.session('w1');
  await openSession(page, fleet, s.id);
  page.on('dialog', (d) => void d.accept());
  await page.getByTestId('kill-session').click();
  await expect(page.getByTestId('panel').getByTestId('state-badge')).toHaveText(/exited/, { timeout: 20_000 });
  await page.getByTestId('forget-session').click();
  await expect.poll(async () => (await fleet.state()).sessions.some((x) => x.id === s.id)).toBe(false);
});

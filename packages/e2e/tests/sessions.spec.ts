// The core loop through the browser: account onboarding in the web terminal, spawning a session, the
// real TUI rendered by xterm.js == the node's headless screen, typing, composer, permissions, late join,
// resize, kill.
import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Fleet } from '../src/harness.ts';
import { login, openSession, expectScreen, expectBrowserMatchesServer, browserScreen } from '../src/ui.ts';

let fleet: Fleet;
test.beforeAll(async () => { fleet = await Fleet.start({ nodes: ['alpha'] }); });
test.afterAll(async () => { await fleet?.stop(); });
test.describe.configure({ mode: 'serial' });

test('add an account and log in through the browser terminal (onboarding -> OAuth code -> ready)', async ({ page }) => {
  await login(page, fleet);
  // First run: nothing but an invitation to connect an account.
  await expect(page.getByTestId('onboarding')).toBeVisible();
  await page.getByTestId('add-account').click();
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
  await page.getByTestId('nav-fleet').click();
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
  await expect(page.getByTestId('state-badge')).toHaveText(/gate/);
  await expectBrowserMatchesServer(page, fleet, s.id);
  await page.screenshot({ path: test.info().outputPath('03-trust-gate.png') });
  // Answer the gate with the key bar (mobile-friendly path).
  await page.getByTestId('key-down').click();
  await page.getByTestId('key-enter').click();
  await expect(page.getByTestId('state-badge')).toHaveText(/idle/);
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
    return { grids: w.__grids, widths: w.__widths, gutter: getComputedStyle(document.documentElement).scrollbarGutter };
  });
  expect(seen.gutter).toBe('stable');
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

test('permission dialog: panel appears, Approve writes the file, events are recorded', async ({ page }) => {
  await login(page, fleet);
  const s = await fleet.session('w1');
  await openSession(page, fleet, s.id);
  await page.getByTestId('composer').fill('create file approved.txt');
  await page.getByTestId('composer-send').click();
  await expect(page.getByTestId('permission-panel')).toBeVisible();
  await expect(page.getByTestId('permission-panel')).toContainText('approved.txt');
  await expectScreen(page, /Do you want to create approved\.txt\?/);
  await page.screenshot({ path: test.info().outputPath('05-permission.png') });
  await page.getByTestId('perm-1').click();
  await expect(page.getByTestId('session-last-message')).toContainText('Created approved.txt');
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
  await expect(page.getByTestId('state-badge')).toHaveText(/exited/, { timeout: 20_000 });
  await page.getByTestId('forget-session').click();
  await expect.poll(async () => (await fleet.state()).sessions.some((x) => x.id === s.id)).toBe(false);
});

test('a session in its own worktree (N-7): off by default, two share one repository without touching, and the work stays after Remove', async ({ page }) => {
  const repo = path.join(fleet.root('alpha'), 'shared');
  const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=fleet-e2e', '-c', 'user.email=someone@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  fs.mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'first');
  await login(page, fleet);
  await page.getByTestId('new-session').click();
  await page.getByTestId('ns-cwd').fill(repo);
  await page.getByTestId('ns-cwd').press('Escape');
  await expect(page.getByTestId('ns-worktree')).not.toBeChecked();
  await page.getByTestId('ns-worktree').check();
  await page.getByTestId('ns-name').fill('wt1');
  await page.screenshot({ path: test.info().outputPath('10-worktree-dialog.png'), animations: 'disabled' });
  await page.getByTestId('ns-submit').click();
  await page.waitForURL(/#\/session\//);
  const one = await fleet.session('wt1');
  expect(one.worktree?.repo).toBe(repo);
  await expect(page.getByTestId('session-branch')).toContainText(one.worktree!.branch);
  await page.getByTestId('trust-folder').click();
  await expect(page.getByTestId('state-badge')).toHaveText(/idle/);
  await page.screenshot({ path: test.info().outputPath('11-worktree-session.png'), animations: 'disabled' });

  const two = await fleet.readyWorker('alpha', 'wt2', { cwd: repo, worktree: true });
  for (const [s, file] of [[one, 'one.txt'], [two, 'two.txt']] as const) {
    await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: `create file ${file}` });
    await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.state === 'awaiting-permission'), 15_000, 'asks to write');
    await fleet.ok('POST', `/api/sessions/${s.id}/answer`, { choice: 1 });
    await expect.poll(() => fs.existsSync(path.join(s.cwd, file))).toBe(true);
  }
  expect(fs.existsSync(path.join(one.cwd, 'two.txt')) || fs.existsSync(path.join(two.cwd, 'one.txt'))).toBe(false);
  expect(git(repo, 'status', '--porcelain')).toBe('');

  await fleet.ok('DELETE', `/api/sessions/${one.id}`);
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === one.id && x.state === 'exited'), 20_000, 'wt1 exited');
  await fleet.ok('POST', `/api/sessions/${one.id}/forget`);
  expect(fs.existsSync(path.join(one.cwd, 'one.txt'))).toBe(true);

  const plain = await fleet.api<{ error: string }>('POST', '/api/sessions', { nodeId: await fleet.nodeId('alpha'), cwd: fleet.root('alpha'), worktree: true });
  expect([plain.status, plain.data.error]).toEqual([400, expect.stringContaining('it needs a folder in a git repository')]);
});

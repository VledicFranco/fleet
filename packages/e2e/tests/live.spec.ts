// LIVE: the real `claude` CLI end to end (opt-in: FLEET_LIVE=1). Uses an existing, already logged-in
// config dir adopted as an account (FLEET_LIVE_CONFIG_DIR, default ~/.claude) — Fleet never reads its
// credentials (RFC §6.1 P-3). Spends a few small Haiku turns. Side effects on that config dir: folder-trust
// entries for the temp dirs and small transcripts, exactly like using Claude Code by hand.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Fleet } from '../src/harness.ts';
import { login, openSession, expectScreen, expectBrowserMatchesServer } from '../src/ui.ts';
import type { AccountInfo, SessionInfo } from '@fleet/protocol';

test.skip(!process.env.FLEET_LIVE, 'set FLEET_LIVE=1 to run against the real Claude Code CLI');
test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

let fleet: Fleet;
let acct: AccountInfo;
let worker: SessionInfo;
const MODEL = process.env.FLEET_LIVE_MODEL ?? 'haiku';

test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['live'], claudeBin: process.env.FLEET_LIVE_CLAUDE_BIN ?? 'claude' });
  const configDir = process.env.FLEET_LIVE_CONFIG_DIR ?? path.join(os.homedir(), '.claude');
  acct = await fleet.ok<AccountInfo>('POST', '/api/accounts', { nodeId: await fleet.nodeId('live'), name: 'mine', adoptConfigDir: configDir });
  await expect.poll(async () => (await fleet.account('mine')).status, { timeout: 30_000 }).toBe('ready');
});
test.afterAll(async () => { await fleet?.stop(); });

test('live: adopted account is recognized via `claude auth status` (no credential access)', async () => {
  const a = await fleet.account('mine');
  expect(a.adopted).toBe(true);
  expect(a.email).toBeTruthy();
  expect((await fleet.state()).nodes[0].claudeVersion).toMatch(/^\d+\.\d+\.\d+/);
});

test('live: real Claude Code TUI in the browser — trust gate, prompt via composer, Stop hook result, exact screen parity', async ({ page }) => {
  const cwd = path.join(fleet.root('live'), 'live-proj');
  fs.mkdirSync(cwd, { recursive: true });
  worker = await fleet.ok<SessionInfo>('POST', '/api/sessions', { nodeId: await fleet.nodeId('live'), accountId: acct.id, cwd, name: 'live-worker', model: MODEL, permissionMode: 'default' });
  await login(page, fleet);
  await openSession(page, fleet, worker.id);
  await expectScreen(page, /Quick safety check|trust this folder/, 60_000);
  await expect(page.getByTestId('state-badge')).toHaveText(/gate/);
  await page.screenshot({ path: test.info().outputPath('live-01-trust.png'), animations: 'disabled' });
  // One click: Fleet presses Enter only once "Yes, I trust this folder" is the highlighted option.
  await page.getByTestId('trust-folder').click();
  await expect(page.getByTestId('state-badge')).toHaveText(/idle/, { timeout: 60_000 });
  await expectScreen(page, /Claude Code v\d/);
  await page.getByTestId('composer').fill('Reply with exactly this text and nothing else: fleet-live-ok');
  await page.getByTestId('composer-send').click();
  await expect(page.getByTestId('session-last-message')).toContainText('fleet-live-ok', { timeout: 90_000 });
  await expectScreen(page, /fleet-live-ok/);
  await expectBrowserMatchesServer(page, fleet, worker.id);
  await page.screenshot({ path: test.info().outputPath('live-02-answer.png') });
  // RFC S-2: a multi-line prompt goes in as one bracketed paste; UserPromptSubmit carries the full text.
  const multi = 'Reply with exactly: multi-ok\nThis second line belongs to the same prompt.';
  await page.getByTestId('composer').fill(multi);
  await page.getByTestId('composer-send').click();
  await expect(page.getByTestId('session-last-message')).toContainText('multi-ok', { timeout: 90_000 });
  expect((await fleet.session('live-worker')).lastPrompt).toBe(multi);
});

test('live: permission dialog from real Claude Code is surfaced and approved from the UI', async ({ page }) => {
  await login(page, fleet);
  await openSession(page, fleet, worker.id);
  await page.getByTestId('composer').fill('Use the Write tool to create a file named live.txt containing just the word ok. Do not do anything else.');
  await page.getByTestId('composer-send').click();
  await expect(page.getByTestId('permission-panel')).toBeVisible({ timeout: 90_000 });
  await page.screenshot({ path: test.info().outputPath('live-03-permission.png') });
  await page.getByTestId('perm-1').click();
  await expect.poll(() => fs.existsSync(path.join(worker.cwd, 'live.txt')), { timeout: 90_000 }).toBe(true);
  await expect(page.getByTestId('state-badge')).toHaveText(/idle/, { timeout: 90_000 });
});

test('live: /usage probe reads real account usage without tokens', async () => {
  const a = await fleet.ok<AccountInfo>('POST', `/api/accounts/${acct.id}/probe`);
  expect(a.usage?.source).toBe('probe');
  expect(typeof a.usage?.weekPct).toBe('number');
});

test('live: a real supervisor Claude drives the worker through the fleet MCP tools', async ({ page }) => {
  await fleet.ok('POST', `/api/sessions/${worker.id}/grant`, { grant: 'drive' });
  await login(page, fleet);
  await page.getByTestId('sup-node').selectOption({ label: 'live' });
  await page.getByTestId('sup-model').selectOption(MODEL);
  await page.getByTestId('sup-submit').click();
  await page.waitForURL(/#\/session\//);
  await page.waitForFunction(() => !!(window as unknown as { __fleetTerm?: unknown }).__fleetTerm);
  const sup = (await fleet.state()).sessions.find((s) => s.role === 'supervisor')!;
  await expect.poll(async () => (await fleet.session('supervisor')).state, { timeout: 60_000 }).toMatch(/gate|idle/);
  if ((await fleet.session('supervisor')).gate === 'trust') await page.getByTestId('trust-folder').click();
  await expect(page.getByTestId('state-badge')).toHaveText(/idle/, { timeout: 60_000 });
  await page.getByTestId('composer').fill('Use your fleet MCP tools: call fleet_send_prompt with session "live-worker" and text "Reply with exactly: via-supervisor", then call fleet_wait on "live-worker", then tell me its last message.');
  await page.getByTestId('composer-send').click();
  await expect.poll(async () => (await fleet.session('live-worker')).lastMessage ?? '', { timeout: 180_000 }).toContain('via-supervisor');
  await expect.poll(async () => (await fleet.session('supervisor')).state, { timeout: 120_000 }).toBe('idle');
  await openSession(page, fleet, sup.id);
  await page.screenshot({ path: test.info().outputPath('live-04-supervisor.png') });
  const audit = await fleet.ok<{ events: Array<{ kind: string; actor: string; sessionId: string }> }>('GET', '/api/audit?limit=50');
  expect(audit.events.some((e) => e.kind === 'audit.prompt' && e.actor === 'supervisor' && e.sessionId === worker.id)).toBe(true);
});

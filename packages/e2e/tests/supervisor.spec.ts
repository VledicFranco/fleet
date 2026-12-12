// Supervisor (RFC §4.5): the fleet MCP server as a Claude Code session would load it; grants,
// suggestions, arbitration (human wins), audit; and the supervisor session wiring itself.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Fleet, FLEET_ROOT, humanWindowPassed } from '../src/harness.ts';
import { login, openSession, expectScreen } from '../src/ui.ts';
import type { SessionInfo } from '@fleet/protocol';

let fleet: Fleet;
let mcp: Client;
let worker: SessionInfo;

async function connectMcp(command: string, args: string[], env: Record<string, string>): Promise<Client> {
  const c = new Client({ name: 'e2e-supervisor', version: '0.0.0' });
  await c.connect(new StdioClientTransport({ command, args, env: { ...(process.env as Record<string, string>), ...env }, cwd: FLEET_ROOT }));
  return c;
}
async function call(name: string, args: Record<string, unknown> = {}): Promise<{ text: string; isError: boolean }> {
  const r = (await mcp.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
  return { text: r.content.map((c) => c.text).join('\n'), isError: Boolean(r.isError) };
}

test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha', 'beta'] });
  await fleet.loggedInAccount('alpha', 'main');
  await fleet.loggedInAccount('beta', 'beta-main');
  worker = await fleet.readyWorker('beta', 'builder');
  // readyWorker answered the trust gate as the owner. Let the "human is typing" window pass,
  // or the supervisor's first prompt is correctly refused with 409.
  await humanWindowPassed();
  const tsx = import.meta.resolve('tsx');
  mcp = await connectMcp(process.execPath, ['--import', tsx, path.join(FLEET_ROOT, 'packages/mcp/src/main.ts')], { FLEET_HUB_URL: fleet.url, FLEET_API_TOKEN: fleet.apiToken });
});
test.afterAll(async () => { await mcp?.close(); await fleet?.stop(); });
test.describe.configure({ mode: 'serial' });

test('fleet MCP exposes the supervisor tools and a cross-node status', async () => {
  const tools = (await mcp.listTools()).tools.map((t) => t.name).sort();
  expect(tools).toEqual(['fleet_answer_permission', 'fleet_handoff', 'fleet_interrupt', 'fleet_keys', 'fleet_kill', 'fleet_last_message', 'fleet_list_sessions', 'fleet_probe_usage', 'fleet_read_screen', 'fleet_release', 'fleet_send_prompt', 'fleet_spawn', 'fleet_status', 'fleet_wait',
    'gemini_design_image', 'gemini_edit_image', 'gemini_gallery', 'gemini_look', 'gemini_search'].sort());
  const st = JSON.parse((await call('fleet_status')).text);
  expect(st.nodes.map((n: { name: string }) => n.name).sort()).toEqual(['alpha', 'beta']);
  expect(st.sessions.find((s: { name: string }) => s.name === 'builder').node).toBe('beta');
  const screen = await call('fleet_read_screen', { session: 'builder' });
  expect(screen.text).toMatch(/Claude Code v2\.1\.999/);
});

test('observe-only session: supervisor prompt becomes a suggestion; the owner accepts it in the UI', async ({ page }) => {
  const r = JSON.parse((await call('fleet_send_prompt', { session: 'builder', text: 'run the tests please' })).text);
  expect(r.suggested).toBe(true);
  expect((await call('fleet_keys', { session: 'builder', keys: ['enter'] })).text).toMatch(/403/);
  await login(page, fleet);
  await openSession(page, fleet, worker.id);
  await expect(page.getByTestId('suggestion')).toContainText('run the tests please');
  await page.screenshot({ path: test.info().outputPath('suggestion.png') });
  await page.getByTestId('suggestion-accept').click();
  await expect(page.getByTestId('session-last-message')).toContainText('Echo: run the tests please');
});

test('owner grants drive: supervisor prompts, waits, reads the result, and answers a permission dialog', async ({ page }) => {
  await login(page, fleet);
  await openSession(page, fleet, worker.id);
  await page.getByTestId('grant-select').selectOption('drive');
  await expect.poll(async () => (await fleet.session('builder')).grant).toBe('drive');
  // The previous test ended with the owner accepting a suggestion: that is the owner's input, and until the
  // "human is typing" window passes the supervisor is correctly refused (409). Under load this test reached its
  // first prompt inside the window and failed (seen 2026-12-11), so it waits the window out.
  await humanWindowPassed();
  expect(JSON.parse((await call('fleet_send_prompt', { session: 'builder', text: 'summarize the repo' })).text).accepted).toBe(true);
  const waited = JSON.parse((await call('fleet_wait', { session: 'builder', timeoutSec: 20 })).text);
  expect(waited.timedOut).toBe(false);
  expect(JSON.parse((await call('fleet_last_message', { session: 'builder' })).text).lastMessage).toBe('Echo: summarize the repo');
  await call('fleet_send_prompt', { session: 'builder', text: 'create file from-supervisor.txt' });
  const perm = JSON.parse((await call('fleet_wait', { session: 'builder', until: 'permission', timeoutSec: 20 })).text);
  expect(perm.pendingPermission.tool).toBe('Write');
  await call('fleet_answer_permission', { session: 'builder', choice: 1 });
  await call('fleet_wait', { session: 'builder', timeoutSec: 20 });
  expect(fs.readFileSync(path.join(worker.cwd, 'from-supervisor.txt'), 'utf8')).toBe('ok\n');
  await expectScreen(page, /Created from-supervisor\.txt/);
});

test('arbitration: while the owner is typing, the supervisor is refused; it can never change grants', async ({ page }) => {
  await login(page, fleet);
  await openSession(page, fleet, worker.id);
  await page.getByTestId('terminal').click();
  await page.keyboard.type('owner typing');
  const blocked = await call('fleet_send_prompt', { session: 'builder', text: 'interjection' });
  expect(blocked.isError).toBe(true);
  expect(blocked.text).toMatch(/409.*human is typing/);
  const grant = await fleet.api('POST', `/api/sessions/${worker.id}/grant`, { grant: 'drive' }, 'supervisor');
  expect(grant.status).toBe(403);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('session-last-message')).toContainText('Echo: owner typing');
});

test('supervisor can spawn on another node (account auto-picked) and its actions are audited', async ({ page }) => {
  fs.mkdirSync(path.join(fleet.root('alpha'), 'svc'), { recursive: true });
  const spawned = JSON.parse((await call('fleet_spawn', { node: 'alpha', cwd: path.join(fleet.root('alpha'), 'svc'), name: 'svc-worker' })).text);
  expect(spawned.node).toBe('alpha');
  expect(spawned.account).toBe('main');
  await login(page, fleet);
  await page.getByTestId('nav-audit').click();
  const rows = page.getByTestId('audit-row');
  await expect(rows.filter({ hasText: 'supervisor' }).filter({ hasText: 'spawn' }).first()).toBeVisible();
  await expect(rows.filter({ hasText: 'supervisor' }).filter({ hasText: 'suggest' }).first()).toBeVisible();
  await expect(page.locator('[data-testid="audit-row"][data-actor="human"][data-kind="audit.grant"]').first()).toBeVisible();
  // Filter: only what the supervisor did.
  await page.getByTestId('audit-filter-supervisor').click();
  await expect(page.locator('[data-testid="audit-row"][data-actor="human"]')).toHaveCount(0);
  await expect(rows.first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('audit.png'), fullPage: true });
});

test('start the supervisor from the UI: a Claude Code session with the fleet MCP + charter; its MCP config really works', async ({ page }) => {
  await login(page, fleet);
  await page.getByTestId('sup-node').selectOption({ label: 'alpha' });
  await page.getByTestId('sup-submit').click();
  await page.waitForURL(/#\/session\//);
  await page.waitForFunction(() => !!(window as unknown as { __fleetTerm?: unknown }).__fleetTerm);
  // The supervisor works from the node's root folder; like any session, the owner trusts it once.
  await expectScreen(page, /Quick safety check/);
  await page.getByTestId('key-down').click();
  await page.getByTestId('key-enter').click();
  await expectScreen(page, /MCP servers: fleet/);
  await expectScreen(page, /System prompt appended/);
  const sup = (await fleet.state()).sessions.find((s) => s.role === 'supervisor')!;
  expect(sup.nodeId).toBe(await fleet.nodeId('alpha'));
  // Launch the MCP server exactly as Claude Code would from the generated --mcp-config, and use it.
  const cfg = JSON.parse(fs.readFileSync(path.join(fleet.nodes.get('alpha')!.dataDir, 'sessions', sup.id, 'mcp.json'), 'utf8'));
  const srv = cfg.mcpServers.fleet;
  const c = await connectMcp(srv.command, srv.args, srv.env);
  const r = (await c.callTool({ name: 'fleet_list_sessions', arguments: {} })) as { content: Array<{ text: string }> };
  expect(r.content[0].text).toContain('builder');
  await c.close();
});

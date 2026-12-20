// Auth (single owner, no password: ADR-013), node enrollment, multi-node fleet view, and the hub's security boundaries.
import { test, expect } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';
import WebSocket from 'ws';
import { Fleet } from '../src/harness.ts';
import { login } from '../src/ui.ts';

let fleet: Fleet;
test.beforeAll(async () => { fleet = await Fleet.start({ nodes: ['alpha', 'beta'] }); });
test.afterAll(async () => { await fleet?.stop(); });

test('the page opens the fleet without a password, with both nodes online, and has no logout', async ({ page }) => {
  await login(page, fleet);
  await expect(page.locator('input[type=password]')).toHaveCount(0);
  await expect(page.getByTestId('logout')).toHaveCount(0);
  for (const n of ['alpha', 'beta']) {
    const card = page.getByTestId(`node-card-${n}`);
    await expect(card).toBeVisible();
    await expect(card.getByTestId('node-online')).toHaveText(/online/i);
    await expect(card).toContainText('2.1.999');
  }
  await page.screenshot({ path: test.info().outputPath('fleet-two-nodes.png'), fullPage: true });
});

test('a name the hub does not answer to: the page says why, with no cookie, and does not keep asking', async ({ page }) => {
  // Chromium resolves *.localhost to this computer, as a rebound name would; the hub answers only localhost itself.
  const url = fleet.url.replace('127.0.0.1', 'fleet.localhost');
  const asked: string[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/')) asked.push(r.url()); });
  await page.goto(url);
  await expect(page.getByTestId('hub-refused')).toBeVisible();
  await expect(page.getByTestId('hub-refused')).toContainText('FLEET_HUB_ALLOWED_HOSTS');
  await expect(page.getByTestId('hub-unreachable')).toHaveCount(0);
  expect((await page.context().cookies(url)).filter((c) => c.name === 'fleet_session')).toEqual([]);
  const before = asked.length;
  await page.waitForTimeout(4000); // longer than the unreachable screen's 3 s recheck
  expect(asked.length, 'no polling').toBe(before);
});

test('installable: the page links a manifest with its icons, and its service worker takes the whole app', async ({ page }) => {
  await page.goto(fleet.url);
  const manifest = await page.evaluate(async () => {
    const r = await fetch(document.querySelector('link[rel=manifest]')!.getAttribute('href')!);
    const body = await r.json();
    const icons = await Promise.all(body.icons.map(async (i: { src: string }) => (await fetch(i.src)).status));
    return { type: r.headers.get('content-type'), display: body.display, icons };
  });
  expect(manifest).toEqual({ type: 'application/manifest+json', display: 'standalone', icons: [200, 200, 200] });
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope);
  expect(scope).toBe(new URL('/', fleet.url).href);
  await login(page, fleet);
  await expect(page.getByTestId('node-card-alpha')).toBeVisible();

  // The installed app opening while the hub is down: the worker serves the cached shell, and the page must say the hub
  // is unreachable, then come back on its own.
  await fleet.stopHub();
  await page.reload();
  await expect(page.getByTestId('hub-unreachable')).toBeVisible();
  await fleet.startHub();
  await expect(page.getByTestId('nav-fleet')).toBeVisible({ timeout: 30_000 });
  for (const n of ['alpha', 'beta']) await expect(page.getByTestId(`node-card-${n}`).getByTestId('node-online')).toHaveText(/online/i, { timeout: 30_000 });
});

test('API and browser WebSocket require auth; cross-origin WebSocket is refused', async () => {
  expect((await fetch(`${fleet.url}/api/fleet`)).status).toBe(401);
  const status = (headers: Record<string, string>) => new Promise<number>((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${fleet.port}/ws`, { headers });
    ws.on('unexpected-response', (_q, res) => resolve(res.statusCode ?? 0));
    ws.on('open', () => { ws.close(); resolve(101); });
    ws.on('error', () => resolve(-1));
  });
  expect(await status({})).toBe(401);
  // A valid cookie from another origin (CSWSH) is refused too.
  const r = await fetch(`${fleet.url}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  const cookie = r.headers.get('set-cookie')!.split(';')[0];
  expect(await status({ cookie, origin: 'https://evil.example' })).toBe(401);
  expect(await status({ cookie, origin: fleet.url })).toBe(101);
});

test('a node with the wrong enrollment token is rejected and never joins', async () => {
  await fleet.startNode('intruder', {}, 'wrong-token');
  await new Promise((r) => setTimeout(r, 2500));
  const st = await fleet.state();
  expect(st.nodes.map((n) => n.name)).not.toContain('intruder');
  expect(fs.readFileSync(fleet.nodes.get('intruder')!.log, 'utf8')).toMatch(/HTTP 401/);
  await fleet.stopNode('intruder');
});

test('policy: bypassPermissions refused, cwd outside the node roots refused, supervisor cannot do owner-only actions', async () => {
  const acc = await fleet.loggedInAccount('alpha', 'policy');
  const nodeId = await fleet.nodeId('alpha');
  const bypass = await fleet.api('POST', '/api/sessions', { nodeId, accountId: acc.id, cwd: path.join(fleet.root('alpha'), 'proj'), permissionMode: 'bypassPermissions' });
  expect(bypass.status).toBe(403);
  const outside = await fleet.api<{ error: string }>('POST', '/api/sessions', { nodeId, accountId: acc.id, cwd: fleet.dir });
  expect(outside.status).toBeGreaterThanOrEqual(400);
  expect(outside.data.error).toMatch(/outside the allowed roots/);
  const sup = await fleet.api('POST', '/api/accounts', { nodeId, name: 'sneaky' }, 'supervisor');
  expect(sup.status).toBe(403);
});

test('a Claude Code of an unknown major version: the computer stays online and says why, starts nothing, and its sessions wait until the owner accepts it', async ({ page }) => {
  await fleet.startNode('gamma');
  await fleet.waitFor((s) => s.nodes.some((n) => n.name === 'gamma' && n.online), 20_000, 'gamma online');
  const acc = await fleet.loggedInAccount('gamma', 'drift');
  const worker = await fleet.readyWorker('gamma', 'drift-worker', { accountId: acc.id });

  await fleet.stopNode('gamma');
  await fleet.startNode('gamma', { FAKE_CLAUDE_VERSION: '3.0.0' });
  await fleet.waitFor((s) => s.nodes.some((n) => n.name === 'gamma' && n.online && n.claudeBlocked), 20_000, 'gamma blocked');
  await fleet.waitFor((s) => s.sessions.some((x) => x.id === worker.id && x.state === 'exited'), 10_000, 'the worker waits');
  const spawn = await fleet.api<{ error: string }>('POST', '/api/sessions', { nodeId: await fleet.nodeId('gamma'), accountId: acc.id, cwd: path.join(fleet.root('gamma'), 'proj') });
  expect(spawn.status).toBeGreaterThanOrEqual(400);
  expect(spawn.data.error).toMatch(/Claude Code 3\.0\.0 is blocked/);
  await login(page, fleet);
  await expect(page.getByTestId('need-gamma')).toContainText('FLEET_CLAUDE_MAJORS=3');
  await expect(page.getByTestId('node-card-gamma').getByTestId('node-online')).toHaveText(/online/i);
  await expect(page.getByTestId('node-card-gamma').getByTestId('node-claude-blocked')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('claude-blocked.png'), fullPage: true });
  await page.getByRole('button', { name: 'New session' }).first().click();
  await page.getByTestId('ns-node-gamma').click();
  await expect(page.getByTestId('ns-claude-blocked')).toContainText('is blocked');
  await expect(page.getByTestId('ns-submit')).toBeDisabled();
  await page.keyboard.press('Escape');

  await fleet.stopNode('gamma');
  await fleet.startNode('gamma', { FLEET_CLAUDE_MAJORS: '3' });
  await fleet.waitFor((s) => s.sessions.some((x) => x.id === worker.id && x.state === 'idle'), 20_000, 'the worker is back');
  await expect(page.getByTestId('need-gamma')).toHaveCount(0);
});

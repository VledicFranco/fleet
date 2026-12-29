// Auth (single owner, no password: ADR-013), node enrollment, multi-node fleet view, and the hub's security boundaries.
import { test, expect } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs';
import WebSocket from 'ws';
import { Fleet } from '../src/harness.ts';
import { login, openPanel } from '../src/ui.ts';

let fleet: Fleet;
test.beforeAll(async () => { fleet = await Fleet.start({ nodes: ['alpha', 'beta'] }); });
test.afterAll(async () => { await fleet?.stop(); });

test('the page opens the fleet without a password, with both nodes online, and has no logout', async ({ page }) => {
  await login(page, fleet);
  await expect(page.locator('input[type=password]')).toHaveCount(0);
  await expect(page.getByTestId('logout')).toHaveCount(0);
  for (const n of ['alpha', 'beta']) await expect(page.getByTestId(`map-computer-${n}`)).toBeAttached();
  await openPanel(page, 'computers');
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
  await openPanel(page, 'computers');
  await expect(page.getByTestId('node-card-alpha')).toBeVisible();

  // The installed app opening while the hub is down: the worker serves the cached shell, and the page must say the hub
  // is unreachable, then come back on its own.
  await fleet.stopHub();
  await page.reload();
  await expect(page.getByTestId('hub-unreachable')).toBeVisible();
  await fleet.startHub();
  await expect(page.getByTestId('nav-fleet')).toBeVisible();
  for (const n of ['alpha', 'beta']) await expect(page.getByTestId(`node-card-${n}`).getByTestId('node-online')).toHaveText(/online/i);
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
  const refused = () => fs.readFileSync(fleet.nodes.get('intruder')!.log, 'utf8').match(/hub refused connection: HTTP 401/g)?.length ?? 0;
  // It asks again after 0.5 s and after 1 s more: let in at any of the three it would be on the hub's list, which keeps who joined once.
  await fleet.waitFor((s) => refused() >= 3 || s.nodes.some((n) => n.name === 'intruder'), undefined, 'the third refusal of the intruder');
  expect((await fleet.state()).nodes.map((n) => n.name)).not.toContain('intruder');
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

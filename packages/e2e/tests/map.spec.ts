// The live map with many sessions on it: a made-up fleet sent to the page over its own WebSocket (a hub with no nodes
// serves the page), since real sessions by the dozen would only slow the suite. What a real session does on the map is in
// ux.spec.ts; here: what folds, what never does, a phone, the keyboard and a screen reader.
import { test, expect, type Page } from '@playwright/test';
import type { AccountInfo, FleetState, NodeInfo, SessionInfo, TaskInfo } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';

let fleet: Fleet;
test.beforeAll(async () => { fleet = await Fleet.start({ nodes: [] }); });
test.afterAll(async () => { await fleet?.stop(); });

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 10, minute)).toISOString();
const nodes = ['attic', 'desk', 'laptop', 'server', 'studio'].map((name): NodeInfo => ({ id: name, name, hostname: name, os: 'linux', version: '0', roots: [], online: true, lastSeen: at(0) }));
const account = (name: string, nodeId: string, weekPct: number, status: AccountInfo['status'] = 'ready'): AccountInfo => ({ id: name, name, nodeId, configDir: '', status, usage: { weekPct, sessionPct: 10, observedAt: at(0), source: 'probe' } });
const accounts = [account('home', 'attic', 38), account('work', 'desk', 91), account('spare', 'desk', 100, 'depleted'), account('lab', 'server', 8)];
/** 25 sessions, three of them waiting for the owner, and 10 tasks: five with a worker, one to confirm, four queued. */
const sessions = Array.from({ length: 25 }, (_, i): SessionInfo => {
  const on = accounts[i % 4];
  const state = i === 3 || i === 9 ? 'awaiting-permission' : i === 14 ? 'limited' : i % 3 === 0 ? 'busy' : 'idle';
  return { id: `id-${i}`, name: `s${i}`, nodeId: on.nodeId, accountId: on.id, cwd: `/repos/r${i}`, role: 'worker', state, createdAt: at(i), updatedAt: at(i), cols: 80, rows: 24, autoRotate: false, grant: 'observe' };
});
const task = (id: number, nodeId: string, status: TaskInfo['status'], sessionId: string | null = null): TaskInfo => ({
  id, key: `k${id}`, objective: `objective ${id}`, output: 'a result', done: { kind: 'owner' }, nodeId, cwd: '/w', accountId: null, model: null, sessionId, status, attempts: 1, maxAttempts: 2,
  leaseUntil: null, deadlineAt: at(59), reason: null, verified: false, createdBy: 'human', createdAt: at(0), updatedAt: at(0), startedAt: null, checkedAt: null, suggestionId: null, finishedAt: null,
});
const tasks = [...[0, 1, 2, 4, 5].map((i) => task(i + 1, sessions[i].nodeId, 'working', `id-${i}`)), task(7, 'studio', 'suspended'), ...[8, 9, 10, 11].map((i) => task(i, 'laptop', 'queued'))];

async function openMadeUp(page: Page): Promise<void> {
  const state: FleetState = { nodes, accounts, sessions, events: [], suggestions: [] };
  await page.routeWebSocket(/\/ws$/, (ws) => { ws.send(JSON.stringify({ t: 'fleet', ...state })); });
  await page.route(/\/api\/tasks\?/, (r) => r.fulfill({ json: { tasks } }));
  await page.goto(fleet.url);
  await expect(page.getByTestId('fleet-map').getByTestId('map-computer-studio')).toBeVisible();
}

test('25 sessions: quiet work is counted, what waits for the owner is drawn, and a count opens and closes by keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 }); // a laptop's height: not everything fits
  await openMadeUp(page);
  const map = page.getByTestId('fleet-map');
  for (const id of ['session-card-s3', 'session-card-s9', 'session-card-s14', 'map-task-7']) await expect(map.getByTestId(id)).toBeVisible();
  await expect(map.getByTestId('session-card-s4')).toHaveCount(0);
  const fold = map.getByTestId('map-fold').first();
  await expect(fold).toContainText('quiet');
  await fold.focus();
  await page.keyboard.press('Enter');
  await expect(fold).toHaveAttribute('aria-expanded', 'true');
  await expect(fold).toBeFocused();
  await expect(map.getByTestId('session-card-s4')).toBeVisible();
  await page.keyboard.press('Space');
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(map.getByTestId('session-card-s4')).toHaveCount(0);

  // The rest of the page keeps its keys: React Flow's own shortcuts are off. The tasks' details wait folded.
  const details = page.getByTestId('tasks-panel');
  await details.locator('summary').focus();
  await page.keyboard.press('Space');
  await expect(details.getByTestId('task-row').first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('map-25-sessions.png'), fullPage: true, animations: 'disabled' });
});

test('what the panels leave to the map can be read there: each node is text a screen reader can browse', async ({ page }) => {
  await openMadeUp(page);
  const map = page.getByTestId('fleet-map');
  await expect(map.getByRole('document').filter({ has: page.getByTestId('map-account-work') })).toContainText('week 91% · 5 h 10%');
  await expect(map.getByTestId('map-account-spare')).toContainText('out of usage');
  await expect(map.getByTestId('session-card-s3')).toContainText('on lab, server');
  expect(await map.getByRole('img', { name: /^Edge/ }).count(), 'the lines are not read out').toBe(0);
});

test('a phone: the whole map fits the width, what waits for the owner is on it, and nothing in it moves but the page', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await openMadeUp(page);
  const map = page.getByTestId('fleet-map');
  await expect(map).toHaveAttribute('data-shape', 'stack');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const around = (await map.boundingBox())!;
  expect(around.height, 'about one screen').toBeLessThan(844);
  for (const id of ['session-card-s3', 'session-card-s9', 'session-card-s14', 'map-task-7', 'map-account-spare']) {
    const box = (await map.getByTestId(id).boundingBox())!;
    expect(box.x >= around.x && box.x + box.width <= around.x + around.width, `${id} is inside`).toBe(true);
  }
  expect(await map.locator('.react-flow__pane').evaluate((e) => getComputedStyle(e).touchAction)).toBe('manipulation');
  await page.screenshot({ path: test.info().outputPath('map-phone.png'), fullPage: true, animations: 'disabled' });
  await map.getByTestId('session-card-s3').tap();
  await page.waitForURL(/#\/session\/id-3/);
  await ctx.close();
});

// Durability v1 (RFC §4.1): node restart resumes conversations; hub restart is transparent to nodes.
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { Fleet } from '../src/harness.ts';
import { login, openPanel, openSession, expectScreen } from '../src/ui.ts';

// It routes requests, which a page the service worker has taken can slip past (README, «Boundary»).
test.use({ serviceWorkers: 'block' });

let fleet: Fleet;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha', 'beta'] });
  await fleet.loggedInAccount('beta', 'beta-acct');
});
test.afterAll(async () => { await fleet?.stop(); });
test.describe.configure({ mode: 'serial' });

test('node restart: the session comes back with its conversation (claude --resume)', async ({ page }) => {
  const s = await fleet.readyWorker('beta', 'survivor');
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'remember me' });
  await expect.poll(async () => (await fleet.session('survivor')).lastMessage).toBe('Echo: remember me');
  const pidBefore = (await fleet.session('survivor')).pid;
  await login(page, fleet);
  await openPanel(page, 'computers');
  await expect(page.getByTestId('node-card-beta').getByTestId('node-online')).toHaveText(/online/i);
  await fleet.endNode('beta');
  await expect(page.getByTestId('node-card-beta').getByTestId('node-online')).toHaveText(/offline/i);
  await fleet.startNode('beta');
  await fleet.waitFor((st) => st.nodes.some((n) => n.name === 'beta' && n.online), 20_000, 'beta back');
  await expect.poll(async () => { const x = await fleet.session('survivor'); return x?.state; }, { timeout: 20_000 }).toBe('idle');
  const after = await fleet.session('survivor');
  expect(after.id).toBe(s.id);
  expect(after.pid).not.toBe(pidBefore);
  await openSession(page, fleet, s.id);
  await expectScreen(page, /Echo: remember me/);
  await page.getByTestId('composer').fill('after restart');
  await page.getByTestId('composer-send').click();
  await expect(page.getByTestId('session-last-message')).toContainText('Echo: after restart');
});

test('hub restart: nodes reconnect on their own and the fleet rebuilds from their inventories', async ({ page }) => {
  await fleet.stopHub();
  await fleet.startHub();
  const st = await fleet.waitFor((x) => x.nodes.filter((n) => n.online).length === 2 && x.sessions.some((s) => s.name === 'survivor'), 30_000, 'nodes reconnect to the new hub');
  expect(st.accounts.map((a) => a.name)).toContain('beta-acct');
  await login(page, fleet);
  const s = await fleet.session('survivor');
  await openSession(page, fleet, s.id);
  await expectScreen(page, /Echo: after restart/);
});

test('hub restart while a computer is away: its sessions stay listed, offline, and a prompt being written survives a reload', async ({ page }) => {
  const s = await fleet.session('survivor');
  await fleet.stopNode('beta');
  await fleet.stopHub();
  await fleet.startHub();
  const st = await fleet.waitFor((x) => x.sessions.some((y) => y.id === s.id), 10_000, 'the away computer\'s session, recalled');
  expect(st.nodes.find((n) => n.name === 'beta')?.online).toBe(false);
  expect(st.accounts.map((a) => a.name)).toContain('beta-acct');
  await login(page, fleet);
  await openPanel(page, 'computers');
  await expect(page.getByTestId('node-card-beta').getByTestId('node-online')).toHaveText(/offline/i);
  await fleet.startNode('beta');
  await expect.poll(async () => (await fleet.session('survivor'))?.state, { timeout: 20_000 }).toBe('idle');
  await openSession(page, fleet, s.id);
  await page.getByTestId('composer').fill('half a thought');
  await page.reload();
  await expect(page.getByTestId('composer')).toHaveValue('half a thought');
  // Sent, and the page left before the hub answers: it does not come back as a draft.
  await page.route('**/prompt', async (r) => { const res = await r.fetch(); await new Promise((ok) => setTimeout(ok, 1500)); await r.fulfill({ response: res }).catch(() => undefined); });
  await page.getByTestId('composer-send').click();
  await expect.poll(async () => (await fleet.session('survivor')).lastMessage, { timeout: 15_000 }).toBe('Echo: half a thought');
  await page.reload();
  await expect(page.getByTestId('composer')).toHaveValue('');
});

// The whole path. That an event alone, with no session change, reaches the disk is link.test.ts's.
test('hub down and node killed outright (every Windows stop): a turn that ended meanwhile is on the timeline', async () => {
  const s = await fleet.session('survivor');
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'sleep 3000' });
  await fleet.stopHub();
  const outbox = path.join(fleet.nodes.get('beta')!.dataDir, 'outbox.json');
  await expect.poll(() => fs.existsSync(outbox) && fs.readFileSync(outbox, 'utf8').includes('hook.Stop'), { timeout: 20_000 }).toBe(true);
  await fleet.stopNode('beta', 'SIGKILL');
  await fleet.startHub();
  const stops = async () => (await fleet.ok<{ events: Array<{ kind: string }> }>('GET', `/api/sessions/${s.id}/events?limit=300`)).events.filter((e) => e.kind === 'hook.Stop').length;
  const before = await stops();
  await fleet.startNode('beta');
  await expect.poll(stops, { timeout: 25_000 }).toBe(before + 1);
  await expect.poll(async () => (await fleet.session('survivor')).state, { timeout: 20_000 }).toBe('idle');
  expect(fs.existsSync(outbox)).toBe(false);
});

test('crash: node killed with SIGKILL -> its claude children do not linger; restart resumes', async () => {
  const s = await fleet.session('survivor');
  const pid = s.pid!;
  expect(() => process.kill(pid, 0)).not.toThrow();
  await fleet.endNode('beta', 'SIGKILL');
  await fleet.waitFor((st) => st.nodes.some((n) => n.name === 'beta' && !n.online), 10_000, 'hub notices beta is gone');
  // The PTY master closed with the daemon, so the child gets SIGHUP and exits.
  await expect.poll(() => { try { process.kill(pid, 0); return 'alive'; } catch { return 'gone'; } }, { timeout: 15_000 }).toBe('gone');
  await fleet.startNode('beta');
  await fleet.waitFor((st) => st.nodes.some((n) => n.name === 'beta' && n.online), 20_000, 'beta back');
  await expect.poll(async () => { const x = await fleet.session('survivor'); return x?.state === 'idle' && x.pid !== pid && x.pid != null; }, { timeout: 25_000 }).toBe(true);
  const ev = await fleet.ok<{ events: Array<{ kind: string; data: Record<string, unknown> }> }>('GET', `/api/sessions/${s.id}/events?limit=300`);
  expect(ev.events.filter((e) => e.kind === 'session.resumed').length).toBeGreaterThanOrEqual(2);
});

// What lives through a release (ADR-006): sessions that change account while their node updates or is rolled back, the
// environment a released node gives a session, and a page left open. The canary itself is release.spec.ts's; here one
// release already runs and `main` has moved on since, so every release below is a real one.
import { test, expect } from '@playwright/test';
import type { HubInfo } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { TestRepo } from '../src/repo.ts';
import { login, openPanel } from '../src/ui.ts';

let fleet: Fleet;
let repo: TestRepo;
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  repo = TestRepo.snapshot();
  fleet = await Fleet.start({ nodes: ['alpha'], keeper: { repo: repo.dir, watchMs: 2000, releaseBranch: 'main' } });
  await fleet.loggedInAccount('alpha', 'acct');
  expect((await fleet.api('POST', '/api/release', { ref: 'main' })).status).toBe(202);
  await expect.poll(async () => (await hubInfo()).rollout?.state, { timeout: 90_000 }).toBe('done');
  repo.commit('main', 'README.md', (t) => `${t}\nA newer main.\n`, 'main moves on');
});
test.afterAll(async () => { await fleet?.stop(); repo?.remove(); });
// What fleet-keeper, its hubs and the node said, when a test failed: local CI keeps only what a run printed.
test.afterEach(async ({}, info) => { if (info.status !== info.expectedStatus) console.log(fleet.logTails()); });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hubInfo = () => fleet.ok<HubInfo>('GET', '/api/release');
const event = async (kind: string, release: string) => (await fleet.state()).events.find((e) => e.kind === kind && e.data.release === release);

test('a session that runs out of usage just as its node may update ends on another account and carries on', async () => {
  const dry = await fleet.loggedInAccount('alpha', 'dry');
  await fleet.loggedInAccount('alpha', 'spare');
  const a = await fleet.readyWorker('alpha', 'long-turn', { accountId: (await fleet.account('acct')).id });
  const b = await fleet.readyWorker('alpha', 'rotates', { accountId: dry.id, autoRotate: true });
  fleet.setFakeUsage(dry, { weekPct: 100, sessionPct: 100 });
  const tip = repo.sha('main');
  // a's turn holds the node's update until the test ends it. Seen in review: a 25 s turn timed from the request was
  // over before a 17 s build and the hub's switch let the node drain, so nothing overlapped and the test failed.
  await fleet.ok('POST', `/api/sessions/${a.id}/prompt`, { text: 'sleep 600000' });
  expect((await fleet.api('POST', '/api/release', { ref: 'main' })).status).toBe(202);
  await expect.poll(async () => (await event('node.update.draining', tip)) !== undefined, { timeout: 90_000 }).toBe(true);
  // b runs dry as a's turn ends: its handoff, its new account's trust question and "continue" overlap the moment the
  // node could restart. Restarting in that moment left it stuck at the question, or on the empty account.
  await Promise.all([
    fleet.ok('POST', `/api/sessions/${a.id}/interrupt`),
    fleet.ok('POST', `/api/sessions/${b.id}/prompt`, { text: 'next step' }),
  ]);
  await expect.poll(async () => { const r = (await hubInfo()).rollout; return r?.release === tip ? r.state : 'not yet'; }, { timeout: 120_000 }).toBe('done');
  await expect.poll(async () => { const x = await fleet.session('rotates'); return `${x.accountId === dry.id ? 'dry' : 'another'}|${x.state}|${x.lastMessage}`; }, { timeout: 60_000 })
    .toBe('another|idle|Echo: continue');
  expect((await fleet.state()).nodes.find((n) => n.name === 'alpha')?.release).toBe(tip);
});

test('a session handed back to an account that trusted its folder already holds no node update', async () => {
  const s = await fleet.session('rotates');
  const back = s.accountId;
  const other = [(await fleet.account('acct')).id, (await fleet.account('spare')).id].find((id) => id !== back)!;
  // Out and back: the other account asks to trust the folder (Fleet answers it); this one trusted it on the rotation.
  await fleet.ok('POST', `/api/sessions/${s.id}/handoff`, { accountId: other });
  await expect.poll(async () => { const x = await fleet.session('rotates'); return `${x.accountId === other}|${x.state}`; }, { timeout: 20_000 }).toBe('true|idle');
  await fleet.ok('POST', `/api/sessions/${s.id}/handoff`, { accountId: back });
  await expect.poll(async () => { const x = await fleet.session('rotates'); return `${x.accountId === back}|${x.state}`; }, { timeout: 20_000 }).toBe('true|idle');
  // Before the fix the node waited an hour here for a trust question that never came ("starting on its new account").
  const next = repo.commit('main', 'README.md', (t) => `${t}\nOne more release.\n`, 'one more release');
  expect((await fleet.api('POST', '/api/release', { ref: 'main' })).status).toBe(202);
  await expect.poll(async () => { const r = (await hubInfo()).rollout; return r?.release === next ? r.state : 'not yet'; }, { timeout: 120_000 }).toBe('done');
  await expect.poll(async () => (await fleet.session('rotates')).state, { timeout: 20_000 }).toBe('idle');
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'after the update' });
  await expect.poll(async () => (await fleet.session('rotates')).lastMessage, { timeout: 20_000 }).toBe('Echo: after the update');
});

test('sessions handed to another account while a node release is on trial stay there when it is rolled back', async () => {
  const acct = (await fleet.account('acct')).id;
  const spare = (await fleet.account('spare')).id;
  const ids = { rotates: (await fleet.session('rotates')).id, longTurn: (await fleet.session('long-turn')).id };
  const other = async (name: string) => ((await fleet.session(name)).accountId === acct ? spare : acct);
  const was = repo.sha('main');
  // A node release whose health check never passes: on trial for the watch and 10 s more, then rolled back.
  const sick = repo.commit('sick-node', 'packages/node/src/session/signals.ts',
    (t) => t.replace("  if (!linked) return { ok: false, detail: 'not linked to the hub' };", "  return { ok: false, detail: 'sick on purpose' };\n  if (!linked) return { ok: false, detail: 'not linked to the hub' };"),
    'a node release that never passes its canary');
  const to = { rotates: await other('rotates'), longTurn: await other('long-turn') };
  expect((await fleet.api('POST', '/api/release', { ref: sick })).status).toBe(202);
  await fleet.waitFor((st) => st.nodes.some((n) => n.name === 'alpha' && n.online && n.release === sick), 90_000, 'alpha on trial');
  await expect.poll(async () => `${(await fleet.session('rotates')).state}|${(await fleet.session('long-turn')).state}`, { timeout: 20_000 }).toBe('idle|idle');
  await Promise.all([
    fleet.ok('POST', `/api/sessions/${ids.rotates}/handoff`, { accountId: to.rotates }),
    fleet.ok('POST', `/api/sessions/${ids.longTurn}/handoff`, { accountId: to.longTurn }),
  ]);
  // One dies on its new account before the rollback (the trial keeps what it would resume); the other lives on. It
  // dies once settled there: killed at the new account's trust question (seen), it would come back asking it again.
  await expect.poll(async () => { const l = await fleet.session('long-turn'); return `${l.accountId === to.longTurn}|${l.state}`; }, { timeout: 10_000 }).toBe('true|idle');
  process.kill((await fleet.session('long-turn')).pid!, 'SIGKILL');
  await expect.poll(async () => { const r = (await hubInfo()).rollout; return r?.release === sick ? r.state : 'not yet'; }, { timeout: 90_000 }).toBe('failed');
  expect((await event('node.update.failed', sick))?.data).toMatchObject({ stage: 'canary', rolledBackTo: was });
  await fleet.waitFor((st) => st.nodes.some((n) => n.name === 'alpha' && n.online && n.release === was), 20_000, 'alpha back on its release');
  // Before the fix both came back on the account they left (the record saved when the trial began).
  await expect.poll(async () => { const r = await fleet.session('rotates'); const l = await fleet.session('long-turn'); return `${r.accountId === to.rotates}|${r.state}|${l.accountId === to.longTurn}|${l.state}`; }, { timeout: 30_000 })
    .toBe('true|idle|true|idle');
  await fleet.ok('POST', `/api/sessions/${ids.longTurn}/prompt`, { text: 'back after the rollback' });
  await expect.poll(async () => (await fleet.session('long-turn')).lastMessage, { timeout: 20_000 }).toBe('Echo: back after the rollback');
});

test('a session started by a node release inherits none of the keeper\'s variables (tsx\'s tsconfig included)', async () => {
  const s = await fleet.session('long-turn');
  expect((await fleet.state()).nodes.find((n) => n.name === 'alpha')?.release, 'a node run from a release').toBeTruthy();
  const seen: string[] = [];
  for (const name of ['TSX_TSCONFIG_PATH', 'FLEET_KEEPER', 'FLEET_RELEASE', 'FLEET_KEEPER_CANARY']) {
    await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: `env ${name}` });
    await expect.poll(async () => (await fleet.session('long-turn')).lastMessage, { timeout: 20_000 }).toMatch(new RegExp(`^env ${name}=`));
    seen.push((await fleet.session('long-turn')).lastMessage ?? '');
  }
  expect(seen).toEqual(['TSX_TSCONFIG_PATH', 'FLEET_KEEPER', 'FLEET_RELEASE', 'FLEET_KEEPER_CANARY'].map((n) => `env ${n}=(unset)`));
});

test('a release that leaves the UI as it was asks no page to reload', async ({ page }) => {
  // Red twice on 2026-12-20 with `read ECONNRESET`, on code where the hub that a release replaces still cut its idle
  // connections, and with them a request on its way to it. The hub cuts none since 49e933d1 (ADR-006).
  await login(page, fleet);
  const before = (await hubInfo()).web!;
  await expect(page.locator('html')).toHaveAttribute('data-build', before);
  const next = repo.commit('readme-release', 'README.md', (t) => `${t}\nReleased while a page was open.\n`, 'a release that leaves the UI');
  expect((await fleet.api('POST', '/api/release', { ref: next })).status).toBe(202);
  await expect.poll(async () => (await hubInfo()).release, { timeout: 90_000 }).toBe(next);
  expect((await hubInfo()).web).toBe(before);
  await expect(page.getByTestId('ws-status')).toHaveText(/live/, { timeout: 20_000 });
  await openPanel(page, 'computers');
  await expect(page.getByTestId('hub-release')).toHaveText(next.slice(0, 8));
  await expect(page.getByTestId('new-release')).toHaveCount(0);
  await expect.poll(async () => { const r = (await hubInfo()).rollout; return r?.release === next ? r.state : 'not yet'; }, { timeout: 90_000 }).toBe('done');
});

test('a page left open through a release that changes the UI says Fleet was updated, and Reload loads the new UI', async ({ page }) => {
  await login(page, fleet);
  // The page knows which build it is (its code by content), the same id the hub serves, and names its bundle by content.
  const before = (await hubInfo()).web!;
  expect(before).toMatch(/^[0-9a-f]{12}$/);
  await expect(page.locator('html')).toHaveAttribute('data-build', before);
  await expect(page.locator('script[src^="/app.js?v="]')).toHaveCount(1);
  await expect(page.getByTestId('new-release')).toHaveCount(0);
  const next = repo.commit('ui-release', 'packages/web/src/app.css', (t) => `${t}\n.e2e-release-marker { color: #123456; }\n`, 'a release that changes the UI');
  expect((await fleet.api('POST', '/api/release', { ref: next })).status).toBe(202);
  await expect.poll(async () => (await hubInfo()).release, { timeout: 90_000 }).toBe(next);
  const after = (await hubInfo()).web!;
  expect(after).not.toBe(before);
  // The page redialled the new hub, which serves another UI: it says so, and reloads only when asked.
  await expect(page.getByTestId('new-release')).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: test.info().outputPath('new-release.png') });
  // Leaving it (another tab, another app) reloads nothing: a half-typed prompt would be lost.
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await sleep(500);
  await expect(page.locator('html')).toHaveAttribute('data-build', before);
  await page.getByTestId('new-release-reload').click();
  await expect(page.locator('html')).toHaveAttribute('data-build', after, { timeout: 20_000 });
  await expect(page.getByTestId('new-release')).toHaveCount(0);
  await expect(page.getByTestId('ws-status')).toHaveText(/live/);
  await expect.poll(async () => { const r = (await hubInfo()).rollout; return r?.release === next ? r.state : 'not yet'; }, { timeout: 90_000 }).toBe('done');
});

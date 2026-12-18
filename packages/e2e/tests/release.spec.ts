// Canary releases (ADR-006). The hub and a node run under fleet-keeper and release commits of a throwaway copy of this
// checkout. A good release reaches the hub and the node with no request dropped, the page still connected and no
// session lost. A hub that will not start, a hub that dies after the switch and a node that fails its canary are each
// rolled back. The supervisor may release only once the owner allows it, and only what is on the release branch.
// Seen under WSL (ext4, no copy-on-write): each release copied all of node_modules (~1 GB), and the disk's flush then
// held the running hub's SQLite writes and the node's file writes for seconds (a hub blocked 32 s on one event insert).
// A new hub missed its 5 s health check, a hub waiting 5 s on the other's lock died of SQLITE_BUSY, a node answered no
// ping within 2 s, and the lost-resume and canary tests timed out waiting for their rollout. A release now shares its
// dependencies with the release it comes from (keeper releases.ts, shareTree).
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { HubInfo, SessionInfo } from '@fleet/protocol';
import { Fleet, humanWindowPassed } from '../src/harness.ts';
import { TestRepo } from '../src/repo.ts';
import { login } from '../src/ui.ts';

let fleet: Fleet;
let repo: TestRepo;
let main = '';
/** Lysica, the fleet's one supervisor (ADR-008): the hub keeps her awake; the release must carry her MCP server along. */
let lysica: SessionInfo;
test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  repo = TestRepo.snapshot();
  main = repo.sha('main');
  fleet = await Fleet.start({ nodes: ['alpha'], keeper: { repo: repo.dir, watchMs: 2000, releaseBranch: 'main' }, hubEnv: { FLEET_LYSICA_KEEP: 'on' } });
  await fleet.loggedInAccount('alpha', 'acct');
  // The keeper starts her by itself; the owner lets her into her base camp once (Claude Code's folder question).
  const her = async () => (await fleet.ok<{ session: SessionInfo | null }>('GET', '/api/lysica')).session;
  await expect.poll(async () => (await her())?.state, { timeout: 30_000 }).toBe('gate');
  await fleet.ok('POST', `/api/sessions/${(await her())!.id}/trust`);
  await expect.poll(async () => (await her())?.state, { timeout: 30_000 }).toBe('idle');
  lysica = (await her())!;
});
test.afterAll(async () => { await fleet?.stop(); repo?.remove(); });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hubInfo = () => fleet.ok<HubInfo>('GET', '/api/release');
const event = async (kind: string, release: string) => (await fleet.state()).events.find((e) => e.kind === kind && e.data.release === release);

/** Asks the public port every 100 ms, each time on a new connection, and counts what no hub answered. */
function watchPort(port: number) {
  let stop = false;
  const seen = { answered: 0, failed: [] as string[] };
  const loop = (async () => {
    while (!stop) {
      await new Promise<void>((resolve) => {
        const req = http.get({ host: '127.0.0.1', port, path: '/api/me', agent: false, timeout: 5000 }, (res) => {
          if (res.statusCode === 401) seen.answered++; else seen.failed.push(`HTTP ${res.statusCode}`);
          res.resume();
          res.on('end', resolve);
        });
        req.on('timeout', () => req.destroy(new Error('no answer within 5s')));
        req.on('error', (e) => { seen.failed.push(e.message); resolve(); });
      });
      await sleep(100);
    }
  })();
  return async () => { stop = true; await loop; return seen; };
}

test('a release reaches the hub and the node with no request dropped and no session lost', async ({ page }) => {
  const s = await fleet.readyWorker('alpha', 'steady');
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'before the release' });
  await expect.poll(async () => (await fleet.session('steady')).lastMessage).toBe('Echo: before the release');
  await login(page, fleet);
  await expect(page.getByTestId('hub-release')).toHaveText('source');
  await expect(page.getByTestId('ws-status')).toHaveText(/live/);

  const since = Math.max(0, ...(await fleet.state()).events.map((e) => e.id));
  const watched = watchPort(fleet.port);
  // The owner's way: the dashboard's button, then the confirmation.
  await page.getByTestId('release-go').click();
  await page.getByTestId('confirm-yes').click();
  await expect(page.getByTestId('toast').filter({ hasText: `Releasing ${main.slice(0, 8)}` })).toBeVisible();
  await expect.poll(async () => (await hubInfo()).rollout?.state, { timeout: 90_000 }).toBe('done');
  const seen = await watched();
  expect(seen.failed, 'every request to the public port was answered by a hub').toEqual([]);
  expect(seen.answered).toBeGreaterThan(10);

  const info = await hubInfo();
  expect(info).toMatchObject({ release: main, keeper: true, releasing: false, branch: 'main' });
  expect(info.rollout?.nodes.map((n) => [n.name, n.state])).toEqual([['alpha', 'done']]);
  const st = await fleet.state();
  expect(st.nodes.find((n) => n.name === 'alpha')).toMatchObject({ online: true, release: main, keeper: true });
  // The hub handing alpha over is not alpha going offline; alpha restarting into the release is, and says why.
  const offline = st.events.filter((e) => e.id > since && e.kind === 'node.disconnected');
  expect(offline.map((e) => e.data)).toEqual([{ name: 'alpha', update: true, reason: `restarting into release ${main.slice(0, 12)}` }]);
  expect(st.nodes.find((n) => n.name === 'alpha')?.online).toBe(true);
  expect(st.events.map((e) => e.kind)).toEqual(expect.arrayContaining(['release.preparing', 'release.starting', 'release.switched', 'release.committed', 'release.rollout.started', 'node.update.restarting', 'node.update.done', 'release.rollout.done']));

  // The worker came back with its conversation, on the same session id, and takes prompts.
  await expect.poll(async () => (await fleet.session('steady')).state, { timeout: 20_000 }).toBe('idle');
  expect((await fleet.session('steady')).id).toBe(s.id);
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'after the release' });
  await expect.poll(async () => (await fleet.session('steady')).lastMessage).toBe('Echo: after the release');
  // Lysica's fleet MCP server runs from the release now, not from the code she was started with, and she is still the
  // same conversation.
  await expect.poll(async () => (await fleet.ok<{ session: SessionInfo | null }>('GET', '/api/lysica')).session?.state, { timeout: 20_000 }).toBe('idle');
  expect((await fleet.ok<{ session: SessionInfo | null }>('GET', '/api/lysica')).session?.id).toBe(lysica.id);
  // The release changed no charter: the node resumed her as she was, and the hub has no reason to restart her. A
  // refresh would come only after the typing window that follows a hub taking the port, then her quiet time (the
  // same window) and a keeper step: wait those out before saying none came.
  await humanWindowPassed();
  await humanWindowPassed();
  await sleep(6000);
  expect((await fleet.state()).events.filter((e) => e.kind === 'audit.lysica.refresh')).toEqual([]);
  const mcp = fs.readFileSync(path.join(fleet.nodes.get('alpha')!.dataDir, 'sessions', lysica.id, 'mcp.json'), 'utf8');
  expect(mcp).toContain(path.join(fleet.dir, 'keeper', 'releases', main));

  // The page reconnected by itself (no second login) and shows what runs.
  await expect(page.getByTestId('ws-status')).toHaveText(/live/);
  await expect(page.getByTestId('hub-release')).toHaveText(main.slice(0, 8));
  await expect(page.getByTestId('node-card-alpha').getByTestId('node-release')).toContainText(main.slice(0, 8));
  await expect(page.getByTestId('node-card-alpha')).not.toContainText('behind');
  await expect(page.getByTestId('toast').filter({ hasText: 'went offline' }), 'an update is not an alarm').toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('released.png') });
});

test('a hub release that will not start changes nothing, and the running hub never stops answering', async () => {
  const broken = repo.commit('broken-hub', 'packages/hub/src/main.ts', (t) => `throw new Error('this hub is broken on purpose');\n${t}`, 'a hub that cannot start');
  const watched = watchPort(fleet.port);
  const r = await fleet.api<{ release: string }>('POST', '/api/release', { ref: 'broken-hub' });
  expect(r.status).toBe(202);
  expect(r.data.release).toBe(broken);
  await expect.poll(async () => (await event('release.failed', broken))?.data.stage, { timeout: 60_000 }).toBe('start');
  expect((await watched()).failed).toEqual([]);
  expect(await hubInfo()).toMatchObject({ release: main, releasing: false });
  expect(await event('release.switched', broken)).toBeUndefined();
  expect((await fleet.state()).nodes.find((n) => n.name === 'alpha')).toMatchObject({ online: true, release: main });
});

test('a hub release that dies after the switch is rolled back to the hub it replaced', async () => {
  const flaky = repo.commit('flaky-hub', 'packages/hub/src/main.ts',
    (t) => `${t}\nprocess.on('message', (m: unknown) => { if ((m as { t?: string } | null)?.t === 'active') setTimeout(() => process.exit(3), 300); });\n`,
    'a hub that dies once it has the port');
  expect((await fleet.api('POST', '/api/release', { ref: flaky })).status).toBe(202);
  await expect.poll(async () => (await event('release.rolled-back', flaky))?.data.reason, { timeout: 60_000 }).toMatch(/the new hub exited/);
  await expect.poll(async () => (await hubInfo()).release, { timeout: 20_000 }).toBe(main);
  await fleet.waitFor((st) => st.nodes.some((n) => n.name === 'alpha' && n.online && n.release === main), 20_000, 'alpha back on the old hub');
  expect(await event('release.committed', flaky)).toBeUndefined();
  const s = await fleet.session('steady');
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'after the rollback' });
  await expect.poll(async () => (await fleet.session('steady')).lastMessage).toBe('Echo: after the rollback');
});

test('a node release that fails its canary is rolled back, and its sessions resume on the release before', async () => {
  const s = await fleet.session('steady');
  const broken = repo.commit('broken-node', 'packages/node/src/main.ts', (t) => `throw new Error('this node is broken on purpose');\n${t}`, 'a node that cannot start');
  expect((await fleet.api('POST', '/api/release', { ref: broken })).status).toBe(202);
  // The hub part of this commit is fine: it is committed, then the node's canary fails.
  await expect.poll(async () => (await hubInfo()).rollout?.state, { timeout: 90_000 }).toBe('failed');
  const info = await hubInfo();
  expect(info.release).toBe(broken);
  expect(info.rollout?.nodes[0]).toMatchObject({ name: 'alpha', state: 'failed' });
  expect(info.rollout?.nodes[0].detail).toMatch(/exited .* before it said 'up'/);
  const failed = await event('node.update.failed', broken);
  expect(failed?.data).toMatchObject({ stage: 'canary', rolledBackTo: main });
  await fleet.waitFor((st) => st.nodes.some((n) => n.name === 'alpha' && n.online && n.release === main), 20_000, 'alpha back on its release');
  await expect.poll(async () => (await fleet.session('steady')).state, { timeout: 20_000 }).toBe('idle');
  expect((await fleet.session('steady')).id).toBe(s.id);
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'after the node rollback' });
  await expect.poll(async () => (await fleet.session('steady')).lastMessage).toBe('Echo: after the node rollback');
});

test('a node release whose resumed session dies is rolled back, and the release before resumes that session', async () => {
  const s = await fleet.session('steady');
  // This release's node resumes every session under an id no transcript has: claude says "No conversation found".
  const lost = repo.commit('lost-resume', 'packages/claude/src/launch.ts',
    (t) => t.replace("a.push(i.resume ? '--resume' : '--session-id', i.sessionId);", "a.push(i.resume ? '--resume' : '--session-id', i.resume ? '00000000-0000-4000-8000-000000000000' : i.sessionId);"),
    'a node that loses the sessions it resumes');
  expect((await fleet.api('POST', '/api/release', { ref: lost })).status).toBe(202);
  await expect.poll(async () => { const r = (await hubInfo()).rollout; return r?.release === lost ? r.state : 'not yet'; }, { timeout: 90_000 }).toBe('failed');
  expect((await hubInfo()).rollout?.nodes[0].detail).toMatch(/resumed session\(s\) not running: .*steady/);
  expect((await event('node.update.failed', lost))?.data).toMatchObject({ stage: 'canary', rolledBackTo: main });
  await fleet.waitFor((st) => st.nodes.some((n) => n.name === 'alpha' && n.online && n.release === main), 20_000, 'alpha back on its release');
  await expect.poll(async () => (await fleet.session('steady')).state, { timeout: 20_000 }).toBe('idle');
  expect((await fleet.session('steady')).id).toBe(s.id);
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'after the lost resume' });
  await expect.poll(async () => (await fleet.session('steady')).lastMessage).toBe('Echo: after the lost resume');
});

test('the supervisor releases only once the owner allows it, and only the tip of the release branch', async ({ page }) => {
  repo.commit('side', 'README.md', (t) => `${t}\nNot on main.\n`, 'a commit only on a side branch');
  const off = await fleet.api<{ error: string }>('POST', '/api/release', { ref: 'main' }, 'supervisor');
  expect(off.status).toBe(403);
  expect(off.data.error).toMatch(/owner has not let the supervisor release/);
  expect((await fleet.api('POST', '/api/release/supervisor', { allow: true }, 'supervisor')).status, 'the switch is the owner\'s').toBe(403);
  await login(page, fleet);
  await expect(page.getByTestId('release-supervisor')).not.toBeChecked();
  await page.getByTestId('release-supervisor').check();
  await expect.poll(async () => (await hubInfo()).supervisor).toBe(true);
  const refused = await fleet.api<{ error: string }>('POST', '/api/release', { ref: 'side' }, 'supervisor');
  expect(refused.status).toBe(403);
  expect(refused.data.error).toMatch(/only the tip of main/);
  const ok = await fleet.api<{ release: string }>('POST', '/api/release', { ref: 'main' }, 'supervisor');
  expect(ok.status).toBe(202);
  expect(ok.data.release).toBe(main);
  await expect.poll(async () => (await hubInfo()).release, { timeout: 60_000 }).toBe(main);
  await expect.poll(async () => (await hubInfo()).rollout?.state, { timeout: 60_000 }).toBe('done');
  const audit = (await fleet.ok<{ events: Array<{ kind: string; actor: string; data: Record<string, unknown> }> }>('GET', '/api/audit')).events.filter((e) => e.kind === 'audit.release' && e.actor === 'supervisor');
  expect(audit.map((e) => e.data.status ?? 202)).toEqual(expect.arrayContaining([403, 202]));
  expect((await fleet.ok<{ events: Array<{ kind: string; actor: string; data: Record<string, unknown> }> }>('GET', '/api/audit')).events.find((e) => e.kind === 'audit.release.supervisor')).toMatchObject({ actor: 'human', data: { allow: true } });
  // Once main moves on, the commit it was is an older one: never the supervisor's to release (it could undo a fix).
  repo.commit('main', 'README.md', (t) => `${t}\nA newer main.\n`, 'main moves on');
  const older = await fleet.api<{ error: string }>('POST', '/api/release', { ref: main }, 'supervisor');
  expect(older.status).toBe(403);
  expect(older.data.error).toMatch(/only the tip of main/);
  expect((await fleet.api('POST', '/api/release', { ref: '--upload-pack=x' }, 'supervisor')).status, 'not a ref: refused by the hub').toBe(400);
});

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
  await login(page, fleet);
  const before = (await hubInfo()).web!;
  await expect(page.locator('html')).toHaveAttribute('data-build', before);
  const next = repo.commit('readme-release', 'README.md', (t) => `${t}\nReleased while a page was open.\n`, 'a release that leaves the UI');
  expect((await fleet.api('POST', '/api/release', { ref: next })).status).toBe(202);
  await expect.poll(async () => (await hubInfo()).release, { timeout: 90_000 }).toBe(next);
  expect((await hubInfo()).web).toBe(before);
  await expect(page.getByTestId('ws-status')).toHaveText(/live/, { timeout: 20_000 });
  await expect(page.getByTestId('hub-release')).toHaveText(next.slice(0, 8));
  await expect(page.getByTestId('new-release')).toHaveCount(0);
  await expect.poll(async () => (await hubInfo()).rollout?.state, { timeout: 90_000 }).toBe('done');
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
  await expect.poll(async () => (await hubInfo()).rollout?.state, { timeout: 90_000 }).toBe('done');
});

// Canary releases (ADR-006). The hub and a node run under fleet-keeper and release commits of a throwaway copy of this
// checkout. A good release reaches the hub and the node with no request dropped, the page still connected and no
// session lost. A hub that will not start, a hub that dies after the switch and a node that fails its canary are each
// rolled back. Lysica hears once of each that went live or was taken back, with what it changed or why. The supervisor may release
// only once the owner allows it, and only what is on the release branch.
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
import { login, openPanel } from '../src/ui.ts';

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
// What fleet-keeper, its hubs and the node said, when a test failed: local CI keeps only what a run printed.
test.afterEach(async ({}, info) => { if (info.status !== info.expectedStatus) console.log(fleet.logTails()); });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hubInfo = () => fleet.ok<HubInfo>('GET', '/api/release');
/** The prompts Fleet itself typed to Lysica that say `what`. */
const toldLysica = async (what: RegExp) => (await fleet.ok<{ events: Array<{ kind: string; actor: string; data: Record<string, unknown> }> }>('GET', '/api/audit')).events
  .filter((e) => e.kind === 'audit.prompt' && e.actor === 'system' && e.data.reason === 'release news').map((e) => String(e.data.text)).filter((t) => what.test(t));
const event = async (kind: string, release: string) => (await fleet.state()).events.find((e) => e.kind === kind && e.data.release === release);
/** How the keeper's release of `release` ended (taken back, failed or committed), with its reason: undefined while it is under way. */
const ended = async (release: string) => {
  const e = (await fleet.state()).events.find((x) => ['release.rolled-back', 'release.failed', 'release.committed'].includes(x.kind) && x.data.release === release);
  return e && { kind: e.kind, why: String(e.data.reason ?? e.data.error ?? '') };
};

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

/**
 * Asks every 100 ms what the hub runs, on a new connection and then on one kept open, which the old hub still holds at
 * the switch (as fetch asks for the page and the MCP tools: sent on with a 307, it asks again). It counts what no hub
 * answered, and what the hub that was replaced answered once `release` had the port.
 */
function watchKept(port: number, release: string) {
  const kept = new http.Agent({ keepAlive: true });
  const ask = (agent: http.Agent | false, again = true) => new Promise<string | null>((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: '/api/release', headers: { authorization: `Bearer ${fleet.ownerToken}` }, agent, timeout: 5000 }, (res) => {
      let got = '';
      res.on('data', (d) => { got += d; });
      res.on('error', reject);
      res.on('end', () => {
        if (res.statusCode === 307 && again) resolve(ask(agent, false));
        else if (res.statusCode === 200) resolve((JSON.parse(got) as HubInfo).release);
        else reject(new Error(`HTTP ${res.statusCode}`));
      });
    });
    req.on('timeout', () => req.destroy(new Error('no answer within 5s')));
    req.on('error', reject);
  });
  let stop = false;
  const seen = { answered: 0, failed: [] as string[] };
  const loop = (async () => {
    for (; !stop; await sleep(100)) {
      try {
        const now = await ask(false);
        const then = await ask(kept);
        if (now === release && then !== release) seen.failed.push(`answered by the hub replaced (${then})`); else seen.answered++;
      } catch (e) { seen.failed.push((e as Error).message); }
    }
  })();
  return async () => { stop = true; await loop; kept.destroy(); return seen; };
}

test('a release reaches the hub and the node with no request dropped and no session lost', async ({ page }) => {
  const s = await fleet.readyWorker('alpha', 'steady');
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'before the release' });
  await expect.poll(async () => (await fleet.session('steady')).lastMessage).toBe('Echo: before the release');
  await login(page, fleet);
  await openPanel(page, 'computers');
  await expect(page.getByTestId('hub-release')).toHaveText('source');
  await expect(page.getByTestId('ws-status')).toHaveText(/live/);

  const since = Math.max(0, ...(await fleet.state()).events.map((e) => e.id));
  const watched = watchPort(fleet.port);
  const watchedKept = watchKept(fleet.port, main);
  // The owner's way: the button beside the computers, then the confirmation.
  await page.getByTestId('release-go').click();
  await page.getByTestId('confirm-yes').click();
  await expect(page.getByTestId('toast').filter({ hasText: `Releasing ${main.slice(0, 8)}` })).toBeVisible();
  await expect.poll(async () => (await hubInfo()).rollout?.state, { timeout: 90_000 }).toBe('done');
  const seen = await watched();
  expect(seen.failed, 'every request to the public port was answered by a hub').toEqual([]);
  expect(seen.answered).toBeGreaterThan(10);
  const seenKept = await watchedKept();
  expect(seenKept.failed, 'nor was one on a kept connection dropped, or answered by the hub that was replaced').toEqual([]);
  expect(seenKept.answered).toBeGreaterThan(10);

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

test('O-10 AC-3: a hub release that dies after the switch is rolled back to the hub it replaced', async () => {
  // Red twice under a full local CI run's load, with no end seen within 60 s. The second time (2026-12-23) the logs were
  // kept: the keeper had rolled back, and the poll below had no answer. A connection the keeper gave the new hub after it
  // had died, and before the keeper heard so, stayed open for good, and this test's request on it waited with it: it fits
  // all that log says, and widening that moment makes this test fail just so. The keeper now closes such a connection
  // (child.ts), so the request fails and is asked again. The first time the logs were lost: it may have been this, or the
  // hub's death, then on a timer 300 ms after it had the port, coming after the canary's watch (2 s here) had committed it.
  // So it dies as it reads 'active', before it can read the canary's first health question, which comes after that on the
  // same channel. The keeper tells every end, also when no hub has the port (O-18); the test names the end it got, and a
  // failure prints the logs.
  const flaky = repo.commit('flaky-hub', 'packages/hub/src/main.ts',
    (t) => `${t}\nprocess.on('message', (m: unknown) => { if ((m as { t?: string } | null)?.t === 'active') process.exit(3); });\n`,
    'a hub that dies once it has the port');
  expect((await fleet.api('POST', '/api/release', { ref: flaky })).status).toBe(202);
  let end: Awaited<ReturnType<typeof ended>>;
  // A request that fails while the port changes hands is asked again, as fleet.waitFor does: it would end the poll.
  await expect.poll(async () => (end = await ended(flaky).catch(() => undefined)), { timeout: 60_000 }).toBeDefined();
  expect(end).toEqual({ kind: 'release.rolled-back', why: expect.stringMatching(/the new hub exited/) });
  await expect.poll(async () => (await hubInfo()).release, { timeout: 20_000 }).toBe(main);
  await fleet.waitFor((st) => st.nodes.some((n) => n.name === 'alpha' && n.online && n.release === main), 20_000, 'alpha back on the old hub');
  expect(await event('release.committed', flaky)).toBeUndefined();
  const s = await fleet.session('steady');
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'after the rollback' });
  await expect.poll(async () => (await fleet.session('steady')).lastMessage).toBe('Echo: after the rollback');
  const back = new RegExp(`Release ${flaky.slice(0, 12)} of Fleet was taken back, and ${main.slice(0, 12)} runs instead\\. Why: the new hub exited`);
  await expect.poll(async () => (await toldLysica(back)).length, { timeout: 30_000 }).toBe(1);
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
  await openPanel(page, 'computers');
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

test('O-10 AC-1, AC-2: Lysica hears once what a release that went live changed, as a note on her page, and can look it up', async ({ page }) => {
  // It runs the older main still; the branch is cut from the newer one: what counts is what ran, not where it was cut.
  const before = (await hubInfo()).release!;
  expect(before).toBe(main);
  repo.commit('two-changes', 'README.md', (t) => `${t}\nOne.\n`, 'The first change the owner shipped');
  repo.git('checkout', '-q', 'two-changes');
  repo.git('commit', '-q', '--allow-empty', '-m', 'The second change the owner shipped', '-m', 'A body nobody is told.');
  const two = repo.sha();
  repo.git('checkout', '-q', 'main');
  expect((await fleet.api('POST', '/api/release', { ref: two })).status).toBe(202);
  await expect.poll(async () => { const r = (await hubInfo()).rollout; return r?.release === two ? r.state : 'not yet'; }, { timeout: 90_000 }).toBe('done');
  const live = new RegExp(`Release ${two.slice(0, 12)} of Fleet is live; before it ran ${before.slice(0, 12)}`);
  await expect.poll(async () => (await toldLysica(live)).length, { timeout: 30_000 }).toBe(1);
  const [text] = await toldLysica(live);
  expect(text).toContain('- The second change the owner shipped\n- The first change the owner shipped\n- main moves on\n');
  expect(text).not.toContain('A body nobody is told');
  expect((await hubInfo()).changes).toEqual({ subjects: ['The second change the owner shipped', 'The first change the owner shipped', 'main moves on'], total: 3, dropped: 0 });
  // Her page shows Fleet's words as a note, never in the owner's bubble.
  await login(page, fleet);
  await page.getByTestId('nav-lysica').click();
  await expect(page.getByTestId('lys-note').last()).toContainText('A note from Fleet');
  await expect(page.getByTestId('lys-you').filter({ hasText: 'is live' })).toHaveCount(0);
  await humanWindowPassed();
  await sleep(6000); // a keeper step and more
  expect(await toldLysica(live), 'once').toHaveLength(1);
});

// Process hygiene and failure handling (RFC O-7): stopping a session, a node or the hub leaves no process
// behind; a claude that outlives a crashed node is ended before its session resumes; one daemon per data dir;
// silent links are noticed; failures are reported instead of crashing anything or leaving phantom sessions.
// fake-claude runs with FAKE_CLAUDE_LINGER=1: every claude starts two helpers that do not exit with it (one in
// its process group that ignores SIGHUP and SIGTERM, one detached in its own session).
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { Fleet, alive } from '../src/harness.ts';
import { login, openPanel, openSession } from '../src/ui.ts';

let fleet: Fleet;
const HEARTBEAT = '1000';
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'], nodeEnv: { FAKE_CLAUDE_LINGER: '1', FLEET_HEARTBEAT_MS: HEARTBEAT }, hubEnv: { FLEET_HEARTBEAT_MS: HEARTBEAT } });
  await fleet.loggedInAccount('alpha', 'acct');
  await fleet.loggedInAccount('alpha', 'acct2');
});
test.afterAll(async () => { await fleet?.stop(); });
test.describe.configure({ mode: 'serial' });

interface Procs { claude: number; sessionId: string; helpers: number[] }
const seen: number[] = [];
/** The pids a fake-claude recorded in its working directory: itself and its two lingering helpers. */
function procs(cwd: string): Procs {
  const p = JSON.parse(fs.readFileSync(path.join(cwd, '.fake-claude-procs.json'), 'utf8')) as Procs;
  seen.push(p.claude, ...p.helpers);
  return p;
}
const all = (p: Procs) => [p.claude, ...p.helpers];
const living = (pids: number[]) => pids.filter(alive);
const cwdOf = (name: string) => path.join(fleet.root('alpha'), name);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Once the node's process scan has seen the helpers of `p` and written them down (procs.json, daemon/reaper.ts): what it ends them by. */
const scanned = (p: Procs) => expect.poll(() => { try { return fs.readFileSync(path.join(fleet.nodes.get('alpha')!.dataDir, 'procs.json'), 'utf8'); } catch { return ''; } }, { message: 'the scan' })
  .toMatch(new RegExp(p.helpers.map((pid) => `(?=[\\s\\S]*"pid":\\s*${pid}\\b)`).join('')));
const online = (want: boolean) => (want ? fleet.waitFor((st) => st.nodes.some((n) => n.name === 'alpha' && n.online), 60_000, 'alpha online') : fleet.gone('alpha'));
const events = async (sessionId: string) => (await fleet.ok<{ events: Array<{ kind: string; data: Record<string, unknown> }> }>('GET', `/api/sessions/${sessionId}/events?limit=300`)).events;
async function restartNode(env: Record<string, string> = {}): Promise<void> {
  await fleet.stopNode('alpha');
  await fleet.startNode('alpha', env);
  await online(true);
}
async function nodeBadge(page: Page) { return page.getByTestId('node-card-alpha').getByTestId('node-online'); }

test('stopping a session from the browser ends claude and everything it started', async ({ page }) => {
  const s = await fleet.readyWorker('alpha', 'w-kill');
  const p = procs(cwdOf('w-kill'));
  expect(p.claude).toBe(s.pid);
  expect(living(all(p))).toEqual(all(p));
  await login(page, fleet);
  await openSession(page, fleet, s.id);
  await page.getByTestId('kill-session').click();
  await expect.poll(async () => (await fleet.session('w-kill')).state).toBe('exited');
  // The helper in claude's process group ignores SIGTERM (SIGKILL follows); the detached one left the group.
  await expect.poll(() => living(all(p))).toEqual([]);
  await expect(page.getByTestId('kill-session')).toHaveCount(0);
});

test('a finished login session leaves nothing behind either', async () => {
  const acct = await fleet.account('acct');
  const p = procs(path.join(fleet.nodes.get('alpha')!.dataDir, 'scratch', acct.id, 'login'));
  await expect.poll(() => living(all(p))).toEqual([]);
});

test('a claude that exits by itself (/exit) takes what it started with it', async () => {
  const s = await fleet.readyWorker('alpha', 'w-exit');
  const p = procs(cwdOf('w-exit'));
  await scanned(p);
  await fleet.typeLine(s.id, '/exit');
  await expect.poll(async () => (await fleet.session('w-exit')).state).toBe('exited');
  await expect.poll(() => living(all(p))).toEqual([]);
  expect((await events(s.id)).find((e) => e.kind === 'session.exited')?.data.requested).toBe(false);
});

test('a claude that ignores the hangup is killed after the grace period, and the kill call returns', async () => {
  await restartNode({ FAKE_CLAUDE_STUCK: '1' });
  const s = await fleet.readyWorker('alpha', 'w-stuck');
  const p = procs(cwdOf('w-stuck'));
  const t0 = Date.now();
  const r = await fleet.api('DELETE', `/api/sessions/${s.id}`);
  expect(r.status).toBe(200);
  expect(Date.now() - t0, 'the grace period and what ending it takes, not once somebody gives up on it').toBeLessThan(25_000);
  expect(living(all(p))).toEqual([]);
  await expect.poll(async () => (await fleet.session('w-stuck')).state).toBe('exited');
  const ex = (await events(s.id)).find((e) => e.kind === 'session.exited');
  expect(ex?.data.requested).toBe(true);
});

test('a session stopped in the middle of a handoff stays stopped (the handoff gives up)', async () => {
  // Still FAKE_CLAUDE_STUCK=1: the handoff waits >4s for the old process, which leaves room to stop the session.
  const s = await fleet.readyWorker('alpha', 'w-race');
  const target = (await fleet.state()).accounts.find((a) => a.id !== s.accountId && a.status === 'ready')!;
  const handoff = fleet.api<{ error?: string }>('POST', `/api/sessions/${s.id}/handoff`, { accountId: target.id });
  await sleep(700);
  const kill = await fleet.api('DELETE', `/api/sessions/${s.id}`);
  expect(kill.status).toBe(200);
  const h = await handoff;
  expect(h.status).toBe(409);
  expect(h.data.error).toMatch(/stopped during the handoff/);
  await sleep(1500);
  const after = await fleet.session('w-race');
  expect(after.state).toBe('exited');
  expect(after.accountId).toBe(s.accountId);
  expect(after.pid).toBeNull();
});

test('node SIGKILL: a claude that outlived the daemon is ended before its session resumes', async () => {
  const s = await fleet.readyWorker('alpha', 'w-orphan');
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'before the crash' });
  await expect.poll(async () => (await fleet.session('w-orphan')).lastMessage).toBe('Echo: before the crash');
  const p = procs(cwdOf('w-orphan'));
  await fleet.endNode('alpha', 'SIGKILL');
  await online(false);
  await sleep(1000);
  // It ignored the PTY hangup. Without the reaper it would keep running next to the resumed process.
  expect(alive(p.claude)).toBe(true);
  await fleet.startNode('alpha', { FAKE_CLAUDE_STUCK: '0' });
  await online(true);
  await expect.poll(async () => { const x = await fleet.session('w-orphan'); return x.state === 'idle' && x.pid != null && x.pid !== p.claude; }).toBe(true);
  expect(living(all(p))).toEqual([]);
  const ev = await events(s.id);
  expect(ev.find((e) => e.kind === 'session.orphan.reaped')?.data.pids).toEqual(expect.arrayContaining([p.claude]));
  // One claude has the session. A hook of it that runs just now names the session too, and ends (seen as «2» on a busy computer).
  await expect.poll(() => fleet.leftovers().filter((l) => l.includes(s.id)).length).toBe(1);
});

test('node SIGKILL: what a claude started that outlives it is ended when the node comes back', async () => {
  const s = await fleet.readyWorker('alpha', 'w-strand');
  const p = procs(cwdOf('w-strand'));
  await scanned(p);
  await fleet.endNode('alpha', 'SIGKILL');
  await online(false);
  // claude exits on the PTY hangup; its helpers (one ignores SIGHUP in its group, one left the group) do not.
  await expect.poll(() => alive(p.claude)).toBe(false);
  expect(living(p.helpers)).toEqual(p.helpers);
  await fleet.startNode('alpha');
  await online(true);
  await expect.poll(() => living(p.helpers)).toEqual([]);
  const reaped = (await events(s.id)).find((e) => e.kind === 'session.orphan.reaped');
  expect(reaped?.data.pids).toEqual(expect.arrayContaining(p.helpers));
  await expect.poll(async () => { const x = await fleet.session('w-strand'); return x.state === 'idle' && x.pid !== p.claude; }).toBe(true);
});

test('graceful node stop ends every session tree; the sessions come back on restart', async () => {
  await fleet.readyWorker('alpha', 'w-two');
  const before = [procs(cwdOf('w-orphan')), procs(cwdOf('w-two'))];
  expect(before.flatMap(all).every(alive)).toBe(true);
  await fleet.endNode('alpha', 'SIGTERM');
  expect(living(before.flatMap(all))).toEqual([]);
  expect(fleet.leftovers()).toEqual([]);
  await online(false);
  await fleet.startNode('alpha');
  await online(true);
  for (const name of ['w-orphan', 'w-two']) {
    await expect.poll(async () => { const x = await fleet.session(name); return x.state === 'idle' && x.pid != null; }).toBe(true);
  }
  const resumed = await fleet.session('w-two');
  expect(before.map((p) => p.claude)).not.toContain(resumed.pid);
});

test('a second daemon on the same data dir refuses to start and leaves the first alone', async () => {
  const pid = (await fleet.session('w-two')).pid;
  const r = await fleet.duplicateNode('alpha');
  expect(r.code, 'exit 2: a keeper running it does not restart it').toBe(2);
  expect(r.output).toContain('already running');
  // The loser wrote nothing: the running daemon's state and lock are intact.
  const dataDir = fleet.nodes.get('alpha')!.dataDir;
  const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'state.json'), 'utf8')) as { sessions: Array<{ info: { name: string } }> };
  expect(saved.sessions.map((x) => x.info.name)).toContain('w-two');
  expect(JSON.parse(fs.readFileSync(path.join(dataDir, 'node.lock'), 'utf8')).pid).toBe(fleet.nodes.get('alpha')!.proc!.pid);
  const st = await fleet.state();
  expect(st.nodes.find((n) => n.name === 'alpha')?.online).toBe(true);
  const s = st.sessions.find((x) => x.name === 'w-two')!;
  expect(s.pid).toBe(pid);
  expect(alive(pid)).toBe(true);
});

test('a node that stops answering is shown offline, then reconnects on its own', async ({ page }) => {
  await login(page, fleet);
  await openPanel(page, 'computers');
  await expect(await nodeBadge(page)).toHaveText(/online/i);
  const pid = fleet.nodes.get('alpha')!.proc!.pid!;
  const sessionPid = (await fleet.session('w-two')).pid;
  process.kill(pid, 'SIGSTOP');
  try {
    // The TCP connection stays open; only the missing pongs give it away: within two of its heartbeats, 2 s. With the hub's own
    // 15 s, had it not heard of HEARTBEAT, it would take 15 to 30.
    const badge = await nodeBadge(page);
    await fleet.soon(async () => /offline/i.test(await badge.innerText()), 'the page shows alpha offline', 100, page);
  } finally {
    process.kill(pid, 'SIGCONT');
  }
  await expect(await nodeBadge(page)).toHaveText(/online/i);
  expect((await fleet.session('w-two')).pid).toBe(sessionPid);
});

test('the hub survives a browser message over the size limit', async ({ page }) => {
  await login(page, fleet);
  const code = await page.evaluate(() => new Promise<number>((resolve) => {
    const ws = new WebSocket(`ws://${location.host}/ws`);
    ws.onopen = () => ws.send(JSON.stringify({ t: 'input', sessionId: 'nope', data: 'y'.repeat(2 * 1024 * 1024) }));
    ws.onclose = (e) => resolve(e.code);
  }));
  expect(code).toBe(1009);
  expect((await fleet.api('GET', '/api/me')).status).toBe(200);
  // The page's own socket is unaffected: the fleet view still updates live.
  const s = await fleet.session('w-two');
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'still here' });
  await expect(page.getByTestId('session-card-w-two')).toContainText('Echo: still here');
});

test('hub crash: sessions keep running and the fleet rebuilds when the hub is back', async () => {
  const before = await fleet.session('w-two');
  await fleet.stopHub('SIGKILL');
  await sleep(1500);
  expect(alive(before.pid)).toBe(true);
  await fleet.startHub();
  const st = await fleet.waitFor((x) => x.nodes.some((n) => n.name === 'alpha' && n.online) && x.sessions.some((s) => s.name === 'w-two'), 60_000, 'alpha back on the new hub');
  expect(st.sessions.find((s) => s.name === 'w-two')!.pid).toBe(before.pid);
});

test('a session whose folder was deleted is reported, and the node still starts', async () => {
  const s = await fleet.readyWorker('alpha', 'w-gone');
  await fleet.stopNode('alpha');
  fs.rmSync(cwdOf('w-gone'), { recursive: true, force: true });
  await fleet.startNode('alpha');
  await online(true);
  await expect.poll(async () => (await fleet.session('w-gone')).state).toBe('exited');
  const failed = (await events(s.id)).find((e) => e.kind === 'session.start.failed');
  expect(String(failed?.data.error)).toMatch(/working directory no longer exists/);
  await expect.poll(async () => (await fleet.session('w-two')).state).toBe('idle');
});

test('a missing claude binary is a clear error in the browser, not a phantom session or a logged-out account', async ({ page }) => {
  await restartNode({ FLEET_CLAUDE_BIN: '/nonexistent/claude' });
  await expect.poll(async () => (await fleet.session('w-two')).state).toBe('exited');
  expect((await fleet.account('acct')).status).toBe('ready');
  const count = (await fleet.state()).sessions.length;
  await login(page, fleet);
  await page.getByTestId('new-session').click();
  await expect(page.getByTestId('ns-cwd')).toHaveValue(fleet.root('alpha'));
  await page.getByTestId('ns-cwd').fill(path.join(fleet.root('alpha'), 'proj'));
  await page.getByTestId('ns-submit').click();
  await expect(page.getByTestId('form-error')).toContainText('claude binary not found');
  expect((await fleet.state()).sessions.length).toBe(count);
  const failed = (await events((await fleet.session('w-two')).id)).find((e) => e.kind === 'session.start.failed');
  expect(String(failed?.data.error)).toContain('claude binary not found');
});

test('after everything above, stopping the fleet leaves no process behind', async () => {
  await restartNode({ FLEET_CLAUDE_BIN: fleet.claudeBin });
  const s = await fleet.readyWorker('alpha', 'w-last');
  procs(cwdOf('w-last'));
  expect(alive(s.pid)).toBe(true);
  await fleet.endNode('alpha');
  await fleet.stopHub();
  expect(fleet.leftovers()).toEqual([]);
  expect(living(seen)).toEqual([]);
});

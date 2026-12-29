// What sessions take, and the owner's limit on it (O-12): a node tells the hub each session's memory and CPU, and
// fleet_status shows them; past FLEET_MAX_MEMORY_MB the node refuses a new worker and says why, while everything it
// already had goes on: its sessions come back after a restart, a worker changes account, and Lysica returns. A task waits
// for room there, says why, and runs once there is some. The page shows the figures: on the map, in the list, on the
// session's page and on the computers' page, which says why a computer is full.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { NodeResources, SessionInfo, TaskInfo } from '@fleet/protocol';
import { alive, Fleet, FLEET_ROOT } from '../src/harness.ts';
import { drawnIn, login, openPanel, openSession, picture } from '../src/ui.ts';

let fleet: Fleet;
let worker: SessionInfo;

test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  await fleet.loggedInAccount('alpha', 'main');
  await fleet.loggedInAccount('alpha', 'spare');
  worker = await fleet.readyWorker('alpha', 'builder', { accountId: (await fleet.account('main')).id });
});
test.afterAll(async () => { await fleet?.stop(); });
test.describe.configure({ mode: 'serial' });

const resources = async () => (await fleet.ok<{ nodes: NodeResources[] }>('GET', '/api/resources')).nodes;
const takes = async (id: string) => (await resources())[0]?.sessions.find((s) => s.sessionId === id);
const lysica = async () => (await fleet.ok<{ session: SessionInfo | null }>('GET', '/api/lysica')).session;

test('O-12 AC-1: the node reports what each session takes, and fleet_status shows it', async () => {
  // The second reading, 10 s after the first, is the first with a CPU figure.
  await expect.poll(async () => (await takes(worker.id))?.cpuPct ?? null).not.toBeNull();
  const [node] = await resources();
  const own = node.sessions.find((s) => s.sessionId === worker.id)!;
  expect(own.memMb).toBeGreaterThan(5);
  expect(own.memMb).toBeLessThan(1000);
  expect(own.procs).toBeGreaterThan(0);
  expect(node.node.sessionsMb).toBeGreaterThanOrEqual(own.memMb);
  expect(node.node.totalMb).toBeGreaterThan(node.node.memMb);
  expect(node.node.limitMb).toBeNull();
  const mcp = new Client({ name: 'e2e-resources', version: '0.0.0' });
  await mcp.connect(new StdioClientTransport({
    command: process.execPath, args: ['--import', import.meta.resolve('tsx'), path.join(FLEET_ROOT, 'packages/mcp/src/main.ts')], cwd: FLEET_ROOT,
    env: { ...(process.env as Record<string, string>), FLEET_HUB_URL: fleet.url, FLEET_API_TOKEN: fleet.apiToken },
  }));
  try {
    const r = (await mcp.callTool({ name: 'fleet_status', arguments: {} })) as { content: Array<{ text: string }> };
    const st = JSON.parse(r.content[0].text);
    expect(st.sessions.find((s: { name: string }) => s.name === 'builder').takes.memMb).toBeGreaterThan(5);
    expect(st.nodes[0].takes).toMatchObject({ totalMb: node.node.totalMb, sessionsLimitMb: null });
  } finally { await mcp.close(); }
});

test('O-12 AC-1: the map shows what a session takes, and so do the list, the computers\' page and the session\'s page, those on a phone too', async ({ page }) => {
  await login(page, fleet);
  const zone = page.getByTestId('map-computer-alpha'), onMap = page.getByTestId('session-card-builder').getByTestId('session-takes');
  await expect(onMap).toHaveText(/^\d+ MB \d+% CPU$/);
  await expect(zone.getByTestId('zone-takes')).toHaveText(/^\d+ MB$/);
  await expect(zone).not.toHaveAttribute('data-tone', 'needs-you');
  // Beside each figure a computer's name of eleven letters stays whole, with a mouse: from near, where the figure shows.
  for (let i = 0; i < 4; i++) await page.keyboard.press('+');
  await expect(page.getByTestId('fleet-map')).toHaveAttribute('data-distance', 'near');
  await expect(zone.getByTestId('zone-takes')).toBeVisible();
  const cut = await zone.locator('.zone-head').evaluate((head) => {
    const name = head.querySelector('.zone-title b')!, figure = head.querySelector('[data-testid="zone-takes"]')!, was = [name.textContent, figure.textContent];
    const out = ['99% full', 'no room', 'fix limit'].map((text) => { name.textContent = 'workstation'; figure.textContent = text; return name.scrollWidth - name.clientWidth; });
    [name.textContent, figure.textContent] = was;
    return out;
  });
  expect(cut).toEqual([0, 0, 0]);
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 780 });
    await page.goto(`${fleet.url}/#/list`); // by address: on a phone the bar's links are behind a menu
    const inList = page.getByTestId('session-row-builder').getByTestId('session-takes');
    await expect(inList).toHaveText(/^\d+ MB · \d+% CPU$/);
    const inRow = await drawnIn(inList);
    expect([inRow.lines, inRow.past <= 0.5, inRow.hidden <= 0.5], `the list at ${width} px`).toEqual([1, true, true]);
    await page.goto(`${fleet.url}/#/computers`);
    await expect(page.getByTestId('computer-takes')).toHaveText(/^Its sessions take \d+ MB, no limit set · [\d.]+ [MG]B of [\d.]+ [MG]B memory in use$/);
    await openSession(page, fleet, worker.id);
    const inHeader = page.locator('.session-header').getByTestId('session-takes');
    await expect(inHeader).toHaveText(/^\d+ MB · \d+% CPU$/);
    const inPage = await drawnIn(inHeader);
    expect([inPage.lines, inPage.past <= 0.5, inPage.hidden <= 0.5], `the session's page at ${width} px`).toEqual([1, true, true]);
  }
});

test('O-12 AC-1: as what a session takes is first known, and grows, nothing on its page moves for it, at any width, in wide letters and whatever its state; on a narrow page it stands beside that', async ({ browser }) => {
  test.setTimeout(180_000);
  let use: { memMb: number; cpuPct: number | null } | null = null;
  const long = `/srv/${'a-folder-of-a-folder/'.repeat(4)}shop`, pages = await Promise.all(([['/srv/shop', {}], [worker.cwd, {}], [long, {}], [worker.cwd, { state: 'awaiting-permission' }], ['/srv/shop', { state: 'gate', gate: 'other' }]] as const).map(async ([folder, is]) => {
    const page = await (await browser.newContext({ viewport: { width: 600, height: 360 }, reducedMotion: 'reduce' })).newPage();
    await page.route('**/api/resources', async (r) => {
      const node = { memMb: 4000, totalMb: 64_000, cpuPct: 3, cores: 16, sessionsMb: 250, limitMb: null };
      await r.fulfill({ json: { nodes: use ? [{ nodeId: worker.nodeId, at: '2026-01-01T00:00:00Z', tookMs: 1, node, sessions: [{ sessionId: worker.id, procs: 4, ...use }] }] : [] } });
    });
    await page.routeWebSocket(/\/ws$/, (ws) => { const hub = ws.connectToServer(); ws.onMessage((m) => hub.send(m)); hub.onMessage((m) => ws.send(typeof m === 'string' ? JSON.stringify(JSON.parse(m, (_, v) => (v?.id === worker.id ? { ...v, ...is, cwd: folder } : v))) : m)); });
    await login(page, fleet);
    await openSession(page, fleet, worker.id);
    await expect(page.locator('.session-header code').first()).toHaveText(folder);
    await page.addStyleTag({ content: '.wide * { letter-spacing: .09em !important; }' });
    return { page, state: 'state' in is ? is.state : 'idle', folder, stood: new Map<string, number[]>() };
  }));
  const sizes = [[320, 640], [360, 640], [375, 812], [390, 844], [412, 915], [430, 932], [600, 360], [640, 360], [667, 375], [700, 900], [701, 900], [740, 360], [768, 1024], [844, 390], [932, 430], [1024, 768], [1300, 900]] as const, moved: string[] = [];
  for (const [now, says] of [[null, null], [{ memMb: 250, cpuPct: null }, '250 MB'], [{ memMb: 250, cpuPct: 3 }, '250 MB · 3% CPU'], [{ memMb: 25_190, cpuPct: 1600 }, '24.6 GB · 1600% CPU']] as const) {
    use = now;
    await Promise.all(pages.map(async ({ page, state, folder, stood }) => {
      const gauge = page.locator('.session-header').getByTestId('session-takes');
      if (says) await expect(gauge).toHaveText(says); else await expect(gauge).toHaveCount(0);
      for (const [width, height] of sizes) for (const letters of ['', 'wide']) {
        await page.setViewportSize({ width, height });
        const at = `${width}x${height} ${letters} ${state} ${folder}`, tops = await page.evaluate(async (letters) => {
          document.body.className = letters;
          for (let frame = 0; frame < 4; frame++) await new Promise((r) => { requestAnimationFrame(r); }); // what the page draws anew for the size is there
          return ['.session-tools', '.session-main'].map((x) => Math.round(document.querySelector(x)!.getBoundingClientRect().top - document.querySelector('.session-header')!.getBoundingClientRect().top));
        }, letters);
        if (!stood.has(at)) stood.set(at, tops);
        else if (`${stood.get(at)}` !== `${tops}`) moved.push(`${says}, ${at}: ${stood.get(at)} is ${tops}`);
        if (says) {
          const d = await drawnIn(gauge), beside = await gauge.evaluate((e) => { const g = e.getBoundingClientRect(), b = document.querySelector('.session-header [data-testid="state-badge"]')!.getBoundingClientRect(); return g.top >= b.top - 1 && g.bottom <= b.bottom + 1; });
          if (d.lines > (width > 700 || state === 'idle' ? 1 : 2) || d.past > 0.5 || d.hidden > 0.5) moved.push(`${says}, ${at}: cut`);
          // No room for both: beside «asks in its terminal», and on the smallest phone in wide letters beside «needs approval». There it has a line of its own from the start.
          if (width <= 700 && state !== 'gate' && !(width === 320 && letters && state !== 'idle') && !beside) moved.push(`${says}, ${at}: under its state`);
        }
        if (!letters && state === 'idle' && folder === worker.cwd && [320, 390, 600, 1300].includes(width)) await picture(page, `header-${width}-${says?.replace(/\W+/g, '-') ?? 'none'}.png`);
      }
    }));
  }
  expect(moved).toEqual([]);
  for (const { page } of pages) await page.context().close();
});

test('O-12 AC-2: past the owner\'s limit a new worker is refused with the figures, and what the node had goes on', async () => {
  await fleet.stopNode('alpha');
  await fleet.startNode('alpha', { FLEET_MAX_MEMORY_MB: '1' });
  await fleet.waitFor((st) => st.nodes[0].online && st.sessions.some((x) => x.id === worker.id && x.state === 'idle' && x.pid !== worker.pid), 60_000, 'builder resumed, past the limit');
  // A start is judged on the last regular reading: the one that has the resumed builder in it.
  await expect.poll(async () => (await takes(worker.id))?.memMb ?? 0).toBeGreaterThan(1);
  const cwd = path.join(fleet.root('alpha'), 'second');
  fs.mkdirSync(cwd, { recursive: true });
  const refused = await fleet.api<{ error: string }>('POST', '/api/sessions', { nodeId: await fleet.nodeId('alpha'), cwd, name: 'second' });
  expect(refused.status).toBe(409);
  expect(refused.data.error).toMatch(/^node memory cap reached: its sessions take \d+ MB and may take 1 MB together \(FLEET_MAX_MEMORY_MB\)\. The most: builder \d+ MB\. Stop one to start another$/);
  expect((await fleet.state()).sessions.some((s) => s.name === 'second')).toBe(false);
  const spare = await fleet.account('spare');
  expect((await fleet.ok<SessionInfo>('POST', `/api/sessions/${worker.id}/handoff`, { accountId: spare.id })).accountId).toBe(spare.id);
  await expect.poll(async () => (await resources())[0]?.node.limitMb).toBe(1);
  // The hub is told so with every reading: it does not ask for each task that waits there.
  expect((await resources())[0].node.refuses).toMatch(/^node memory cap reached: its sessions take \d+ MB and may take 1 MB together \(FLEET_MAX_MEMORY_MB\)$/);
});

test('O-12 AC-1 AC-2: past the limit the map says there is no room, and the computers\' page why; on a phone the computer is marked from where the map opens, and from far', async ({ page }) => {
  await login(page, fleet);
  await expect(page.getByTestId('map-computer-alpha').getByTestId('zone-takes')).toHaveText('no room');
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(`${fleet.url}/#/`);
  const map = page.getByTestId('fleet-map'), zone = page.getByTestId('map-computer-alpha');
  await expect(zone).toHaveAttribute('data-tone', 'needs-you');
  await expect(zone.locator('.tone-needs-you:visible')).toHaveCount(1);
  for (let i = 0; i < 12 && await map.getAttribute('data-distance') !== 'far'; i++) { await page.keyboard.press('-'); await page.waitForTimeout(250); }
  await expect(map).toHaveAttribute('data-distance', 'far');
  await expect(zone.locator('.zone-far-mark .tone-needs-you')).toBeVisible();
  await expect(zone.getByTestId('zone-takes')).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 780 });
  await openPanel(page, 'computers');
  await expect(page.getByTestId('node-online')).toHaveText('needs you');
  await expect(page.getByTestId('computer-full')).toHaveText('It starts no new worker: its sessions take more than your limit');
});

test('past the limit a task waits, uncharged, and says why; it runs once a session stops', async () => {
  const waits = async (folder: string) => {
    const cwd = path.join(fleet.root('alpha'), folder);
    fs.mkdirSync(cwd, { recursive: true });
    const { task } = await fleet.ok<{ task: TaskInfo }>('POST', '/api/tasks', { objective: 'say hello', output: 'a greeting', done: { kind: 'owner' }, nodeId: await fleet.nodeId('alpha'), cwd });
    const now = () => fleet.ok<TaskInfo>('GET', `/api/tasks/${task.id}`);
    await expect.poll(async () => (await now()).reason).toMatch(/^node memory cap reached: its sessions take \d+ MB and may take 1 MB together \(FLEET_MAX_MEMORY_MB\)$/);
    return { id: task.id, now };
  };
  const { now } = await waits('task');
  // The runner goes through them oldest first: once it has judged this one, it has judged the first again.
  const later = await waits('later');
  const waiting = await now();
  expect([waiting.status, waiting.attempts]).toEqual(['queued', 0]);
  await fleet.ok('POST', `/api/tasks/${later.id}/cancel`);
  await fleet.ok('DELETE', `/api/sessions/${worker.id}`);
  await expect.poll(async () => { const t = await now(); return [t.attempts, t.sessionId !== null]; }).toEqual([1, true]);
});

test('past the limit Lysica is started, and comes back when her process ends', async () => {
  await fleet.stopHub();
  fleet.hubEnv = { FLEET_LYSICA_KEEP: 'on' };
  await fleet.startHub();
  await expect.poll(async () => (await lysica().catch(() => null))?.state ?? null).not.toBeNull();
  const first = (await lysica())!;
  expect(first.role).toBe('supervisor');
  await expect.poll(async () => (await lysica())?.gate ?? null).toBe('trust');
  await fleet.ok('POST', `/api/sessions/${first.id}/trust`);
  await expect.poll(async () => (await lysica())?.state).toBe('idle');
  const { pid } = (await lysica())!;
  expect(alive(pid)).toBe(true);
  process.kill(pid!, 'SIGKILL'); // her claude, started by this spec's own node
  await expect.poll(async () => { const s = await lysica(); return s && s.pid !== pid ? s.state : null; }).toBe('idle');
  expect((await lysica())!.id).toBe(first.id);
});

test('a session cap written wrong starts no new work: the refusal, the map and the computers\' page say what to fix', async ({ page }) => {
  await fleet.stopNode('alpha');
  await fleet.startNode('alpha', { FLEET_MAX_MEMORY_MB: '', FLEET_MAX_SESSIONS: '8x' });
  await fleet.waitFor((st) => st.nodes[0].online, 60_000, 'alpha back');
  const wrong = 'node session cap unreadable: FLEET_MAX_SESSIONS=8x is not a whole number from 0 to 1000';
  const cwd = path.join(fleet.root('alpha'), 'third');
  fs.mkdirSync(cwd, { recursive: true });
  const refused = await fleet.api<{ error: string }>('POST', '/api/sessions', { nodeId: await fleet.nodeId('alpha'), cwd, name: 'third' });
  expect([refused.status, refused.data.error]).toEqual([409, `${wrong}. No new work starts on this node until it is fixed`]);
  await login(page, fleet);
  await expect(page.getByTestId('map-computer-alpha').getByTestId('zone-takes')).toHaveText('fix limit');
  await openPanel(page, 'computers');
  await expect(page.getByTestId('computer-full')).toHaveText(`It starts no new worker: ${wrong}`);
});

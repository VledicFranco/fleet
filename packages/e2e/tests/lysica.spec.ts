// Lysica, the commander (ADR-005, ADR-008), end to end against fake-claude and a fake Gemini: the hub keeps her awake
// (it starts her by itself on the account with the most headroom, the owner lets her in once, and when her process
// exits she comes back as the same session with her conversation), the canvas has her at its centre and one line to talk to her, by text and by voice
// (the browser's fake microphone, transcribed by "Gemini", her reply spoken back), her studio tools work through the
// fleet MCP server as the supervisor (the key stays on the hub, every call audited, saveTo only writes new image
// files), and "Lysica drives every worker" is the owner's switch.
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { FleetEvent, SessionInfo } from '@fleet/protocol';
import { Fleet, FLEET_ROOT, humanWindowPassed } from '../src/harness.ts';
import { FakeGemini, FAKE_GEMINI_KEY, FAKE_TRANSCRIPT } from '../src/fake-gemini.ts';
import { login, openPanel } from '../src/ui.ts';

let fleet: Fleet;
let gem: FakeGemini;
let mcp: Client;
let camp: string;

test.use({
  // It routes requests, which a page the service worker has taken can slip past (README, «Boundary»).
  serviceWorkers: 'block',
  permissions: ['microphone'],
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
});
test.describe.configure({ mode: 'serial' });

async function call(name: string, args: Record<string, unknown> = {}): Promise<{ text: string; isError: boolean }> {
  const r = (await mcp.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
  return { text: r.content.map((c) => c.text).join('\n'), isError: Boolean(r.isError) };
}
/** A screenshot for review: animations settled and the first pictures decoded, so it shows what the owner sees. */
async function shot(page: Page, name: string): Promise<void> {
  await page.waitForFunction(() => [...document.querySelectorAll('main img')].slice(0, 12).every((i) => (i as HTMLImageElement).complete));
  await page.screenshot({ path: test.info().outputPath(name), animations: 'disabled' });
}
const lysica = () => fleet.ok<{ session: SessionInfo | null; driveAll: boolean; gemini: boolean; keeper: { state: string; enabled: boolean } }>('GET', '/api/lysica');

test.beforeAll(async () => {
  gem = await FakeGemini.start();
  fleet = await Fleet.start({ nodes: ['alpha'], hubEnv: { GEMINI_API_KEY: FAKE_GEMINI_KEY, FLEET_GEMINI_BASE_URL: `${gem.url}/v1beta`, FLEET_LYSICA_KEEP: 'on' } });
  await fleet.loggedInAccount('alpha', 'main');
  // realpath: on macOS the temp dir is a symlink (/var -> /private/var) and the MCP process reports the resolved cwd.
  camp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-e2e-lysica-camp-')));
  const c = new Client({ name: 'e2e-lysica', version: '0.0.0' });
  const tsx = import.meta.resolve('tsx');
  await c.connect(new StdioClientTransport({
    command: process.execPath, args: ['--import', tsx, path.join(FLEET_ROOT, 'packages/mcp/src/main.ts')], cwd: camp,
    env: { ...(process.env as Record<string, string>), FLEET_HUB_URL: fleet.url, FLEET_API_TOKEN: fleet.apiToken },
  }));
  mcp = c;
});
test.afterAll(async () => {
  await mcp?.close();
  await fleet?.stop();
  await gem?.close();
  if (camp) fs.rmSync(camp, { recursive: true, force: true });
});

test('the hub wakes Lysica by itself: a supervisor on the best account; the owner lets her in once; her MCP works', async ({ page }) => {
  // Nobody asked: the keeper starts her as soon as a computer with a ready account reports in.
  await expect.poll(async () => (await lysica()).session?.name, { timeout: 20_000 }).toBe('Lysica');
  // Counted, never opened: she hears nothing here. An open one records for as long as Space is down, and where the key came up
  // late (a busy computer) that was no tap any more: it was sent as words, and her answer to them came before all the others.
  await page.addInitScript(() => {
    const w = window as unknown as { __mic: number };
    w.__mic = 0;
    navigator.mediaDevices.getUserMedia = () => { w.__mic++; return new Promise(() => undefined); };
  });
  const holdSpace = async () => { await page.keyboard.down('Space'); await page.waitForTimeout(250); await page.keyboard.up('Space'); return page.evaluate(() => (window as unknown as { __mic: number }).__mic); };
  await login(page, fleet);
  // Her question is asked beside her name: not a second time in the tray, and counted like any other.
  await expect(page.getByTestId('lys-dock-trust')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId('count-needs-you')).toContainText('1');
  await expect(page.getByTestId('needs-you')).toHaveCount(0);
  expect(await holdSpace(), 'words said to a question would be lost: the microphone stays shut').toBe(0);
  await page.getByTestId('nav-lysica').click();
  await expect(page.getByTestId('lys-status')).toContainText('Asks to enter her base camp', { timeout: 20_000 });
  expect(await holdSpace()).toBe(0);
  await page.getByTestId('lys-trust').click();
  await expect(page.getByTestId('lys-status')).toHaveAttribute('data-state', 'idle', { timeout: 20_000 });
  // The click left the keyboard on a button that is gone, so Space is nobody else's.
  await expect.poll(holdSpace, { message: 'and opens once she can hear' }).toBeGreaterThan(0);
  await expect(page.getByTestId('count-needs-you')).toHaveCount(0);
  const st = await lysica();
  expect(st.gemini).toBe(true);
  expect(st.keeper).toMatchObject({ enabled: true, state: 'awake' });
  expect(st.session).toMatchObject({ name: 'Lysica', role: 'supervisor', autoRotate: true, accountId: (await fleet.account('main')).id });
  const cfg = fs.readFileSync(path.join(fleet.nodes.get('alpha')!.dataDir, 'sessions', st.session!.id, 'mcp.json'), 'utf8');
  expect(cfg).not.toContain(FAKE_GEMINI_KEY);
  // Her MCP server, launched exactly as Claude Code would from the generated --mcp-config, reaches the hub.
  const srv = JSON.parse(cfg).mcpServers.fleet;
  const own = new Client({ name: 'e2e-lysica-own', version: '0.0.0' });
  await own.connect(new StdioClientTransport({ command: srv.command, args: srv.args, env: { ...(process.env as Record<string, string>), ...srv.env }, cwd: FLEET_ROOT }));
  const listed = (await own.callTool({ name: 'fleet_list_sessions', arguments: {} })) as { content: Array<{ text: string }> };
  expect(listed.content[0].text).toContain('Lysica');
  await own.close();
  expect((await fleet.ok<SessionInfo>('POST', '/api/lysica', {})).id).toBe(st.session!.id);
  expect((await fleet.api('POST', '/api/lysica', {}, 'supervisor')).status).toBe(403);
  expect((await fleet.api('POST', '/api/supervisor', { nodeId: await fleet.nodeId('alpha') })).status).toBe(404);
  // Her face, not the fallback sigil: a mood frame from her art, decoded by the browser.
  const face = page.locator('[data-testid="lys-avatar"] .ava-layer.on img.ava-base');
  await expect(face).toBeVisible();
  await expect.poll(() => face.evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBe(768);
  await shot(page, 'lysica-awake.png');
});

test('the owner talks to her: the reply shows in the thread, code picks a sticker, and she says it aloud', async ({ page }) => {
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/lysica`);
  // A thank-you, not a hello: code greets "Good morning!" from 5 to 12 and "Hi!" otherwise (unit-tested), so a hello
  // made this test depend on the clock; it failed at 5:03 AM. A thank-you always gets "love", which also moves.
  await page.getByTestId('lys-input').fill('thank you Lysica, how is the fleet?');
  await page.getByTestId('lys-input').press('Enter');
  await expect(page.getByTestId('lys-you').last()).toContainText('thank you Lysica, how is the fleet?');
  await expect(page.getByTestId('lys-her').last()).toContainText('Echo: thank you Lysica, how is the fleet?', { timeout: 20_000 });
  const love = page.locator('[data-testid="lys-sticker"][data-sticker="love"]');
  await expect(love).toBeVisible();
  await expect(love).toHaveAttribute('src', '/lysica/stickers/animated/love.webp'); // the moving one, when there is one
  await expect.poll(() => gem.to('tts').map((r) => r.text)).toContainEqual(expect.stringContaining('Echo: thank you Lysica'));
  expect(gem.to('tts').every((r) => r.key === FAKE_GEMINI_KEY)).toBe(true);
  await shot(page, 'lysica-chat.png');
  // Someone who asked their system for reduced motion sees its still twin instead. This comes after her speech on
  // purpose: a reload while the page still waits to speak (voice.ts waits up to 300 ms for audio before asking for
  // speech) drops that reply's speech for good, since a reload never speaks old replies. Found by reading voice.ts and
  // LysicaView.tsx after this test failed in local CI (the log did not say which check); not seen on its own.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await expect.poll(() => love.evaluate((i) => (i as HTMLImageElement).currentSrc)).toMatch(/\/lysica\/stickers\/love\.webp$/);
  // Nor does she sway or blink, and the runes about her when she thinks stand apart, each in its own place.
  const runes = page.locator('[data-testid="lys-avatar"] .fx-runes i');
  await fleet.ok('POST', `/api/sessions/${(await lysica()).session!.id}/prompt`, { text: 'sleep 3000' });
  await expect(runes).toHaveCount(3);
  const at = await runes.evaluateAll((all) => all.map((e) => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, r: b.right, b: b.bottom }; }));
  for (const [i, a] of at.entries()) for (const b of at.slice(i + 1)) expect(a.x < b.r && b.x < a.r && a.y < b.b && b.y < a.b, 'two runes on top of each other').toBe(false);
  await shot(page, 'lysica-still.png');
  await expect(runes).toHaveCount(0, { timeout: 20_000 });
  await page.clock.install();
  const blinks = async () => {
    await page.reload();
    const her = page.locator('[data-testid="lys-avatar"]');
    await expect(her.locator('img').first()).toBeVisible();
    await her.evaluate((e) => {
      const w = window as unknown as { __blinks: number };
      w.__blinks = 0;
      new MutationObserver(() => { if (e.classList.contains('blinking')) w.__blinks++; }).observe(e, { attributes: true, attributeFilter: ['class'] });
    });
    await page.clock.runFor(20_000);
    return page.evaluate(() => (window as unknown as { __blinks: number }).__blinks);
  };
  expect(await blinks()).toBe(0);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  expect(await blinks()).toBeGreaterThan(0);
});

test('her history fails to load: the page says so, and "Try again" loads it', async ({ page }) => {
  // What her voice does across a failed load and a retry is pinned render by render by speechStep's unit test
  // (lysica.test.ts); here the old reply is already on the page from the fleet's own feed, so a check on speech could
  // not fail and is not made.
  await login(page, fleet);
  // The first history request fails (a hub hiccup); later ones go through.
  let failed = 0;
  await page.route('**/api/sessions/*/events*', async (route) => {
    if (failed++ === 0) await route.fulfill({ status: 503, body: '{"error":"hub busy"}', contentType: 'application/json' });
    else {
      // The real history, plus a reply that exists only in this answer: seeing it proves the retry's events reached the page.
      const res = await route.fetch();
      const body = (await res.json()) as { events: Record<string, unknown>[] };
      const sessionId = /sessions\/([^/]+)\/events/.exec(route.request().url())![1];
      body.events.unshift({ id: 0, kind: 'hook.Stop', at: '2026-01-01T00:00:00Z', sessionId, data: { lastMessage: 'only-in-history marker' } });
      // id 0: no real event has it (ids start at 1). Only the status is kept: the old content-length would not fit.
      await route.fulfill({ status: res.status(), json: body });
    }
  });
  await page.goto(`${fleet.url}/#/lysica`);
  const note = page.getByTestId('lys-empty');
  await expect(note).toContainText('Her earlier conversation did not load.');
  // The retry makes a new request, which goes through; once it has answered the note stays gone (a failed load says so).
  const answered = page.waitForResponse((r) => /\/api\/sessions\/[^/]+\/events/.test(r.url()) && r.status() === 200);
  await page.getByTestId('lys-history-retry').click();
  await answered;
  expect(failed).toBe(2);
  // Loaded, not just loading (words already on the page hide the note while it loads).
  await expect(page.getByTestId('lys-thread')).toHaveAttribute('data-history', 'loaded');
  await expect(note).toHaveCount(0);
  await expect(page.getByTestId('lys-her').filter({ hasText: 'only-in-history marker' })).toBeVisible();
});

test('the owner talks with their voice: the microphone is transcribed by Gemini and sent to her', async ({ page }) => {
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/lysica`);
  await expect(page.getByTestId('lys-status')).toHaveAttribute('data-state', 'idle', { timeout: 20_000 });
  await page.getByTestId('lys-mic').click();
  await expect(page.getByTestId('lys-status')).toContainText('Listening');
  await page.waitForTimeout(1500);
  await page.getByTestId('lys-mic').click();
  await expect(page.getByTestId('lys-her').last()).toContainText(`Echo: ${FAKE_TRANSCRIPT}`, { timeout: 20_000 });
  const heard = gem.requests.filter((r) => r.inline.some((m) => m.startsWith('audio/')));
  expect(heard.length).toBeGreaterThan(0);
  expect(heard.at(-1)!.text).toMatch(/Names that may appear: Lysica/);
  expect((await fleet.api('POST', '/api/lysica/transcribe', { mimeType: 'audio/webm', audio: 'AAAA' }, 'supervisor')).status).toBe(403);
});

test('always awake: when her process exits she comes back as the same session, conversation and all', async ({ page }) => {
  const before = (await lysica()).session!;
  await fleet.ok('DELETE', `/api/sessions/${before.id}`);
  await expect.poll(async () => (await lysica()).session?.state, { timeout: 20_000 }).toBe('idle');
  const after = (await lysica()).session!;
  expect(after.id).toBe(before.id);
  const events = await fleet.ok<{ events: FleetEvent[] }>('GET', `/api/sessions/${after.id}/events?limit=200`);
  expect(events.events.some((e) => e.kind === 'session.revived')).toBe(true);
  expect(events.events.filter((e) => e.kind === 'session.started').at(-1)?.data.resume).toBe(true);
  const audit = await fleet.ok<{ events: FleetEvent[] }>('GET', '/api/audit?limit=80');
  expect(audit.events.find((e) => e.kind === 'audit.lysica.revive')?.actor).toBe('system');
  // Her earlier words are still on her page: each answer she gave in the tests before, in that order, and no other. Once her history is
  // there: the hub's greeting alone may hold them all.
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/lysica`);
  await expect(page.getByTestId('lys-thread')).toHaveAttribute('data-history', 'loaded');
  await expect(page.getByTestId('lys-her')).toHaveText([/^Echo: thank you Lysica/, /^Echo: sleep 3000/, new RegExp(`^Echo: ${FAKE_TRANSCRIPT}`)]);
});

test('an exit Fleet did not ask for (she quits by herself) is revived too, as the same session', async () => {
  const before = (await lysica()).session!;
  await fleet.ok('POST', `/api/sessions/${before.id}/prompt`, { text: '/exit' });
  await expect.poll(async () => {
    const ev = await fleet.ok<{ events: FleetEvent[] }>('GET', `/api/sessions/${before.id}/events?limit=200`);
    return ev.events.filter((e) => e.kind === 'session.exited').some((e) => e.data.requested === false);
  }, { timeout: 20_000 }).toBe(true);
  await expect.poll(async () => (await lysica()).session?.state, { timeout: 30_000 }).toBe('idle');
  expect((await lysica()).session!.id).toBe(before.id);
});

test('a revive brings what the hub says now: an upgraded hub\'s address and model reach her, not those of her first start', async () => {
  const first = (await lysica()).session!;
  const mcpFile = path.join(fleet.nodes.get('alpha')!.dataDir, 'sessions', first.id, 'mcp.json');
  // The hub restarts with a new public address and a new model for her; she keeps running meanwhile.
  await fleet.stopHub();
  fleet.hubEnv = { ...fleet.hubEnv, FLEET_HUB_PUBLIC_URL: `http://localhost:${new URL(fleet.url).port}`, FLEET_LYSICA_MODEL: 'e2e-newer-model' };
  await fleet.startHub();
  await fleet.waitFor((s) => s.nodes.some((n) => n.name === 'alpha' && n.online), 20_000, 'alpha back online');
  await expect.poll(async () => (await lysica()).session?.id, { timeout: 20_000 }).toBe(first.id);
  await fleet.ok('DELETE', `/api/sessions/${first.id}`);
  await expect.poll(async () => (await lysica()).session?.state, { timeout: 30_000 }).toBe('idle');
  const after = (await lysica()).session!;
  expect(after.id).toBe(first.id);
  expect(after.model).toBe('e2e-newer-model');
  expect(JSON.parse(fs.readFileSync(mcpFile, 'utf8')).mcpServers.fleet.env.FLEET_HUB_URL).toBe(`http://localhost:${new URL(fleet.url).port}`);
});

test('her account runs dry: rotation moves her to the account with headroom, with what the hub says now', async () => {
  const before = (await lysica()).session!;
  const main = await fleet.account('main');
  const spare = await fleet.loggedInAccount('alpha', 'spare');
  // The hub is upgraded again (a newer model for her) while she runs; then her account runs out mid-task.
  await fleet.stopHub();
  fleet.hubEnv = { ...fleet.hubEnv, FLEET_LYSICA_MODEL: 'e2e-third-model' };
  await fleet.startHub();
  await fleet.waitFor((s) => s.nodes.some((n) => n.name === 'alpha' && n.online), 20_000, 'alpha back online');
  // The new hub restarts her between turns with what it launches her with now (lysica.refresh). A prompt sent while
  // she restarts is refused with the reason (409), never typed into a process going down and lost.
  await expect.poll(async () => (await fleet.state()).events.some((e) => e.kind === 'audit.lysica.refresh'), { timeout: 30_000 }).toBe(true);
  const during = await fleet.api<{ error?: string; accepted?: boolean }>('POST', `/api/sessions/${before.id}/prompt`, { text: 'are you there?' });
  if (during.status === 409) expect(during.data.error).toMatch(/restarting to take her current charter/);
  else expect([during.status, during.data.accepted], 'only once she is back is a prompt typed').toEqual([200, true]);
  await expect.poll(async () => { const s = (await lysica()).session; return s && `${s.model}/${s.state}`; }, { timeout: 30_000 }).toBe('e2e-third-model/idle');
  fleet.setFakeUsage(main, { weekPct: 100, sessionPct: 100 });
  await fleet.ok('POST', `/api/sessions/${before.id}/prompt`, { text: 'one more thing' });
  await expect.poll(async () => (await lysica()).session?.accountId, { timeout: 40_000 }).toBe(spare.id);
  const after = (await lysica()).session!;
  expect(after.id).toBe(before.id);
  expect(after.model).toBe('e2e-third-model');
  const kinds = (await fleet.state()).events.map((e) => e.kind);
  expect(kinds).toContain('session.handoff');
});

test('the owner\'s off switch: Sleep stops her and keeps her down; Wake her brings the same session back', async ({ page }) => {
  const before = (await lysica()).session!;
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/lysica`);
  await page.getByTestId('lys-sleep').click();
  await page.getByTestId('confirm-yes').click();
  await expect(page.getByTestId('lys-status')).toContainText('Asleep', { timeout: 20_000 });
  await expect(page.getByTestId('lys-wake-btn')).toHaveText(/Wake her/);
  // She stays down: the keeper does not start her again.
  await page.waitForTimeout(6000);
  expect((await lysica()).session).toBeNull();
  expect((await lysica()).keeper.state).toBe('asleep');
  expect((await fleet.api('POST', '/api/lysica/sleep', {}, 'supervisor')).status).toBe(403);
  await shot(page, 'lysica-asleep.png');
  await page.getByTestId('lys-wake-btn').click();
  await expect(page.getByTestId('lys-status')).toHaveAttribute('data-state', 'idle', { timeout: 20_000 });
  expect((await lysica()).session!.id).toBe(before.id);
  const audit = await fleet.ok<{ events: FleetEvent[] }>('GET', '/api/audit?limit=80');
  expect(audit.events.find((e) => e.kind === 'audit.lysica.sleep')?.actor).toBe('human');
  expect(audit.events.find((e) => e.kind === 'audit.lysica.wake')?.actor).toBe('human');
});

test('the owner starts her afresh: a new conversation; the old session is retired, not deleted', async () => {
  const before = (await lysica()).session!;
  const fresh = await fleet.ok<{ id: string }>('POST', '/api/lysica', { fresh: true });
  expect(fresh.id).not.toBe(before.id);
  await expect.poll(async () => (await lysica()).session?.id, { timeout: 20_000 }).toBe(fresh.id);
  const old = (await fleet.state()).sessions.find((x) => x.id === before.id);
  expect(old?.state).toBe('exited');
  // The keeper never brings the retired one back.
  await fleet.ok('DELETE', `/api/sessions/${fresh.id}`);
  await expect.poll(async () => (await lysica()).session?.state, { timeout: 30_000 }).toBe('idle');
  expect((await lysica()).session!.id).toBe(fresh.id);
});

test('she is at the centre of the canvas, and an order given there is answered there', async ({ page }) => {
  await login(page, fleet);
  await expect(page.getByTestId('map-lysica')).toBeVisible();
  await expect(page.getByTestId('lys-face-status')).toContainText(/Ready for orders|Keeping watch/);
  // She is not one of the session cards: she is the centre.
  await expect(page.locator('[data-testid^="session-card"]').filter({ hasText: 'Lysica' })).toHaveCount(0);
  const dock = page.getByTestId('lys-dock');
  await page.keyboard.press('/');
  await expect(dock.getByTestId('lys-input')).toBeFocused();
  await dock.getByTestId('lys-input').fill('status report please');
  await dock.getByTestId('lys-send').click();
  await expect(page.getByTestId('lys-dock-last')).toContainText('Echo: status report please', { timeout: 20_000 });
  await shot(page, 'canvas-with-lysica.png');
  // Her words open the whole conversation; closed, her reply is read, and no dot says otherwise.
  await page.getByTestId('lys-dock-last').getByTitle('Open the conversation').click();
  await page.waitForURL(/#\/lysica$/);
  await expect(page.getByTestId('lys-her').last()).toContainText('Echo: status report please', { timeout: 20_000 });
  await page.getByTestId('back-to-fleet').click();
  await expect(page.getByTestId('lys-dock')).toBeVisible();
  await expect(page.getByTestId('lys-unread')).toHaveCount(0);
  // A reply that came while no page was open is a dot on her portrait, not words over the line, until it is read.
  await page.goto('about:blank');
  await fleet.ok('POST', `/api/sessions/${(await lysica()).session!.id}/prompt`, { text: 'one for later' });
  await expect.poll(async () => (await lysica()).session?.lastMessage, { timeout: 20_000 }).toBe('Echo: one for later');
  await login(page, fleet);
  await expect(page.getByTestId('lys-unread')).toBeVisible();
  await expect(page.getByTestId('lys-dock-last')).toHaveCount(0);
  await page.getByTestId('lys-dock-open').click();
  await expect(page.getByTestId('lys-her').last()).toContainText('Echo: one for later');
  await page.getByTestId('back-to-fleet').click();
  await expect(page.getByTestId('lys-dock')).toBeVisible();
  await expect(page.getByTestId('lys-unread')).toHaveCount(0);
});

test('on a phone, upright and on its side: her panel shows the conversation and its line, and her answer never lies over a decision', async ({ browser }) => {
  const worker = await fleet.readyWorker('alpha', 'asker');
  await fleet.ok('POST', `/api/sessions/${worker.id}/prompt`, { text: 'create file asked.txt' });
  await fleet.waitFor((st) => st.sessions.some((s) => s.pendingPermission), 20_000, 'a permission to answer');
  for (const [name, width, height] of [['upright', 360, 640], ['side', 844, 390]] as const) {
    const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await login(page, fleet);
    const text = `one line
${'and some more of it '.repeat(8)}`;
    await page.getByTestId('lys-input').fill(text);
    await page.getByTestId('lys-send').tap();
    const said = page.getByTestId('lys-dock-last');
    await expect(said).toContainText('and some more', { timeout: 20_000 });
    if (name === 'upright') {
      const [answer, words] = [(await page.getByTestId('quick-approve').boundingBox())!, (await said.boundingBox())!];
      expect(answer.y + answer.height, 'her words lie over the answer').toBeLessThanOrEqual(words.y);
    }
    await shot(page, `phone-her-words-${name}.png`);
    await page.goto(`${fleet.url}/#/lysica`);
    await expect(page.getByTestId('lys-her').last()).toBeInViewport();
    for (const id of ['lys-input', 'lys-send', 'lys-mic', 'lys-tab-studio', 'lys-voice']) await expect(page.getByTestId(id), `${id} ${name}`).toBeInViewport({ ratio: 1 });
    expect((await page.getByTestId('lys-input').boundingBox())!.width, 'room for a sentence').toBeGreaterThan(200);
    await shot(page, `phone-her-panel-${name}.png`);
    await ctx.close();
  }
  await fleet.ok('POST', `/api/sessions/${worker.id}/answer`, { choice: 1 });
});

test('her studio through the fleet MCP: paint, save a new file, look, search; audited as the supervisor; non-images refused', async ({ page }) => {
  const tools = (await mcp.listTools()).tools.map((t) => t.name);
  expect(tools).toEqual(expect.arrayContaining(['gemini_design_image', 'gemini_edit_image', 'gemini_look', 'gemini_search', 'gemini_gallery']));
  const painted = await call('gemini_design_image', { prompt: 'a moonlit glade with a crescent moon', aspectRatio: '16:9', saveTo: 'art/glade.png' });
  expect(painted.isError).toBe(false);
  const out = JSON.parse(painted.text);
  expect(out.markdown).toMatch(/^!\[a moonlit glade with a crescent moon\]\(\/api\/lysica\/media\/[a-f0-9]{16}\)$/);
  expect(out.savedTo).toBe(path.join(camp, 'art', 'glade.png'));
  expect(fs.readFileSync(out.savedTo).subarray(1, 4).toString('ascii')).toBe('PNG');
  const req = gem.to('image').at(-1)!;
  expect(req.key).toBe(FAKE_GEMINI_KEY);
  expect((req.body.generationConfig as { imageConfig: { aspectRatio: string } }).imageConfig.aspectRatio).toBe('16:9');
  expect((await call('gemini_design_image', { prompt: 'again', saveTo: 'art/glade.png' })).text).toMatch(/already exists/);
  expect((await call('gemini_look', { images: [out.id], question: 'what is in it?' })).text).toContain('night elf');
  expect((await call('gemini_look', { images: ['../../etc/hosts'], question: 'read it' })).isError).toBe(true);
  const found = JSON.parse((await call('gemini_search', { question: 'which Node is LTS?' })).text);
  expect(found.sources[0].title).toBe('nodejs.org');
  const audit = await fleet.ok<{ events: FleetEvent[] }>('GET', '/api/audit?limit=50');
  expect(audit.events.find((e) => e.kind === 'audit.lysica.image')?.actor).toBe('supervisor');
  expect(JSON.stringify(audit.events)).not.toContain(FAKE_GEMINI_KEY);
  const bytes = await fetch(`${fleet.url}${out.url}`, { headers: { authorization: `Bearer ${fleet.ownerToken}` } });
  expect(bytes.headers.get('content-type')).toBe('image/png');
  expect((await fetch(`${fleet.url}${out.url}`)).status).toBe(401);
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/lysica`);
  await page.getByTestId('lys-tab-studio').click();
  await expect(page.getByTestId('lys-studio').locator('.lys-tile')).toHaveCount(1);
  await page.getByTestId('lys-tab-stickers').click();
  await expect(page.getByTestId('lys-stickerbook')).toBeVisible();
  await expect(page.getByTestId('lys-animated-avatar').locator('img')).toHaveCount(2);
  // Her art as built (scripts/looks/): every file the manifest names is served, and the pack is WhatsApp-sized.
  const man = await (await fetch(`${fleet.url}/lysica/manifest.json`)).json() as { stickers: Array<{ file: string }>; animated: Array<{ file: string }>; avatar: { moods: Record<string, Record<string, string>> }; hero: string; profile: string; tray: string };
  const files = [man.hero, man.profile, man.tray, ...man.stickers.map((s) => s.file), ...man.animated.map((s) => s.file), ...Object.values(man.avatar.moods).flatMap((f) => Object.values(f))];
  expect(man.stickers.length).toBeGreaterThanOrEqual(36);
  for (const f of files) expect((await fetch(`${fleet.url}/lysica/${f}`, { method: 'HEAD' })).status, f).toBe(200);
  await shot(page, 'lysica-stickers.png');
});

test('"Lysica drives every worker" is the owner\'s switch: off, her prompts are suggestions; on, they go straight in', async ({ page }) => {
  await fleet.readyWorker('alpha', 'scout');
  await humanWindowPassed();
  expect(JSON.parse((await call('fleet_send_prompt', { session: 'scout', text: 'look around' })).text).suggested).toBe(true);
  expect((await fleet.api('POST', '/api/lysica/drive', { drive: true }, 'supervisor')).status).toBe(403);
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/lysica`);
  await page.getByTestId('lys-drive').check();
  await expect.poll(async () => (await lysica()).driveAll).toBe(true);
  expect(JSON.parse((await call('fleet_send_prompt', { session: 'scout', text: 'map the repo' })).text).accepted).toBe(true);
  await call('fleet_wait', { session: 'scout', timeoutSec: 20 });
  expect((await call('fleet_last_message', { session: 'scout' })).text.split(/\n<outside-[0-9a-f]{16}>\n/)[1]?.split('\n')).toContain(JSON.stringify({ lastMessage: 'Echo: map the repo' }));
  // Never another supervisor: a prompt to Lysica's own session is still a suggestion.
  expect(JSON.parse((await call('fleet_send_prompt', { session: 'Lysica', text: 'hi me' })).text).suggested).toBe(true);
  // The switch is never on out of sight: the canvas and every other page warn, and turn it off in one click.
  await page.getByTestId('back-to-fleet').click();
  await expect(page.getByTestId('lysica-view')).toHaveCount(0);
  await expect(page.getByTestId('lys-drive-warning')).toBeVisible();
  await openPanel(page, 'vault');
  await expect(page.getByTestId('lys-drive-warning')).toBeVisible();
  await shot(page, 'lysica-drive-warning.png');
  await page.getByTestId('lys-drive-off').click();
  await expect.poll(async () => (await lysica()).driveAll).toBe(false);
  await expect(page.getByTestId('lys-drive-warning')).toBeHidden();
  await humanWindowPassed();
  expect(JSON.parse((await call('fleet_send_prompt', { session: 'scout', text: 'again' })).text).suggested).toBe(true);
  const audit = await fleet.ok<{ events: FleetEvent[] }>('GET', '/api/audit?limit=80');
  expect(audit.events.filter((e) => e.kind === 'audit.lysica.drive').map((e) => e.data.driveAll)).toEqual([false, true]);
});

test('request bodies: Lysica\'s routes take pictures up to 24 MiB, only from a credential; every other route stays at 1 MiB', async () => {
  // A refused oversize body may end as a 413 or as a reset connection (the hub stops reading); both mean "not taken".
  const post = async (p: string, body: string, token?: string): Promise<number | 'reset'> => {
    try {
      const r = await fetch(`${fleet.url}${p}`, { method: 'POST', body, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) } });
      return r.status;
    } catch { return 'reset'; }
  };
  const picture = (bytes: number) => JSON.stringify({ mimeType: 'image/png', name: 'big.png',
    data: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(bytes)]).toString('base64') });
  const twoMiB = picture(2 << 20);
  expect(await post('/api/lysica/media', twoMiB)).toBe(401);
  expect(await post('/api/lysica/media', twoMiB, fleet.apiToken)).toBe(200);
  const sid = (await lysica()).session!.id;
  expect(['reset', 413]).toContain(await post(`/api/sessions/${sid}/prompt`, JSON.stringify({ text: 'x'.repeat(2 << 20) }), fleet.ownerToken));
  expect(['reset', 413]).toContain(await post('/api/lysica/media', picture(19 << 20), fleet.apiToken));
  // Without a credential the hub answers before reading anything: headers that announce 25 MiB and no body at all get
  // a 401 at once. (A hub that read first would sit waiting for the body, and this request would time out.)
  const announced = await new Promise<number | 'timeout'>((resolve) => {
    const req = http.request(`${fleet.url}/api/lysica/media`, { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': String(25 << 20) } });
    const timer = setTimeout(() => { req.destroy(); resolve('timeout'); }, 3000);
    req.on('response', (res) => { clearTimeout(timer); res.resume(); req.destroy(); resolve(res.statusCode ?? 0); });
    req.on('error', () => undefined);
    req.flushHeaders();
  });
  expect(announced).toBe(401);
  // And none of this hurt the hub.
  expect((await fleet.api('GET', '/api/lysica')).status).toBe(200);
});

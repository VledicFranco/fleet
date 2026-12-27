// A session's browser, end to end (W-1, W-2, ADR-040), with the real things but Claude Code: a session started with
// nothing chosen has a browser of its own, which fake-claude opens as Claude Code does (`browse <url>`: the real
// `@playwright/mcp` of its MCP config, a real browser without a window); its page and the map say where it is; the owner
// watches the picture, takes it over (the session's own browser tools wait meanwhile), clicks and types in it, and hands
// it back; a second session works in the same browser; and the supervisor reads the page as text and may not hold it.
// The pages the sessions visit are this file's own, on 127.0.0.1: nothing leaves the computer.
import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { SessionInfo } from '@fleet/protocol';
import { alive, Fleet } from '../src/harness.ts';
import { login, openSession, picture } from '../src/ui.ts';

// What the sessions visit. `/`: a blue page with a yellow button in its middle, which leads to `/pressed`: a text field over
// the whole page. Colours no blank picture has, and a place for the pointer that no layout moves.
const PAGES: Record<string, string> = {
  '/': `<!doctype html><title>Fleet e2e start</title><body style="margin:0;background:#1478dc">
<button style="position:fixed;left:25vw;top:25vh;width:50vw;height:50vh;background:#ffcc00;border:0;font-size:40px" onclick="location.href='/pressed'">Press here</button>`,
  '/pressed': `<!doctype html><title>Pressed</title><body style="margin:0"><h1>It was pressed</h1>
<input aria-label="box" style="position:fixed;left:0;top:20vh;width:100vw;height:80vh;font-size:40px">`,
  '/second': '<!doctype html><title>Second</title><h1>The second page</h1>',
  '/guest': '<!doctype html><title>Guest page</title><h1>The guest was here</h1>',
};

interface Looked { open: boolean; url?: string; title?: string; text?: string; tabs?: number }

let fleet: Fleet;
let site: http.Server;
let at = '';
/** The session with a browser of its own, and the one started into it. */
let host: SessionInfo, guest: SessionInfo;

test.beforeAll(async () => {
  site = http.createServer((q, a) => {
    const page = PAGES[q.url ?? ''];
    a.writeHead(page ? 200 : 404, { 'content-type': 'text/html' }).end(page ?? '<!doctype html><title>Not there</title>');
  });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  at = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  fleet = await Fleet.start({ nodes: ['alpha'] });
  await fleet.loggedInAccount('alpha', 'main');
});
test.afterAll(async () => {
  await fleet?.stop();
  site?.close();
  site?.closeAllConnections();
});
test.describe.configure({ mode: 'serial' });

const look = (id: string, actor: 'human' | 'supervisor' = 'human') => fleet.api<Looked & { error?: string }>('GET', `/api/sessions/${id}/browser`, undefined, actor);
const browsing = async (id: string) => (await fleet.state()).sessions.find((s) => s.id === id)?.browsing ?? null;

/** Starts a session from the New session dialog as the owner does, `choose` being what they pick there for its browser, and lets it into its folder. */
async function startFromDialog(page: Page, name: string, choose: (ns: ReturnType<Page['getByTestId']>) => Promise<void> = async () => undefined): Promise<SessionInfo> {
  await page.getByTestId('new-session').click();
  const ns = page.getByTestId('new-session-dialog');
  await ns.getByTestId('ns-name').fill(name);
  await choose(ns);
  await ns.getByTestId('ns-submit').click();
  await expect(page.getByTestId('session-name')).toHaveText(name);
  const ready = (s: SessionInfo) => s.name === name && (s.gate === 'trust' || s.state === 'idle');
  const id = (await fleet.waitFor((st) => st.sessions.some(ready), 60_000, `${name} at its folder's question`)).sessions.find(ready)!.id;
  if ((await fleet.session(name)).gate === 'trust') await fleet.ok('POST', `/api/sessions/${id}/trust`);
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === id && s.state === 'idle'), 60_000, `${name} idle`);
  return fleet.session(name);
}

/** Tells a session to open a page, as a prompt of the owner's. */
const browse = (id: string, where: string) => fleet.typeLine(id, `browse ${at}${where}`);

/** The colour of the picture at a place of it (shares of its width and height), as the canvas holds it: the test page's blue or yellow (a JPEG's, so nearly), else its numbers. */
const colourAt = (page: Page, x: number, y: number) => page.getByTestId('view-canvas').evaluate((c: HTMLCanvasElement, p) => {
  const [r, g, b, a] = c.getContext('2d')!.getImageData(Math.floor(c.width * p.x), Math.floor(c.height * p.y), 1, 1).data;
  const near = (to: number[]) => a === 255 && [r, g, b].every((v, i) => Math.abs(v - to[i]) <= 40);
  return near([0x14, 0x78, 0xdc]) ? 'blue' : near([0xff, 0xcc, 0x00]) ? 'yellow' : `rgba(${r}, ${g}, ${b}, ${a})`;
}, { x, y });

/** A click of the owner's at a place of the picture. */
async function clickAt(page: Page, x: number, y: number): Promise<void> {
  const box = (await page.getByTestId('view-canvas').boundingBox())!;
  await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
}

test('W-1 AC-1: a session started with nothing chosen for its browser has one of its own, without a window, and opens a page in it', async ({ page }) => {
  await login(page, fleet);
  host = await startFromDialog(page, 'surfer');
  expect(host.browser).toEqual({ profile: null });
  expect(host.browsing ?? null, 'no browser runs before the session needs one').toBeNull();
  // The `playwright` server of its MCP config: isolated, headless, bound to the session's name so that the node finds it.
  const entry = (JSON.parse(fs.readFileSync(path.join(fleet.nodes.get('alpha')!.dataDir, 'sessions', host.id, 'mcp.json'), 'utf8')) as { mcpServers: Record<string, { args: string[]; env?: Record<string, string> }> }).mcpServers.playwright;
  expect(entry.args).toEqual(expect.arrayContaining(['--isolated', '--headless', '--bind']));
  expect(entry.args[entry.args.indexOf('--bind') + 1]).toContain(host.id);
  expect(entry.args.join(' '), 'no debugging port, and the page as text').not.toMatch(/--(remote-debugging-port|cdp-endpoint|caps)/);
  expect(entry.env?.PWTEST_SERVER_REGISTRY, 'where its browser is found: a folder of this session').toContain(host.id);
  // A browser nobody opened yet asks no room on the page: its chip comes with its first page.
  await expect(page.getByTestId('session-browser')).toHaveCount(0);

  await browse(host.id, '/');
  await fleet.shows(host.id, `Opened ${at}/`);
  await expect.poll(() => browsing(host.id), { message: 'the map is told the site, never more of the address' }).toEqual({ site: '127.0.0.1', held: false });
});

test('W-2 AC-1: the session\'s page says where its browser is and shows it live, and so does the map', async ({ page }) => {
  await openSession(page, fleet, host.id);
  await expect(page.getByTestId('session-browser')).toHaveAttribute('data-site', '127.0.0.1');
  const chip = page.getByTestId('browser-chip');
  await expect(chip).toHaveClass(/live/);
  await expect(chip).toContainText('127.0.0.1');
  await expect(page.getByTestId('browser-view'), 'nothing is watched before the owner asks').toHaveCount(0);
  await chip.click();
  const view = page.getByTestId('browser-view');
  await expect(view).toHaveAttribute('data-phase', 'live');
  await expect(view.getByTestId('view-address')).toHaveText('127.0.0.1');
  await expect(view.getByTestId('view-title')).toHaveText('Fleet e2e start');
  // The picture is the page's: blue at its corner, the yellow button in its middle. A canvas nothing was drawn on is neither.
  await expect.poll(() => colourAt(page, 0.05, 0.05), { message: 'the page\'s ground, top left' }).toBe('blue');
  await expect.poll(() => colourAt(page, 0.5, 0.4), { message: 'its button, in the middle' }).toBe('yellow');
  await picture(page, 'browser-01-live.png');

  // The map: the session's card says the site, and its mark leads to the picture.
  await page.goto(fleet.url);
  const card = page.getByTestId('session-card-surfer');
  await expect(card.getByTestId('browsing')).toHaveText('browsing 127.0.0.1');
  await card.getByTestId('browsing-mark').click();
  await expect(page.getByTestId('browser-view')).toHaveAttribute('data-phase', 'live');
});

test('W-2 AC-3: the owner takes the browser over, clicks and types in the page while the session\'s own browser tools wait, and hands it back; closing the view hands it back too', async ({ page }) => {
  await openSession(page, fleet, host.id);
  const view = page.getByTestId('browser-view');
  if (!await view.count()) await page.getByTestId('browser-chip').click();
  await expect(view).toHaveAttribute('data-phase', 'live');
  // Only the session has been in this browser so far: the supervisor reads its page as text (ADR-040 §7).
  const hers = await look(host.id, 'supervisor');
  expect([hers.status, hers.data.open, hers.data.url]).toEqual([200, true, `${at}/`]);
  // Before the hold the owner's hand moves nothing (ADR-040, «Wrong if»).
  await clickAt(page, 0.5, 0.5);
  await view.getByTestId('view-take-over').click();
  await expect(view).toHaveAttribute('data-phase', 'held');
  await expect(view.getByTestId('view-driving'), 'who waits meanwhile').toContainText('surfer');
  // From now on the browser says that the owner has had their hands in it, for as long as it is open.
  await expect.poll(() => browsing(host.id)).toEqual({ site: '127.0.0.1', held: true, touched: true });
  expect((await look(host.id)).data.url, 'the click before the hold did nothing').toBe(`${at}/`);

  // A click on the button, in the picture: the page goes where the button leads.
  await clickAt(page, 0.5, 0.5);
  await expect.poll(async () => (await look(host.id)).data.url, { message: 'the click arrived in the page' }).toBe(`${at}/pressed`);
  // Keys: into the field, which the next click puts the caret in, once the page that holds it is drawn.
  await expect.poll(async () => (await look(host.id)).data.text ?? '', { message: 'the field is there' }).toContain('textbox "box"');
  await clickAt(page, 0.5, 0.6);
  await page.keyboard.type('hola');
  await expect.poll(async () => (await look(host.id)).data.text, { message: 'what was typed stands in the field' }).toMatch(/textbox "box".*: hola/);

  // Meanwhile the session is told to go elsewhere: its tool waits at the hold.
  await browse(host.id, '/second');
  await fleet.shows(host.id, `browser_navigate (MCP)(url: "${at}/second")`);
  await page.waitForTimeout(2000); // what must not happen: the session's tool running while the owner holds its browser
  expect((await look(host.id)).data.url, 'the page stays the owner\'s').toBe(`${at}/pressed`);
  expect((await fleet.session('surfer')).state, 'and the session is at work, not ended').not.toBe('idle');

  // Handed back: the tool that waited runs.
  await view.getByTestId('view-hand-back').click();
  await fleet.shows(host.id, `Opened ${at}/second`);
  await expect(view).toHaveAttribute('data-phase', 'live');
  await expect(view.getByTestId('view-title')).toHaveText('Second');
  await expect(view.getByTestId('view-address')).toHaveText('127.0.0.1/second');
  await expect.poll(() => browsing(host.id)).toEqual({ site: '127.0.0.1', held: false, touched: true });

  // Taken again and the view closed: the page hands it back as it closes.
  await view.getByTestId('view-take-over').click();
  await expect.poll(() => browsing(host.id)).toEqual({ site: '127.0.0.1', held: true, touched: true });
  await view.getByTestId('view-close').click();
  await expect(view).toHaveCount(0);
  await expect.poll(() => browsing(host.id), { message: 'closing the view hands the browser back' }).toEqual({ site: '127.0.0.1', held: false, touched: true });
  const kinds = (await fleet.ok<{ events: Array<{ kind: string; data?: unknown }> }>('GET', '/api/audit?limit=500')).events.filter((e) => e.kind === 'audit.browser.hold');
  expect(kinds.length, 'each hold and each handing back is on record').toBeGreaterThanOrEqual(3);
});

test('ADR-040 §6: a session started as Shared works in the first one\'s browser, in the same tabs, and the map says whose browser it is in', async ({ page }) => {
  await login(page, fleet);
  guest = await startFromDialog(page, 'helper', async (ns) => {
    await ns.getByTestId('ns-browser-shared').click();
    await ns.getByTestId('ns-browser-hosts').getByTestId('ns-browser-join-surfer').click();
    await expect(ns.getByTestId('ns-browser-hint')).toContainText('It works in surfer\'s browser');
  });
  expect(guest.browser).toEqual({ profile: null, join: host.id });
  await browse(guest.id, '/guest');
  await fleet.shows(guest.id, `Opened ${at}/guest`);
  // The first session's browser shows what the second did: one browser, the same tab.
  await expect.poll(async () => { const l = (await look(host.id)).data; return [l.url, l.title, l.tabs]; }).toEqual([`${at}/guest`, 'Guest page', 1]);
  await openSession(page, fleet, host.id);
  if (!await page.getByTestId('browser-view').count()) await page.getByTestId('browser-chip').click();
  await expect(page.getByTestId('view-title')).toHaveText('Guest page');
  // The second session's own page watches that same browser.
  await openSession(page, fleet, guest.id);
  await expect(page.getByTestId('view-title')).toContainText('Guest page');
  await expect(page.getByTestId('browser-view')).toHaveAttribute('data-phase', 'live');
  await page.goto(fleet.url);
  await expect(page.getByTestId('session-card-helper').getByTestId('browsing')).toHaveText('in surfer\'s browser');
  await expect(page.getByTestId('session-card-surfer').getByTestId('browsing')).toHaveText('browsing 127.0.0.1');
});

test('ADR-040 §7: a session\'s page is read as text; the supervisor no longer reads a browser the owner has had their hands in, through a session that joined it either, may not take one over, and is told nothing of the page elsewhere', async () => {
  const seen = await look(host.id);
  expect(seen.status).toBe(200);
  expect([seen.data.open, seen.data.url, seen.data.title, seen.data.tabs]).toEqual([true, `${at}/guest`, 'Guest page', 1]);
  expect(seen.data.text).toContain('heading "The guest was here"');
  // She read it before the owner took it over (above); since then it may hold a login of theirs.
  for (const id of [host.id, guest.id]) {
    const hers = await look(id, 'supervisor');
    expect([hers.status, hers.data.error], id).toEqual([403, 'the owner has had their hands in this browser, so it may hold a login of theirs: only the owner reads what it shows']);
  }
  for (const on of [true, false]) expect((await fleet.api('POST', `/api/sessions/${host.id}/browser/hold`, { on }, 'supervisor')).status, `the supervisor's hold (${on})`).toBe(403);
  expect(await browsing(host.id)).toEqual({ site: '127.0.0.1', held: false, touched: true });
  // What a page wrote (its title, its words) is in the answer to that read alone: not in the state the supervisor reads, nor in the audit.
  // (The addresses are there, as the sessions' own words: the prompts that named them and the calls that went there.)
  const told = JSON.stringify([await fleet.api('GET', '/api/fleet', undefined, 'supervisor'), await fleet.ok('GET', '/api/audit?limit=500')]);
  for (const words of ['Guest page', 'Fleet e2e start', 'The guest was here', 'The second page', 'It was pressed']) expect(told, words).not.toContain(words);
});

test('W-1 AC-1: stopping the session ends its browser, and the session that worked in it says so', async () => {
  // On Linux the browser's processes are known from the node's own: every one of them must end with the session.
  const tree = (): number[] => {
    const rows = execFileSync('ps', ['-A', '-o', 'pid=,ppid=']).toString().split('\n').map((l) => l.trim().split(/\s+/).map(Number)).filter((r) => r.length === 2);
    const under = new Set([host.pid!]);
    for (let grew = true; grew;) { grew = false; for (const [pid, ppid] of rows) if (under.has(ppid) && !under.has(pid)) { under.add(pid); grew = true; } }
    under.delete(host.pid!);
    return [...under];
  };
  const started = process.platform === 'linux' ? tree() : [];
  if (process.platform !== 'linux') test.info().annotations.push({ type: 'skipped', description: 'that the browser\'s processes end is read from ps (Linux)' });
  else expect(started.length, 'the session\'s claude started its browser').toBeGreaterThanOrEqual(2);
  await fleet.ok('DELETE', `/api/sessions/${host.id}`);
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === host.id && s.state === 'exited'), 60_000, 'surfer exited');
  await expect.poll(async () => [await browsing(host.id), await browsing(guest.id)], { message: 'no browser for either' }).toEqual([null, null]);
  await expect.poll(() => started.filter(alive), { message: 'what the session started' }).toEqual([]);
  expect((await look(guest.id)).data.open, 'the browser the helper worked in is gone').toBe(false);
});

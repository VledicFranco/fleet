// A session's browser, end to end (W-1, W-2, ADR-040), with the real things but Claude Code: a session started with
// nothing chosen has a browser of its own, which fake-claude opens as Claude Code does (`browse <url>`: the real
// `@playwright/mcp` of its MCP config, a real browser without a window); its page and the map say where it is; the owner
// watches the picture, takes it over (the session's own browser tools wait meanwhile), clicks and types in it, and hands
// it back; on a phone two fingers make the picture large enough to read and to aim at; a second session works in the same browser; the supervisor reads the page as text and may not hold it; and the commander has a browser of her own, which her page shows.
// The pages the sessions visit are this file's own, on 127.0.0.1: nothing leaves the computer.
import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { SessionInfo } from '@fleet/protocol';
import { alive, Fleet } from '../src/harness.ts';
import { login, openPanel, openSession, picture } from '../src/ui.ts';

// What the sessions visit. `/`: a blue page with a yellow button in its middle, which leads to `/pressed`: a text field over
// the whole page. Colours no blank picture has, and a place for the pointer that no layout moves.
const PAGES: Record<string, string> = {
  '/': `<!doctype html><title>Fleet e2e start</title><body style="margin:0;background:#1478dc">
<button style="position:fixed;left:25vw;top:25vh;width:50vw;height:50vh;background:#ffcc00;border:0;font-size:40px" onclick="location.href='/pressed'">Press here</button>`,
  '/pressed': `<!doctype html><title>Pressed</title><body style="margin:0"><h1>It was pressed</h1>
<input aria-label="box" style="position:fixed;left:0;top:20vh;width:100vw;height:80vh;font-size:40px">`,
  '/second': '<!doctype html><title>Second</title><h1>The second page</h1>',
  '/guest': '<!doctype html><title>Guest page</title><h1>The guest was here</h1>',
  '/untitled': '<!doctype html><h1>A page that says no title</h1>',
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

/** Where the picture's place is under the top of its view, and how large: what must not change as the bar over it does, however the page is scrolled. */
async function placeIn(view: ReturnType<Page['getByTestId']>): Promise<{ left: number; under: number; width: number; height: number }> {
  const [v, p] = [(await view.boundingBox())!, (await view.getByTestId('view-place').boundingBox())!];
  return { left: p.x - v.x, under: p.y - v.y, width: p.width, height: p.height };
}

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
  // Where the bar has the room, the button that brings a second agent into this browser says so in full.
  await expect(view.getByTestId('view-add-agent')).toHaveText('Add an agent', { useInnerText: true });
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
  const own = await placeIn(view);
  await view.getByTestId('view-take-over').click();
  await expect(view).toHaveAttribute('data-phase', 'held');
  await expect(view.getByTestId('view-driving'), 'who waits meanwhile').toContainText('surfer');
  expect(await placeIn(view), 'the picture is where it was under its bar: a click aimed before the hold lands where it was aimed').toEqual(own);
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
  expect(await placeIn(view), 'nor did it move as it was handed back').toEqual(own);
  // Nor for a page that has no title: its line stays, as high with nothing to say.
  await browse(host.id, '/untitled');
  await expect(view.getByTestId('view-address')).toHaveText('127.0.0.1/untitled');
  await expect(view.getByTestId('view-title')).toHaveText('');
  expect(await placeIn(view), 'nor with a page that has no title').toEqual(own);

  // Taken again and the view closed: the page hands it back as it closes.
  await view.getByTestId('view-take-over').click();
  await expect.poll(() => browsing(host.id)).toEqual({ site: '127.0.0.1', held: true, touched: true });
  await view.getByTestId('view-close').click();
  await expect(view).toHaveCount(0);
  await expect.poll(() => browsing(host.id), { message: 'closing the view hands the browser back' }).toEqual({ site: '127.0.0.1', held: false, touched: true });
  const kinds = (await fleet.ok<{ events: Array<{ kind: string; data?: unknown }> }>('GET', '/api/audit?limit=500')).events.filter((e) => e.kind === 'audit.browser.hold');
  expect(kinds.length, 'each hold and each handing back is on record').toBeGreaterThanOrEqual(3);
});

test('W-2 AC-3: on the smallest phone a finger up the picture scrolls Fleet\'s page, two fingers make the picture larger in its place, which cuts it, a tap in the larger picture presses what is under the finger, and nothing under the bar moves as it is taken over', async ({ browser }) => {
  // The first page again, its yellow button in the middle: the session goes there itself.
  await browse(host.id, '/');
  await expect.poll(async () => (await look(host.id)).data.url, { message: 'the session is at the first page again' }).toBe(`${at}/`);
  await fleet.waitFor((st) => st.sessions.some((s) => s.id === host.id && s.state === 'idle'), 60_000, 'surfer idle');
  // The smallest phone the page's rules hold themselves to: 320 by 568, a finger for a pointer.
  const phone = await browser.newContext({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await phone.newPage();
  try {
    await openSession(page, fleet, host.id);
    // A panel takes no tap as it arrives. Playwright would try again and scroll the page between its tries (seen on a
    // calm computer: the page stood 174 px further down in 7 runs of 8): the journey waits for the panel instead.
    await expect(page.locator('.arriving')).toHaveCount(0);
    await page.getByTestId('view-browser').tap();
    const view = page.getByTestId('browser-view'), canvas = page.getByTestId('view-canvas'), place = page.getByTestId('view-place');
    await expect(view).toHaveAttribute('data-phase', 'live');
    await expect.poll(() => colourAt(page, 0.5, 0.4), { message: 'the button, in the middle of the picture' }).toBe('yellow');
    // ADR-040 §6 on a phone: the button that brings a second agent into this browser keeps a word (a plus alone, beside a page's
    // address, says «new tab»), and the buttons stay on the bar's first line for it, beside the mark of its state, which is always
    // there: under it the bar would be higher looking than driving. One look at all of it (a page moves between two looks).
    await expect(view.getByTestId('view-add-agent')).toHaveText('Agent', { useInnerText: true });
    const line = await view.evaluate((v) => {
      const box = (s: string) => v.querySelector(s)!.getBoundingClientRect(), mid = (b: DOMRect) => b.top + b.height / 2;
      const [mark, add, bar] = [box('.bv-state'), box('[data-testid="view-add-agent"]'), box('.bv-bar')];
      return { beside: Math.abs(mid(add) - mid(mark)) < 1, inside: add.right <= bar.right + 0.5 };
    });
    expect(line, 'beside the mark of its state, and inside the bar').toEqual({ beside: true, inside: true });
    const screen = await phone.newCDPSession(page);
    /** The fingers that are down, as the screen is told of them: none ends the touch. */
    const fingers = (down: Array<[number, number]>, first = false) => screen.send('Input.dispatchTouchEvent', { type: down.length === 0 ? 'touchEnd' : first ? 'touchStart' : 'touchMove', touchPoints: down.map(([x, y], id) => ({ x, y, id })) });
    const box = async (of = canvas) => (await of.boundingBox())!;
    /** The whole view in the middle of the screen, clear of the panel's bar: what a finger is to touch is in sight, wherever the page was scrolled to. */
    const inSight = () => view.evaluate((v) => v.scrollIntoView({ block: 'center' }));
    const stands = () => placeIn(view);
    /** What is under a spot of the screen. */
    const under = (x: number, y: number) => page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.getAttribute('data-testid') ?? null, [x, y]);
    /** How far the page that holds the picture is scrolled; -1 where nothing around it scrolls. */
    const scrolled = () => canvas.evaluate((c) => {
      for (let e = c.parentElement; e; e = e.parentElement) if (e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY)) return e.scrollTop;
      return -1;
    });

    // Its own size: a finger that goes up the picture scrolls Fleet's page, as anywhere on it.
    await inSight();
    const from = await scrolled();
    expect(from, 'a session\'s page is longer than a phone').toBeGreaterThanOrEqual(0);
    let b = await box();
    expect(await under(b.x + b.width / 2, b.y + b.height - 20), 'the finger starts on the picture').toBe('view-canvas');
    await fingers([[b.x + b.width / 2, b.y + b.height - 20]], true);
    for (let i = 1; i <= 6; i++) await fingers([[b.x + b.width / 2, b.y + b.height - 20 - i * 20]]);
    await fingers([]);
    await expect.poll(scrolled, { message: 'the page went up with the finger' }).toBeGreaterThan(from);
    await expect(canvas, 'and the picture stayed its own size').not.toHaveAttribute('style', /scale/);

    // Two fingers, 80 px apart to 200: two and a half times as large around their middle, cut by its place, which stays where it is.
    await inSight();
    b = await box();
    const own = await stands();
    const [mx, my] = [b.x + b.width / 2, b.y + b.height / 2];
    expect([await under(mx - 40, my), await under(mx + 40, my)], 'both fingers start on the picture').toEqual(['view-canvas', 'view-canvas']);
    await fingers([[mx - 40, my], [mx + 40, my]], true);
    for (let i = 1; i <= 6; i++) await fingers([[mx - 40 - i * 10, my], [mx + 40 + i * 10, my]]);
    await fingers([]);
    await expect.poll(async () => (await box()).width / own.width, { message: 'how many times as wide the picture is drawn' }).toBeCloseTo(2.5, 1);
    await expect(page.getByTestId('view-zoom')).toHaveText('Fit');
    expect(await stands(), 'its place is where it was').toEqual(own);
    const over = await box(place);
    expect(await under(over.x + over.width / 2, over.y - 6), 'nothing of the larger picture lies over the bar').not.toBe('view-canvas');
    await picture(page, 'browser-03-phone-larger.png');

    // One finger moves the larger picture, quickly and lifted in motion. The page takes those moves for itself: the
    // browser would follow them with a fling of its own, and the tap after it would press nothing (seen in Chromium on
    // Windows: «Take over» tapped 200 ms after such a drag was no click, on a page of two elements as well; 1.5 s after
    // it was one). This browser, in the container, clicks either way: what holds here is that the page takes the moves.
    await inSight();
    await page.evaluate(() => {
      const kept: boolean[] = [];
      (window as unknown as { moves: boolean[] }).moves = kept;
      window.addEventListener('touchmove', (e) => kept.push(e.defaultPrevented));
    });
    b = await box(place);
    const before = await canvas.getAttribute('style');
    await fingers([[b.x + b.width / 2, b.y + b.height / 2 + 30]], true);
    for (let i = 1; i <= 4; i++) await fingers([[b.x + b.width / 2, b.y + b.height / 2 + 30 - i * 15]]);
    await fingers([]);
    await expect(canvas, 'the picture went with the finger').not.toHaveAttribute('style', before ?? '');
    const moves = await page.evaluate(() => (window as unknown as { moves: boolean[] }).moves);
    expect(moves.length, 'the finger\'s moves reached the page').toBeGreaterThan(0);
    expect(moves.every(Boolean), 'and the page took each for itself').toBe(true);

    // Taken over, at once: the bar says who waits, whole, in as many lines as before, and the picture is where it was
    // under it, on a page that did not scroll by itself.
    const moved = await stands(), down = await scrolled();
    await view.getByTestId('view-take-over').tap();
    await expect(view).toHaveAttribute('data-phase', 'held');
    const says = view.getByTestId('view-driving');
    await expect(says).toHaveText('You are driving. surfer waits.');
    expect(await says.evaluate((e) => e.scrollWidth <= e.clientWidth), 'none of it is cut').toBe(true);
    expect([await stands(), await scrolled()], 'nothing under the bar moved, nor the page').toEqual([own, down]);
    expect(moved, 'nor had it as the picture was moved').toEqual(own);
    // The hub lets the owner's hand through once the browser's computer says it is held: a tap before that would be dropped.
    await expect.poll(() => browsing(host.id), { message: 'the browser is held' }).toEqual({ site: '127.0.0.1', held: true, touched: true });
    // All that is in sight of the larger picture is the button: its corner too, which at its own size is the page's blue ground.
    await inSight();
    const corner = await box(place);
    expect(await under(corner.x + 12, corner.y + 12), 'the finger lands on the picture').toBe('view-canvas');
    await page.touchscreen.tap(corner.x + 12, corner.y + 12);
    await expect.poll(async () => (await look(host.id)).data.url, { message: 'the tap pressed what was under the finger' }).toBe(`${at}/pressed`);

    // «Fit»: the whole page again, in the same place.
    await page.getByTestId('view-zoom').tap();
    await expect.poll(async () => Math.round((await box()).width), { message: 'the picture is as wide as its place again' }).toBe(Math.round(own.width));
    await view.getByTestId('view-hand-back').tap();
    await expect.poll(() => browsing(host.id)).toEqual({ site: '127.0.0.1', held: false, touched: true });
    expect(await stands(), 'nor as it is handed back').toEqual(own);

    // A site with a long name: on a phone the address has a line of its own, and of it the site gives way last. It is
    // whole while the rest of the address is cut (seen before: from 33 letters the site was cut with the rest still on show).
    const long = `a-site-with-a-rather-long.localhost`;
    await fleet.typeLine(host.id, `browse http://${long}:${new URL(at).port}/a/long/way/into/the/site/and/further/still`);
    const where = view.getByTestId('view-address');
    await expect(where.locator('b')).toHaveText(long);
    expect(await where.locator('b').evaluate((e) => e.scrollWidth <= e.clientWidth), 'the site is whole').toBe(true);
    expect(await where.locator('span').evaluate((e) => e.scrollWidth > e.clientWidth), 'and the rest of the address is what is cut').toBe(true);
    // A site longer than its line: its last 40 letters are what is said (words.ts), and what of those the line cannot hold
    // is cut where the line ends, so the bar is no wider for it.
    const longer = `a-site-with-a-name-about-as-long-as-one-part-of-a-name-may-be.localhost`;
    await fleet.typeLine(host.id, `browse http://${longer}:${new URL(at).port}/`);
    await expect(where.locator('b')).toHaveText(`…${longer.slice(-39)}`);
    expect(await where.locator('b').evaluate((e) => e.scrollWidth > e.clientWidth), 'it is cut').toBe(true);
    expect(await where.evaluate((e) => e.scrollWidth <= e.clientWidth), 'at the end of its line').toBe(true);
  } finally { await phone.close(); }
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

test('ADR-040 §1: the commander has a browser of her own, and her page says where she is and shows it live behind one button', async ({ page, browser }) => {
  const her = await fleet.readyLysica();
  expect(her.browser, 'as every session started with nothing chosen').toEqual({ profile: null });
  await browse(her.id, '/');
  await fleet.shows(her.id, `Opened ${at}/`);
  await expect.poll(() => browsing(her.id), { message: 'the map is told where she is' }).toEqual({ site: '127.0.0.1', held: false });
  await login(page, fleet);
  await openPanel(page, 'lysica');
  // One button on her side of the conversation (ADR-039), which says the site: it asks no room before her first page.
  await page.getByTestId('lys-tab-her').click();
  const button = page.getByTestId('her-browser');
  await expect(button).toHaveText('127.0.0.1');
  await expect(page.getByTestId('her-browser-view')).toHaveCount(0);
  await button.click();
  // Behind it, all the view can do: the live picture of her tab (the test page's yellow button in its middle), its address and title.
  const view = page.getByTestId('her-browser-view').getByTestId('browser-view');
  await expect(view).toHaveAttribute('data-phase', 'live');
  await expect(view.getByTestId('view-title')).toHaveText('Fleet e2e start');
  await expect.poll(() => colourAt(page, 0.5, 0.4), { message: 'her page, as she sees it' }).toBe('yellow');
  await picture(page, 'browser-06-her-own.png');
  // Hers to take over, as any: in a dialog nothing stands beside the buttons of a hold, and the picture is where it was all the same.
  // (Measured once the dialog has grown into its place, which is when its animation has ended, not when its «arriving» mark
  // goes: a timer takes the mark, frames drawn move the animation. Seen: 2.5% smaller in its first frame, and once still so
  // with the mark gone.)
  const dialog = page.getByTestId('her-browser-view');
  await dialog.evaluate((d) => Promise.all(d.getAnimations().map((a) => a.finished)));
  await expect(dialog).not.toHaveClass(/arriving/);
  const own = await placeIn(view);
  await view.getByTestId('view-take-over').click();
  await expect(view).toHaveAttribute('data-phase', 'held');
  expect(await placeIn(view), 'nothing under the bar moved').toEqual(own);
  await view.getByTestId('view-hand-back').click();
  await expect(view).toHaveAttribute('data-phase', 'live');
  await expect.poll(() => browsing(her.id)).toEqual({ site: '127.0.0.1', held: false, touched: true });
  expect(await placeIn(view), 'nor as it was handed back').toEqual(own);

  // One dialog at a time: one opened from the view (a session to start in her browser) takes its place. As that one closes
  // her page is there and in reach, and her button brings the view back.
  await view.getByTestId('view-add-agent').click();
  await expect(page.getByTestId('new-session-dialog')).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('new-session-dialog')).toHaveCount(0);
  await button.click();
  await expect(view).toHaveAttribute('data-phase', 'live');

  // An open dialog first (UX rule 1): Escape closes her browser, and not her page under it with it.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  // What must not happen: her page closing a moment after the dialog (seen: it did, 6 to 57 ms after the key, by a step
  // back that lands late, so a look at once still found the button).
  await page.waitForTimeout(1500);
  await expect(page).toHaveURL(/#\/lysica$/);
  await expect(button).toHaveText('127.0.0.1');
  // Back does the same: the dialog has an entry of the history of its own.
  await button.click();
  await expect(view).toHaveAttribute('data-phase', 'live');
  await page.evaluate(() => history.back());
  await expect(dialog).toHaveCount(0);
  await page.waitForTimeout(1500); // as above
  await expect(page).toHaveURL(/#\/lysica$/);
  await expect(button).toHaveText('127.0.0.1');

  // On the smallest phone her dialog is the narrowest place the bar stands in, and it is as high driving as looking there too
  // (UX.md): the picture stands where it stood as she is taken over. (Seen, in this container's wide letters: the line with back,
  // forward, again and «Hand back» 1 px too long, the bar in two lines, the picture 48 px lower under the finger that took over.)
  const phone = await browser.newContext({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const small = await phone.newPage();
  try {
    await login(small, fleet);
    await small.goto(`${fleet.url}/#/lysica`);
    await small.getByTestId('lys-tab-her').tap();
    await small.getByTestId('her-browser').tap();
    const hers = small.getByTestId('her-browser-view'), its = hers.getByTestId('browser-view');
    await expect(its).toHaveAttribute('data-phase', 'live');
    await hers.evaluate((d) => Promise.all(d.getAnimations().map((a) => a.finished))); // as above: its place is measured once it has grown into it
    await expect(hers).not.toHaveClass(/arriving/);
    await expect(its.getByTestId('view-add-agent')).toHaveText('Agent', { useInnerText: true });
    // Her page is drawn: until its first picture the place has a shape of its own, and would be measured 16 px higher than it stays.
    await expect.poll(() => colourAt(small, 0.5, 0.4), { message: 'her page, drawn at its own shape' }).toBe('yellow');
    const stood = await placeIn(its);
    await its.getByTestId('view-take-over').tap();
    await expect(its).toHaveAttribute('data-phase', 'held');
    expect(await placeIn(its), 'the picture stands where it stood').toEqual(stood);
    await its.getByTestId('view-hand-back').tap();
    await expect(its).toHaveAttribute('data-phase', 'live');
    expect(await placeIn(its), 'and as she has it back').toEqual(stood);
    // The hub's word that she has it back, not the page's wish: a hold left behind would last its three minutes.
    await expect.poll(() => browsing(her.id)).toEqual({ site: '127.0.0.1', held: false, touched: true });
  } finally { await phone.close(); }
});

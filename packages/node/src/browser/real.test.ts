// The whole way with the real things (W-1, W-2, ADR-040): `@playwright/mcp` started from the entry the node writes, a
// real browser without a window, and the node beside it through Playwright's own client. Bound, found, attached,
// pictured, held, moved by the owner's hand, read as text, and joined by a second session's server, which finds it
// through its own folder, written by the node, again after the browser was closed and opened. One browser at a time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { decodeViewFrame, type SessionInfo, type ViewState } from '@fleet/protocol';
import { SessionBrowsers } from './browsers.ts';
import { startMcp, testBrowser, until, type Mcp } from './mcp.testkit.ts';
import { bindName } from './registry.ts';
import { OWN_DIR, ownFile, removeOwnFiles } from './own-files.ts';
import { browserServer } from './server.ts';

const PAGE = `<!doctype html><title>Fleet test page</title><body style="margin:0">
<button style="position:fixed;inset:0;width:100vw;height:100vh" onclick="document.title='clicked';document.body.innerHTML='<h1>Clicked</h1><input id=i aria-label=box>';const i=document.getElementById('i');i.onkeydown=(e)=>{if(e.key==='Enter')document.title='entered'};i.focus()">Press here</button>`;

test('W-2 AC-3, ADR-040 §6: a real session browser is found by its name, shown, held and moved by the owner\'s hand, read as text, and worked in by a second session; closing ends it for both', { timeout: 150_000 }, async () => {
  const browser = testBrowser();
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-real-browser-')));
  const site = http.createServer((q, a) => { a.writeHead(200, { 'content-type': 'text/html' }).end(q.url === '/second' ? '<title>Second</title><h1>The guest was here</h1>' : PAGE); });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
  const sessions = [
    { info: { id: 'host', name: 'host', role: 'worker', browser: { profile: null } } as SessionInfo, running: true },
    { info: { id: 'guest', name: 'guest', role: 'worker', browser: { profile: null, join: 'host' } } as SessionInfo, running: true },
  ];
  const states: ViewState[] = [], frames: Uint8Array[] = [];
  const b = new SessionBrowsers({ dataDir: dir }, {
    sessions: () => sessions,
    browsing: (id, browsing) => { const s = sessions.find((x) => x.info.id === id)!; s.info = { ...s.info, browsing }; },
    send: (m) => states.push(m),
    link: () => ({ sendBinary: (f) => frames.push(f), buffered: () => 0 }),
  });
  const of = (id: string) => sessions.find((s) => s.info.id === id)!.info.browsing;
  const looks = async (what: string, is: () => boolean | Promise<boolean>) => until(what, async () => { await b.tick(); return is(); });
  let host: Mcp | undefined, guest: Mcp | undefined;
  try {
    // The entries the node writes into each session's MCP config, run as claude runs them.
    const entry = browserServer(dir, 'host', { profile: null }, browser);
    assert.ok(entry.args.includes('--headless') && entry.args.includes(bindName('host')));
    host = await startMcp(entry, dir);
    const joins = browserServer(dir, 'guest', { profile: null, join: 'host' }, browser);
    const guestDir = path.join(dir, 'sessions', 'guest', 'browser');
    assert.equal(joins.env.PWTEST_SERVER_REGISTRY, guestDir, 'the guest looks its host up in a folder of its own');
    guest = await startMcp(joins, dir);
    // No page was opened yet: no browser runs, the node has nothing to attach to, and the guest is told so in the words its charter names.
    await b.tick();
    assert.equal(of('host') ?? null, null);
    const early = await guest.call('browser_snapshot');
    assert.ok(early.error);
    assert.match(early.text, new RegExp(`connect ENOENT ${bindName('host')}`));
    assert.deepEqual(await b.look('host'), { open: false });
    // The session opens a page: its browser starts, and the node finds it.
    assert.equal((await host.call('browser_navigate', { url: `${at}/` })).error, false);
    await looks('the node finds the browser and says its site', () => of('host')?.site === '127.0.0.1');
    assert.deepEqual(of('guest'), { site: '127.0.0.1', held: false }, 'the guest says the same');
    // Watched: pictures of the tab in front, and what it shows.
    b.watch('host');
    await until('a picture', () => frames.length > 0);
    const f = decodeViewFrame(frames[0])!;
    assert.deepEqual([f.sessionId, f.seq, f.jpeg[0], f.jpeg[1]], ['host', 1, 0xff, 0xd8], 'a JPEG');
    assert.ok(f.width > 0 && f.width <= 1280 && f.height > 0 && f.jpeg.length < 1024 * 1024);
    await until('what it shows is said', () => states.some((s) => s.open && s.url === `${at}/` && s.title === 'Fleet test page' && s.tabs === 1));
    // Held: the session's own tools wait, and the owner's hand acts in the page.
    assert.deepEqual(b.hold('host', true), { held: true });
    let waited: object | null | undefined;
    void b.free('guest').then((r) => { waited = r; });
    b.input('host', { k: 'down', x: 0.5, y: 0.5 });
    b.input('host', { k: 'up', x: 0.5, y: 0.5 });
    await looks('the click arrived in the page', async () => (await b.look('host')).title === 'clicked');
    b.input('host', { k: 'text', text: 'hola' });
    b.input('host', { k: 'key', down: true, key: 'Enter' });
    b.input('host', { k: 'key', down: false, key: 'Enter' });
    await looks('the key arrived in the page', async () => (await b.look('host')).title === 'entered');
    const seen = await b.look('guest');
    assert.match(seen.text!, /heading "Clicked"/);
    assert.match(seen.text!, /hola/, 'what was typed stands in the box');
    assert.deepEqual([seen.open, seen.url, seen.tabs, seen.cut], [true, `${at}/`, 1, undefined]);
    assert.equal(waited, undefined, 'the tool still waits');
    assert.deepEqual([of('host')!.held, of('guest')!.held], [true, true]);
    b.hold('host', false);
    await until('the tool that waited runs', () => waited === null);
    // The guest works in the host's tab: the host sees it, and so does the node.
    const there = await guest.call('browser_snapshot');
    assert.equal(there.error, false, there.text);
    assert.match(there.text, /Clicked/);
    assert.equal((await guest.call('browser_navigate', { url: `${at}/second` })).error, false);
    assert.match((await host.call('browser_snapshot')).text, /The guest was here/);
    // The guest may not close the browser: it is the host's, with its tabs and logins. The server refuses the tool (without `--shared-browser-context` it leaves the host on an empty page).
    const closing = await guest.call('browser_close');
    assert.ok(closing.error, closing.text);
    assert.match(closing.text, /shared between clients and cannot be closed/);
    assert.match((await host.call('browser_snapshot')).text, /The guest was here/, 'the host\'s page stands');
    await until('the node follows the tab', () => states.some((s) => s.url === `${at}/second` && s.title === 'Second'));
    assert.ok(frames.length > 1, 'and pictures the page it moved to');
    // The host's browser closes and opens again, under a hostile file in the host's own folder: the guest, never started
    // again, works in the new one, found through the file the node wrote, and loads no code the host's folder names.
    assert.equal((await host.call('browser_close')).error, false);
    await looks('the node says the browser is gone', () => of('host') === null);
    await looks('the guest\'s folder names no browser', () => fs.readdirSync(guestDir).length === 0);
    assert.ok((await guest.call('browser_snapshot')).error, 'no browser: the guest is told so');
    fs.writeFileSync(path.join(dir, 'sessions', 'host', 'browser', 'planted'), JSON.stringify({ title: bindName('host'), endpoint: 'ws://127.0.0.1:1/', playwrightLib: path.join(dir, 'no-such-playwright'), browser: { browserName: 'chromium' } }));
    assert.equal((await host.call('browser_navigate', { url: `${at}/second` })).error, false);
    await looks('the node finds the browser that started again, and tells the guest\'s folder', () => of('guest')?.site === '127.0.0.1' && fs.readdirSync(guestDir).join() === bindName('host'));
    const written = JSON.parse(fs.readFileSync(path.join(guestDir, bindName('host')), 'utf8')) as { endpoint: string; playwrightLib: string };
    assert.ok(!written.endpoint.includes('://') && !written.playwrightLib.includes('no-such-playwright'));
    const again = await guest.call('browser_snapshot');
    assert.equal(again.error, false, again.text);
    assert.match(again.text, /The guest was here/);
    fs.rmSync(path.join(dir, 'sessions', 'host', 'browser', 'planted'), { force: true });
    // The guest leaves: the host works on. The host ends: no browser for either, and the watcher is told.
    await guest.close();
    assert.equal((await host.call('browser_snapshot')).error, false);
    await host.close();
    await looks('the node says the browser is gone', () => of('host') === null && of('guest') === null);
    assert.deepEqual(states.at(-1), { t: 'view.state', sessionId: 'host', open: false });
    assert.deepEqual(fs.readdirSync(path.join(dir, 'sessions', 'host', 'browser')), [], 'its file went with it');
  } finally {
    b.stop();
    await guest?.close().catch(() => undefined);
    await host?.close().catch(() => undefined);
    site.close();
    site.closeAllConnections();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('ADR-040: a real session browser writes the pages it opens into its session\'s working folder, and only those are taken away with a worktree; the node closes it after an hour of nobody, and the session\'s next browser tool opens a new one', { timeout: 150_000 }, async () => {
  const browser = testBrowser();
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-real-idle-')));
  const cwd = path.join(dir, 'work'), own = path.join(cwd, OWN_DIR), reg = path.join(dir, 'sessions', 'host', 'browser');
  fs.mkdirSync(cwd);
  const site = http.createServer((_q, a) => { a.writeHead(200, { 'content-type': 'text/html' }).end('<title>Idle</title><h1>Still here</h1>'); });
  await new Promise<void>((r) => site.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${(site.address() as { port: number }).port}`;
  const sessions = [{ info: { id: 'host', name: 'host', role: 'worker', browser: { profile: null } } as SessionInfo, running: true }];
  let now = Date.now();
  const b = new SessionBrowsers({ dataDir: dir, now: () => now }, {
    sessions: () => sessions,
    browsing: (id, browsing) => { const s = sessions.find((x) => x.info.id === id)!; s.info = { ...s.info, browsing }; },
    send: () => undefined,
    link: () => null,
  });
  const looks = async (what: string, is: () => boolean | Promise<boolean>) => until(what, async () => { await b.tick(); return is(); });
  let host: Mcp | undefined;
  try {
    const entry = browserServer(dir, 'host', { profile: null }, browser);
    host = await startMcp(entry, cwd);
    // A page opened and looked at, as a session does. The server writes by itself, into the working folder where the
    // session reads without a question: its own .gitignore, the page as text, and the screenshot that was asked for.
    const went = await host.call('browser_navigate', { url: `${at}/` });
    assert.equal(went.error, false, went.text);
    assert.equal((await host.call('browser_take_screenshot')).error, false);
    const wrote = fs.readdirSync(own);
    assert.equal(fs.readFileSync(path.join(own, '.gitignore'), 'utf8').trim(), '*');
    assert.ok(wrote.some((n) => n.endsWith('.yml') && ownFile(n)), `a page as text, under the name Fleet knows: ${wrote.join(' ')}`);
    const asked = wrote.filter((n) => /\.(?:png|jpe?g)$/.test(n));
    assert.equal(asked.length, 1, wrote.join(' '));
    await looks('the node finds the browser', () => sessions[0].info.browsing?.site === '127.0.0.1');
    // An hour of nobody, on the node's clock: the node closes the browser itself, and its file goes with it.
    now += 60 * 60_000;
    await looks('the browser nobody used is closed', () => sessions[0].info.browsing === null && fs.readdirSync(reg).length === 0);
    // The session's next tool opens a new one: nothing was started again.
    const again = await host.call('browser_navigate', { url: `${at}/` });
    assert.equal(again.error, false, again.text);
    await looks('the node finds the new browser', () => sessions[0].info.browsing?.site === '127.0.0.1');
    // The session is removed with its worktree: what the server makes again by opening the page goes, the screenshot stays (and keeps the worktree, as any file git ignores).
    await host.close();
    host = undefined;
    removeOwnFiles(cwd);
    assert.deepEqual(fs.readdirSync(own).sort(), ['.gitignore', ...asked].sort());
  } finally {
    b.stop();
    await host?.close().catch(() => undefined);
    site.close();
    site.closeAllConnections();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

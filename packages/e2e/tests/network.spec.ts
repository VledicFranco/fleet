// What the owner types and sends while the network goes, or the hub or the session's computer is killed: no command with a hole in it runs, and
// a message goes in once, in the real page, hub and node («A message sent twice», docs/spec.md).
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import type { Counted, SessionInfo } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { browserScreen, expectScreen, login, openSession } from '../src/ui.ts';

// It routes requests, which a page the service worker has taken can slip past (README, «Boundary»).
test.use({ serviceWorkers: 'block' });

let fleet: Fleet, s: SessionInfo;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  s = await fleet.readyWorker('alpha', 'w1', { accountId: (await fleet.loggedInAccount('alpha', 'desk')).id });
});
test.afterAll(async () => { await fleet?.stop(); });
test.describe.configure({ mode: 'serial' });

const PROMPT = '**/api/sessions/*/prompt';
const read = async () => (await fleet.session('w1')).lastPrompt;
const events = async (kind: string, words: string) =>
  (await fleet.ok<{ events: Array<{ kind: string; data: Record<string, unknown> }> }>('GET', `/api/sessions/${s.id}/events?limit=400`)).events.filter((e) => e.kind === kind && (e.data.prompt ?? e.data.text) === words).length;
/** How often its session read it, and how often the hub wrote down that it was sent. */
const times = async (words: string) => [await events('hook.UserPromptSubmit', words), await events('audit.prompt', words)];
const send = async (page: Page, words: string) => { await page.getByTestId('composer').fill(words); await page.getByTestId('composer-send').click(); };
const settled = async (page: Page, box: string) => {
  await expect(page.getByTestId('composer-looking')).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId('composer')).toHaveValue(box);
};
/** What the computer has of the message it was given last. */
const marks = () => { try { return (JSON.parse(fs.readFileSync(path.join(fleet.nodes.get('alpha')!.dataDir, 'sessions', s.id, 'marks.json'), 'utf8')) as { marks: Array<{ mark: string; became?: object }> }).marks; } catch { return []; } };
const given = async (before: number) => { while (marks().length <= before) await new Promise((r) => setTimeout(r, 5)); };

test('the network goes in the middle of a line: no command with a hole in it runs', async ({ page, context }) => {
  await login(page, fleet);
  await openSession(page, fleet, s.id);
  await page.getByTestId('terminal').click();
  await page.keyboard.type('put out');
  await expectScreen(page, /❯ put out/);
  await context.setOffline(true);
  await page.keyboard.type(' none of');
  await expect(page.getByTestId('keys-lost')).toContainText('may be lost, and none are sent now');
  await context.setOffline(false);
  await expect(page.getByTestId('keys-go-on')).toBeEnabled();
  await page.keyboard.type(' the lamps');
  await page.keyboard.press('Enter');
  await page.screenshot({ path: test.info().outputPath('01-keys-lost.png') });
  await expect(page.getByTestId('keys-lost')).toContainText('none were sent since: look first');
  // What was typed as the network went may have got there or not; what followed it did not.
  const stands = /❯ (put out.*?)\s*$/m.exec(await browserScreen(page))![1];
  expect(' none of'.startsWith(stands.slice('put out'.length)), `no hole in «${stands}»`).toBe(true);
  await page.getByTestId('keys-go-on').click();
  await expect(page.getByTestId('keys-lost')).toHaveCount(0);
  await page.keyboard.type(' no lamp');
  await page.keyboard.press('Enter');
  await expect.poll(read, 'what stood there, and what was typed after it was looked at').toBe(`${stands} no lamp`);
});

test('the network goes as a message is sent: whether the hub got it or not, it goes in once, and nothing comes back into the box', async ({ page }) => {
  await login(page, fleet);
  await openSession(page, fleet, s.id);
  let there = false;
  await page.route(PROMPT, async (r) => { if (there) await r.fetch(); await r.abort(); });
  for (const words of ['read all the same', 'not there at first']) {
    there = words === 'read all the same';
    await send(page, words);
    await expect(page.getByTestId('composer-looking')).toHaveText(`Fleet keeps trying. It goes in only once:«${words}»`);
    if (there) await expect.poll(read).toBe(words);
    await page.waitForTimeout(3000); // it is sent again meanwhile, more than once
    await expect(page.getByTestId('composer')).toHaveValue('');
    await page.screenshot({ path: test.info().outputPath(`02-${there ? 'there' : 'lost'}.png`) });
    if (!there) { expect(await read()).not.toBe(words); await page.unroute(PROMPT); }
    else await page.unroute(PROMPT).then(() => page.route(PROMPT, (r) => r.continue()));
    await settled(page, '');
    await expect.poll(() => times(words)).toEqual([1, 1]);
    await expect(page.getByTestId('composer-error')).toHaveCount(0);
    await page.unroute(PROMPT);
    await page.route(PROMPT, async (r) => { await r.abort(); });
  }
});

test('the hub is killed as a message is typed: the one after it asks the computer, so it was typed once and is written down once', async ({ page }) => {
  await login(page, fleet);
  await openSession(page, fleet, s.id);
  const before = marks().length;
  await send(page, 'as the hub dies');
  await given(before);
  await fleet.stopHub('SIGKILL');
  await expect(page.getByTestId('composer-looking')).toContainText('«as the hub dies»');
  await fleet.startHub();
  await settled(page, '');
  await expect.poll(() => times('as the hub dies')).toEqual([1, 1]);
  await expect(page.getByTestId('composer-error')).toHaveCount(0);
});

test('the computer is killed as a message is typed there: nobody can tell, so the words are back with that said, and it is not typed again', async ({ page }) => {
  await login(page, fleet);
  await openSession(page, fleet, s.id);
  const before = marks().length;
  await send(page, 'as the computer dies');
  await given(before);
  await fleet.endNode('alpha', 'SIGKILL');
  expect(marks().at(-1), 'killed before it was known').not.toHaveProperty('became');
  await fleet.startNode('alpha');
  await settled(page, 'as the computer dies');
  await expect(page.getByTestId('composer-error')).toHaveText('Nobody can tell whether this arrived: it is back in the box. Look at the terminal before you send it again.');
  await page.screenshot({ path: test.info().outputPath('04-nobody-can-tell.png') });
  await page.waitForTimeout(3000);
  expect((await times('as the computer dies'))[0]).toBeLessThanOrEqual(1);
  // However often the page asked while nobody knew, also in the tests before this one: no fault of Fleet's is counted for it (O-4).
  const calls = (await fleet.ok<Counted>('GET', '/api/observe')).days.flatMap((d) => d.calls).filter((c) => c.route === 'POST /api/sessions/:id/prompt');
  expect(new Set(calls.map((c) => c.failed))).toEqual(new Set([0]));
  // Said of its own words alone, and what is sent next goes in.
  await page.getByTestId('composer').fill('quite another thing');
  await expect(page.getByTestId('composer-error')).toHaveCount(0);
  await expect.poll(async () => (await fleet.session('w1')).state, { timeout: 25_000 }).toBe('idle');
  await page.getByTestId('composer-send').click();
  await settled(page, '');
  await expect.poll(() => times('quite another thing')).toEqual([1, 1]);
});

test('the page is thrown away with a message on its way, and opened again on another view, with no box drawn or on the map: it goes in once; a Stop or keys that came since win over it, and a toast names its session, whose box has the words and why', async ({ page }) => {
  await login(page, fleet);
  const thrownAway = async (words: string, meanwhile: () => Promise<unknown>, view = '') => {
    await expect.poll(async () => (await fleet.session('w1')).state, { timeout: 25_000 }).toBe('idle');
    await openSession(page, fleet, s.id);
    await expectScreen(page, /❯/);
    await page.route(PROMPT, (r) => r.abort());
    await send(page, words);
    await expect(page.getByTestId('composer-looking')).toContainText(`«${words}»`);
    await meanwhile();
    await page.goto('about:blank');
    await page.unroute(PROMPT);
    await page.goto(`${fleet.url}/#/${view}`);
  };
  const told = page.getByTestId('toast').filter({ hasText: 'Your message to w1' });
  await thrownAway('left on its way', async () => undefined, 'list');
  await expect.poll(() => times('left on its way'), { timeout: 15_000 }).toEqual([1, 1]);
  await expect(told).toHaveCount(0);
  const stop = () => page.evaluate(async (id) => (await fetch(`/api/sessions/${id}/interrupt`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, s.id);
  const keys = async () => { await page.getByTestId('terminal').click(); await page.keyboard.type('rm -rf bu'); await expectScreen(page, /❯ rm -rf bu/); };
  for (const [words, meanwhile, why] of [
    ['sent before a Stop', async () => { expect(await stop()).toBe(200); }, 'A Stop came after this was sent, so nothing was typed: send it again if you still want it'],
    ['sent before some keys', keys, /^Keys came .* sent, and it would go in with what they wrote as one: send it again once that is sent or cleared/],
  ] as const) {
    await thrownAway(words, meanwhile);
    await expect(told).toContainText('Your message to w1 was not sent and is back in its box', { timeout: 15_000 });
    await expect(told).toContainText(typeof why === 'string' ? why : 'Keys came into its terminal after this was sent');
    await page.screenshot({ path: test.info().outputPath(`05-${words.split(' ').at(-1)}-on-the-map.png`) });
    await told.click();
    await openSession(page, fleet, s.id);
    await expect(page.getByTestId('composer')).toHaveValue(words);
    await expect(page.getByTestId('composer-error')).toHaveText(why);
    expect((await times(words))[0]).toBe(0);
    if (meanwhile === keys) break;
    await page.getByTestId('composer').fill('');
    await expect(page.getByTestId('composer-error')).toHaveCount(0);
  }
  // The session ends with those words in the box, and leaves nothing on its screen: they stay in sight.
  await fleet.ok('DELETE', `/api/sessions/${s.id}`);
  await expect(page.getByTestId('composer')).toBeDisabled();
  await page.evaluate(() => { document.querySelector<HTMLElement>('.term-pane')!.hidden = true; });
  for (const [width, height] of [[1440, 1000], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await expect(page.getByTestId('composer')).toBeVisible();
    await expect(page.getByTestId('composer')).toHaveValue('sent before some keys');
    await expect(page.getByTestId('composer-error')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath(`06-ended-${width}.png`) });
    const foot = (await page.locator('.session-foot').boundingBox())!, answer = (await page.locator('.session-answer').boundingBox())!;
    expect(foot.y + foot.height <= answer.y || answer.y + answer.height <= foot.y, `${width}: the box ${JSON.stringify(foot)} beside the last answer ${JSON.stringify(answer)}`).toBe(true);
  }
});

/** A line of its own to the hub. The next request to `cutAt` gets there, and the line it came on ends a second later without its reply; `came` counts how often that was asked. */
async function lineToHub(): Promise<{ url: string; cutAt: string | null; came: number; close(): void }> {
  const open = new Set<net.Socket>();
  const line = { url: '', cutAt: null as string | null, came: 0, close: () => { server.close(); for (const x of open) x.destroy(); } };
  let watched = '';
  const server = net.createServer((page) => {
    const hub = net.connect(fleet.port, '127.0.0.1');
    let cut = false;
    for (const x of [page, hub]) { open.add(x); x.on('error', () => undefined); x.on('close', () => { open.delete(x); page.destroy(); hub.destroy(); }); }
    page.on('data', (d) => {
      const asks = /^POST (\S+) /.exec(d.toString('latin1'))?.[1];
      if (asks && asks === line.cutAt) { cut = true; watched = asks; line.cutAt = null; line.came = 0; }
      if (asks && asks === watched) line.came++;
      hub.write(d);
    });
    hub.on('data', (d) => { if (cut) setTimeout(() => page.destroy(), 1000); else page.write(d); });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  line.url = `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`;
  return line;
}

type Line = Awaited<ReturnType<typeof lineToHub>>;
/** Presses it on a connection that was used just before: only then does Chromium send its request once more by itself. */
async function pressCut(page: Page, line: Line, id: string, path: string): Promise<void> {
  await expect(page.getByTestId(id)).toBeEnabled({ timeout: 20_000 });
  await expect(page.getByTestId(id)).not.toHaveAttribute('aria-disabled', 'true');
  line.cutAt = path;
  await page.evaluate(async () => { await (await fetch('/api/me')).text(); });
  await page.getByTestId(id).click();
  await expect.poll(() => line.came, 'the browser sent it once more').toBe(2);
}
const audited = async (id: string, kind: string) => (await fleet.ok<{ events: Array<{ kind: string }> }>('GET', `/api/sessions/${id}/events?limit=400`)).events.filter((e) => e.kind === `audit.${kind}`).length;

test('the line is cut before the reply to a yes, and the browser sends it once more by itself: it is given once, and nothing says that it did not go through', async ({ page }) => {
  const w = await fleet.readyWorker('alpha', 'w2', { accountId: (await fleet.account('desk')).id }), line = await lineToHub();
  try {
    await fleet.ok('POST', `/api/sessions/${w.id}/prompt`, { text: 'create file cut.txt' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${line.url}/#/`);
    await pressCut(page, line, 'quick-approve', `/api/sessions/${w.id}/answer`);
    await expect.poll(async () => (await fleet.session('w2')).state, { timeout: 25_000 }).toBe('idle');
    await page.waitForTimeout(1000);
    await page.screenshot({ path: test.info().outputPath('07-answered-once.png') });
    expect(await page.getByTestId('toast').allTextContents(), 'now, not once one has gone by itself').toEqual([]);
    expect([await audited(w.id, 'answer'), fs.existsSync(path.join(fleet.root('alpha'), 'w2', 'cut.txt'))]).toEqual([1, true]);
  } finally { line.close(); }
});

test('the line is cut before the reply to a move to another account: sent once more, it moves the session once, not on to a third', async ({ page }) => {
  for (const name of ['spare', 'another']) await fleet.loggedInAccount('alpha', name);
  const w = await fleet.readyWorker('alpha', 'w3', { accountId: (await fleet.account('desk')).id }), line = await lineToHub();
  try {
    await page.goto(`${line.url}/#/session/${w.id}`);
    await pressCut(page, line, 'handoff-submit', `/api/sessions/${w.id}/handoff`);
    await expect(page.getByTestId('session-moved')).toHaveText('moved from desk');
    await expect(page.getByTestId('handoff-submit')).toBeEnabled({ timeout: 20_000 });
    await page.waitForTimeout(1000);
    await page.screenshot({ path: test.info().outputPath('08-moved-once.png') });
    expect([await audited(w.id, 'handoff'), (await fleet.session('w3')).previousAccounts?.length]).toEqual([1, 1]);
  } finally { line.close(); }
});

// Domains (A-14, ADR-021): the owner's lives described in one file. Every worker carries the domain of its folder and keeps
// it through a restart, another account and an edited file, until the owner lets the file decide again; a file with a mistake
// stops the start and names the line. The page says a session's domain by its name; without a file it shows nothing of them.
import { test, expect, type Locator, type Page } from '@playwright/test';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { HUB_EXIT_REFUSED, type AccountInfo, type DomainsReport } from '@fleet/protocol';
import { Fleet, FLEET_ROOT } from '../src/harness.ts';
import { login, openPanel, openSession } from '../src/ui.ts';

let fleet: Fleet;
let mine: AccountInfo;
let team: AccountInfo;
/** An account whose name no card has room for (the limit is 64). */
let long: AccountInfo;
const LONG = 'work-account-for-the-company-2026-q4';
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  mine = await fleet.loggedInAccount('alpha', 'mine');
  team = await fleet.loggedInAccount('alpha', 'team');
  long = await fleet.loggedInAccount('alpha', LONG);
});
test.afterAll(async () => { await fleet?.stop(); });
test.describe.configure({ mode: 'serial' });

const file = () => path.join(fleet.dir, 'hub', 'domains.json');
const folder = (name: string) => path.join(fleet.root('alpha'), name);
/** The owner writes the file and starts the hub again: what is in it takes effect then. */
async function restartWith(domains: Array<Record<string, unknown>>): Promise<void> {
  fs.writeFileSync(file(), JSON.stringify({ domains }, null, 2));
  await fleet.stopHub();
  await fleet.startHub();
  await fleet.waitFor((s) => s.nodes.every((n) => n.online), 20_000, 'the computer back');
}
const domains = async () => Object.fromEntries((await fleet.state()).sessions.filter((s) => s.role === 'worker').map((s) => [s.name, s.domain]));
/** The canvas from near, where a card shows all it has; `shot`: a picture of it first, as the camera frames it. */
async function cardsNear(page: Page, shot?: string): Promise<void> {
  await login(page, fleet);
  if (shot) {
    await expect(page.getByTestId('session-card-bakery')).toBeVisible();
    await page.screenshot({ path: test.info().outputPath(shot), animations: 'disabled' });
  }
  for (let i = 0; i < 4; i++) await page.keyboard.press('+');
  await expect(page.getByTestId('fleet-map')).toHaveAttribute('data-distance', 'near');
}
/** A domain's name a card has no room for (the file allows up to 60 characters). */
const BAND = 'The band, its gigs, the van and everything around them';
/**
 * How a card shows one name of its meta line: «whole», «whole, with a gap» (its part is wider than it, room the next name
 * did not get), «cut with …» (its box ends in a «…» the owner sees, after at least its first letter), or «clipped» (cut off
 * with none, by its own box, its part's or the line's, or left too narrow for a letter and a whole «…»). The text's own
 * width against what is seen of it, to the fraction of a pixel, where a «…» is already drawn.
 */
const shows = (name: Locator) => name.evaluate((el) => {
  const range = document.createRange();
  range.selectNodeContents(el);
  const text = range.getBoundingClientRect().width;
  const box = el.getBoundingClientRect();
  const part = el.parentElement!.getBoundingClientRect();
  const seen = Math.min(box.right, part.right, el.closest('.mc-meta')!.getBoundingClientRect().right) - box.left;
  if (seen <= 0) return 'not seen';
  if (text <= seen + 0.01) return part.right - box.right > 0.5 ? 'whole, with a gap' : 'whole';
  const css = getComputedStyle(el);
  // A letter and a whole «…» in its font, at the camera's scale: the text as drawn against the same text measured flat.
  const pen = document.createElement('canvas').getContext('2d')!;
  pen.font = `${css.fontStyle} ${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
  const least = (pen.measureText(`${[...el.textContent!][0]}…`).width * text) / pen.measureText(el.textContent!).width;
  return seen >= box.width - 0.01 && seen >= least && css.textOverflow === 'ellipsis' && css.display === 'block' ? 'cut with …' : 'clipped';
});
/** Each name of a card's meta line (folder, account, domain), and how it shows. */
async function line(page: Page, card: string): Promise<string[]> {
  const names = await page.getByTestId(`session-card-${card}`).locator('.mc-meta .mc-part > span').all();
  return Promise.all(names.map(async (name) => `${await name.textContent()}: ${await shows(name)}`));
}
/**
 * Waits until every card named shows its line as given: each name and how the owner sees it, never only the words, which
 * say nothing of a name cut to its floor beside room it was not given.
 */
async function lines(page: Page, cards: Record<string, string[]>): Promise<void> {
  for (const [card, names] of Object.entries(cards)) await expect.poll(() => line(page, card), card).toEqual(names);
}
/** What the pointer shows over a name: the title of what it finds at the name's middle, or of what holds that; else what it found. */
const pointerSays = (name: Locator) => name.evaluate((el) => {
  const box = el.getBoundingClientRect();
  const found = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
  return found?.closest('[title]')?.getAttribute('title') ?? `no title: ${found?.outerHTML.slice(0, 120) ?? 'nothing there, out of sight'}`;
});
const joined = async () => (await fleet.state()).events.filter((e) => e.kind === 'session.domain').map((e) => e.data.domain).sort();

test('A-14 AC-2: without a domains file the hub has no domains, a worker is in the one built in, and the page shows nothing of them', async ({ page }) => {
  const bakery = await fleet.readyWorker('alpha', 'bakery', { accountId: mine.id });
  await fleet.readyWorker('alpha', 'storefront', { accountId: long.id });
  expect((await fleet.state()).domains).toEqual([]);
  expect(await domains()).toEqual({ bakery: 'default', storefront: 'default' });

  await cardsNear(page);
  // Where its domain would be, nothing: its folder and its account. As before there were domains, the account gives way to the
  // folder: it is the one cut, now with «…».
  await lines(page, { bakery: ['bakery: whole', 'mine: whole'], storefront: ['storefront: whole', `${LONG}: cut with …`] });
  const card = page.getByTestId('session-card-bakery');
  await expect(card.locator('.mc-meta')).toHaveText('bakerymine');
  await expect(card.locator('.mc-meta')).toBeVisible();
  await expect(card).not.toContainText(/domain/i);
  await openPanel(page, 'list');
  await expect(page.getByTestId('session-row-bakery').getByTestId('state-badge')).toBeVisible();
  await expect(page.getByTestId('session-domain'), 'not on its card nor its row').toHaveCount(0);
  await expect(page.getByTestId('session-row-bakery')).not.toContainText(/domain/i);
  await openSession(page, fleet, bakery.id);
  await expect(page.getByTestId('panel').getByTestId('session-account')).toHaveText('mine');
  await expect(page.getByTestId('session-domain'), 'nor its panel').toHaveCount(0);
  await expect(page.getByTestId('panel').locator('.session-header')).not.toContainText(/domain/i);
});

test('A-14 AC-3: with two domains, every worker carries the one its folder is in, and the page says it by its name', async ({ page }) => {
  await fleet.ok('PUT', '/api/vault/SHOP_KEY', { value: 'e2e-domains-shop' });
  await restartWith([
    { id: 'bakery', name: 'The bakery', folders: [{ path: folder('bakery') }], accounts: ['mine', 'team'], secrets: ['SHOP_KEY', 'TILL_KEY'] },
    { id: 'band', name: BAND, folders: [{ path: folder('band'), node: 'alpha' }], accounts: ['nobody'] },
  ]);
  const stage = path.join(folder('band'), 'storefront');
  fs.mkdirSync(stage, { recursive: true });
  const personal = await fleet.loggedInAccount('alpha', 'personal');
  await fleet.readyWorker('alpha', 'band', { accountId: personal.id, cwd: stage });
  await fleet.readyWorker('alpha', 'loose', { accountId: mine.id });
  expect(await domains(), 'the one already running joined too').toEqual({ bakery: 'bakery', band: 'band', loose: 'default', storefront: 'default' });
  expect((await fleet.state()).domains).toEqual([{ id: 'bakery', name: 'The bakery' }, { id: 'band', name: BAND }]);
  const report = await fleet.ok<DomainsReport>('GET', '/api/domains');
  expect(report.file).toBe(file());
  expect(report.warnings, 'not of the secret the vault has').toEqual([
    'bakery has the secret TILL_KEY, and the vault has none of that name',
    'band has the account nobody, and Fleet has none of that name',
  ]);
  expect((await fleet.api('GET', '/api/domains', undefined, 'supervisor')).status).toBe(403);

  // Where the owner reads who a session is: its card, its row in the list and its own panel.
  await cardsNear(page, 'domains-cards.png');
  // The domain takes the room its folder and account leave, and a name too long for the card is the one cut, with «…»: the
  // folder and the account before it stay whole (UX.md).
  await lines(page, {
    bakery: ['bakery: whole', 'mine: whole', 'The bakery: whole'],
    band: ['storefront: whole', 'personal: whole', `${BAND}: cut with …`],
    loose: ['loose: whole', 'mine: whole', 'No domain: whole'],
    storefront: ['storefront: whole', `${LONG}: cut with …`, 'No domain: cut with …'],
  });
  await expect(page.getByTestId('session-card-band').getByTestId('session-domain')).toBeVisible();
  await openPanel(page, 'list');
  const said = { bakery: 'The bakery', band: BAND, loose: 'No domain', storefront: 'No domain' };
  for (const [name, domain] of Object.entries(said)) await expect(page.getByTestId(`session-row-${name}`).getByTestId('session-domain'), name).toHaveText(domain);
  // The pointer over a row finds its button, which lies over the names (shell.css, `.row-open`): it says them whole, as a
  // card's does (mission/domains.test.ts).
  const band = await fleet.session('band');
  const row = page.getByTestId('session-row-band').getByTestId('session-domain');
  await row.scrollIntoViewIfNeeded();
  await expect.poll(() => pointerSays(row)).toBe(['band', band.cwd, 'Account personal', `In your domain ${BAND}`].join('\n'));
  await openSession(page, fleet, band.id);
  await expect(page.getByTestId('panel').getByTestId('session-domain')).toHaveText(BAND);
  await expect(page.getByTestId('panel').getByTestId('session-domain')).toBeVisible();
  // The panel's domain says what it is to the pointer, and reads as strongly as the account beside it.
  const tag = page.getByTestId('panel').getByTestId('session-domain');
  await expect(tag).toHaveAttribute('title', `In your domain ${BAND}`);
  const looks = (l: typeof tag) => l.evaluate((e) => { const n = e.querySelector('b') ?? e; const c = getComputedStyle(n); return [c.color, c.fontWeight]; });
  expect(await looks(tag), 'the domain as bold and bright as the account').toEqual(await looks(page.getByTestId('panel').getByTestId('session-account')));
  await page.screenshot({ path: test.info().outputPath('domains-session.png'), animations: 'disabled' });
});

test('a conversation stays in its domain: on another account, and when the file gives its folder to another', async () => {
  const bakery = await fleet.session('bakery');
  await fleet.ok('POST', `/api/sessions/${bakery.id}/handoff`, { accountId: team.id });
  await fleet.waitFor((s) => s.sessions.some((x) => x.id === bakery.id && x.accountId === team.id && x.state === 'idle'), 30_000, 'on the other account');
  expect((await fleet.session('bakery')).domain).toBe('bakery');
  await restartWith([
    { id: 'bakery', name: 'The bakery', folders: [{ path: folder('band') }] },
    { id: 'band', name: 'The band', folders: [{ path: folder('bakery') }] },
  ]);
  await fleet.stopNode('alpha');
  await fleet.startNode('alpha');
  await fleet.waitFor((s) => s.nodes.every((n) => n.online) && s.sessions.some((x) => x.id === bakery.id && x.state === 'idle'), 30_000, 'resumed');
  expect(await domains()).toEqual({ bakery: 'bakery', band: 'band', loose: 'default', storefront: 'default' });
  expect(await joined(), 'each joined once').toEqual(['bakery', 'band']);
});

test('the owner is told which conversations the file no longer has where they are, and lets it decide again for one', async () => {
  const bakery = await fleet.session('bakery');
  const stays = async () => (await fleet.ok<DomainsReport>('GET', '/api/domains')).warnings.filter((w) => w.includes(' stays in '));
  expect(await stays()).toHaveLength(2);
  expect((await stays()).join()).toContain(`DELETE /api/sessions/${bakery.id}/domain`);
  expect((await fleet.api('DELETE', `/api/sessions/${bakery.id}/domain`, undefined, 'supervisor')).status).toBe(403);
  await fleet.ok('DELETE', `/api/sessions/${bakery.id}/domain`);
  expect(await domains()).toEqual({ bakery: 'band', band: 'band', loose: 'default', storefront: 'default' });
  expect(await stays(), 'the other one is as it was').toHaveLength(1);
});

test('A-14 AC-1, AC-4: a file with a mistake, a folder in two domains: the hub names the line, opens no port, and starts once it is right', async () => {
  const right = fs.readFileSync(file(), 'utf8');
  fs.writeFileSync(file(), `{ "domains": [
  { "id": "bakery", "name": "The bakery", "folders": [{ "path": "/srv/shop" }] },
  { "id": "band", "name": "The band",
    "folders": [{ "path": "/srv/shop" }] }
] }`);
  await fleet.stopHub();
  const hub = spawn(process.execPath, ['packages/hub/bin/fleet-hub.mjs'], {
    cwd: FLEET_ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GEMINI_API_KEY: '', FLEET_HUB_PORT: String(fleet.port), FLEET_HUB_DATA: path.join(fleet.dir, 'hub'), FLEET_LYSICA_KEEP: 'off', FLEET_MEMORY_EMBED: 'off', FLEET_VAULT_KEY: 'file' },
  });
  let said = '';
  hub.stdout.on('data', (d) => (said += d));
  hub.stderr.on('data', (d) => (said += d));
  const late = setTimeout(() => hub.kill('SIGKILL'), 30_000);
  const code = await new Promise((resolve) => hub.once('close', resolve));
  clearTimeout(late);
  expect(code, said).toBe(HUB_EXIT_REFUSED);
  expect(said).toContain(`${file()}:4: domains[1].folders[0].path: the domain bakery already has this folder`);
  expect(said).not.toContain('listening');
  await expect(fetch(fleet.url)).rejects.toThrow();
  fs.writeFileSync(file(), right);
  await fleet.startHub();
  await fleet.waitFor((s) => s.nodes.every((n) => n.online), 20_000, 'the computer back');
  expect(await domains(), 'what the owner decided outlasts a restart').toEqual({ bakery: 'band', band: 'band', loose: 'default', storefront: 'default' });
});

test('A-14 AC-3: a card\'s line gives way from its end, and keeps a letter and a whole «…» of every name', async ({ page }) => {
  // A short domain's name, though longer than a floor: it would be whole if the account before it shared the room with it.
  await restartWith([{ id: 'bakery', name: 'Bakery', folders: [{ path: folder('bakery') }] }]);
  // An agent's worktree in the bakery's folder, whose name alone fills the line; the shop's folder on an account of a long name.
  const tree = path.join(folder('bakery'), 'storefront-site-v2-worktree');
  const shop = path.join(folder('bakery'), 'storefront');
  for (const f of [tree, shop]) fs.mkdirSync(f, { recursive: true });
  await fleet.readyWorker('alpha', 'tree', { accountId: (await fleet.account('personal')).id, cwd: tree });
  await fleet.readyWorker('alpha', 'shop', { accountId: long.id, cwd: shop });
  expect([(await fleet.session('tree')).domain, (await fleet.session('shop')).domain]).toEqual(['bakery', 'bakery']);

  await cardsNear(page);
  await lines(page, {
    // The folder is cut last: the account and the domain keep their first letters and a whole «…».
    tree: ['storefront-site-v2-worktree: cut with …', 'personal: cut with …', 'Bakery: cut with …'],
    // The folder stays whole beside a long account, and the account takes the room before the domain does.
    shop: ['storefront: whole', `${LONG}: cut with …`, 'Bakery: cut with …'],
  });
});

test('a session\'s own names wrap on a phone, in its panel and in the list: its name, folder, account and domain', async ({ page }) => {
  // The longest names the protocol takes, with no space or hyphen to break at: a domain's is 60 letters (protocol domains.ts), an
  // account's 64 (messages.ts); a session's and a folder's have no such limit. On a 360 px screen each wraps inside its card.
  const DOMAIN = 'TheBakeryOnTheCornerOfTheSquareAndItsStorefrontAndItsVansToo';
  const ACCOUNT = 'WorkAccountForTheCompanyAndItsClientsAndTheirProjectsIn2026Q4xyz';
  const NAME = 'TheCornerShopOfTheSquareAndItsStorefrontWorktree';
  const FOLDER = 'TheCornerShopWorktreeForTheStorefrontAndTheVansOfTheSquare';
  expect([DOMAIN.length, ACCOUNT.length]).toEqual([60, 64]);
  const cwd = path.join(folder('bakery'), FOLDER);
  fs.mkdirSync(cwd, { recursive: true });
  await restartWith([{ id: 'bakery', name: DOMAIN, folders: [{ path: folder('bakery') }] }]);
  const account = await fleet.loggedInAccount('alpha', ACCOUNT);
  await fleet.readyWorker('alpha', NAME, { accountId: account.id, cwd });
  await page.setViewportSize({ width: 360, height: 740 });
  const body = page.getByTestId('panel').locator('.panel-body');
  // Each name is there whole, as text; the panel scrolls nowhere sideways; and each name's words are drawn on more than one line,
  // inside its card and with nothing of them hidden: a name cut with «…» stays on one line, one cut sideways by a hidden overflow
  // is drawn past its box, and one cut at its foot (a height kept short, a clamp) has a line below a box that clips it, from the
  // text's own box up to its card. Not measured: a name faded out by a mask, or cut by paint containment.
  const wrap = async (where: string, names: Locator[]) => {
    await expect.poll(() => body.evaluate((e) => e.scrollWidth - e.clientWidth), { message: `how far ${where} scrolls sideways` }).toBeLessThanOrEqual(1);
    for (const n of names) {
      const drawn = await n.evaluate((e) => {
        const card = e.closest('.card')!, box = card.getBoundingClientRect(), cs = getComputedStyle(card);
        const edge = box.right - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingRight);
        const rects: DOMRect[] = [], walk = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
        let hidden = 0;
        for (let t = walk.nextNode(); t; t = walk.nextNode()) {
          const r = document.createRange(); r.selectNodeContents(t);
          const own = [...r.getClientRects()], foot = Math.max(...own.map((x) => x.bottom));
          rects.push(...own);
          // How far its last line reaches below a box that clips it, from its own box up to its card.
          for (let b: Element | null = t.parentElement; b && b !== card.parentElement; b = b.parentElement) {
            const st = getComputedStyle(b);
            const clips = st.overflowX !== 'visible' || st.overflowY !== 'visible';
            if (clips) hidden = Math.max(hidden, foot - (b.getBoundingClientRect().top + b.clientTop + b.clientHeight));
          }
        }
        return { lines: new Set(rects.map((r) => Math.round(r.top))).size, past: Math.max(...rects.map((r) => r.right)) - edge, hidden };
      });
      const said = `${where}: «${await n.textContent()}»`;
      expect(drawn.lines, `${said} on more than one line`).toBeGreaterThan(1);
      expect(drawn.past, `${said} inside its card`).toBeLessThanOrEqual(1);
      expect(drawn.hidden, `${said} with nothing hidden at its foot`).toBeLessThanOrEqual(1);
    }
  };
  await openSession(page, fleet, (await fleet.session(NAME)).id);
  const panel = page.getByTestId('panel');
  await expect(panel.getByTestId('session-name')).toHaveText(NAME);
  await expect(panel.locator('.meta code')).toHaveText(new RegExp(`${FOLDER}$`));
  await expect(panel.getByTestId('session-domain')).toHaveText(DOMAIN);
  await expect(panel.getByTestId('session-account')).toHaveText(ACCOUNT);
  await wrap('the session\'s panel', [panel.getByTestId('session-name'), panel.locator('.meta code'), panel.getByTestId('session-account'), panel.getByTestId('session-domain')]);
  // A phone's bar keeps no button for the list (TopBar.tsx): it is opened by its route.
  await page.goto(`${fleet.url}/#/list`);
  const row = page.getByTestId(`session-row-${NAME}`);
  await expect(row.locator('.session-title')).toHaveText(NAME);
  await expect(row.getByTestId('session-domain')).toHaveText(DOMAIN);
  // The row's folder and account, whole: the first two parts of its line (SessionRow.tsx).
  await expect(row.locator('.meta > span').nth(0)).toHaveText(FOLDER);
  await expect(row.locator('.meta > span').nth(1)).toHaveText(ACCOUNT);
  const part = (text: string) => row.locator('.meta > span').filter({ hasText: text });
  await wrap('the list', [row.locator('.session-title'), part(FOLDER), part(ACCOUNT), row.getByTestId('session-domain')]);
});

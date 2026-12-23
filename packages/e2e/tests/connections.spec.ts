// The owner's accounts outside Fleet as one list (E-5, ADR-031), on a phone: one of a plugin and two that are used in a
// browser, in two domains. The owner adds one, logs in there once and opens that browser to Lysica; she finds an account by
// what it is for, through the fleet MCP server, and reaches it as the list says; the page shows them by domain, and one act
// and a yes ends one everywhere, but for a session that has its browser then, which both name.
import { test, expect, type Page } from '@playwright/test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import fs from 'node:fs';
import path from 'node:path';
import { everyProvider, FakeProviders } from '@fleet/fake-providers';
import type { ConnectionList, FleetEvent, VaultEntry } from '@fleet/protocol';
import { Fleet, FLEET_ROOT } from '../src/harness.ts';
import { drawnIn, login } from '../src/ui.ts';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
test.describe.configure({ mode: 'serial' });

let fleet: Fleet;
let world: FakeProviders;
let mcp: Client;
let nodeId: string;
const folder = (name: string) => path.join(fleet.root('alpha'), name);
const TOKEN = 'xoxp-stand-in';
const BANK = { title: 'The corner bank', kind: 'bank', domain: 'bakery', purpose: 'what the shop has in the bank and what it paid', profile: 'till' };

test.beforeAll(async () => {
  world = await FakeProviders.start(everyProvider());
  fleet = await Fleet.start({ nodes: ['alpha'], hubEnv: { FLEET_PLUGIN_UPSTREAM: world.url } });
  nodeId = await fleet.nodeId('alpha');
  for (const f of ['shop', 'house']) fs.mkdirSync(folder(f), { recursive: true });
  fs.writeFileSync(path.join(fleet.dir, 'hub', 'domains.json'), JSON.stringify({ domains: [{ id: 'bakery', name: 'The bakery', folders: [{ path: folder('shop') }] }, { id: 'home', name: 'Home', folders: [{ path: folder('house') }] }] }));
  await fleet.stopHub();
  await fleet.startHub();
  await fleet.waitFor((s) => s.nodes.every((n) => n.online), 20_000, 'the computer back');
  await fleet.loggedInAccount('alpha', 'main');
  mcp = new Client({ name: 'e2e-connections', version: '0.0.0' });
  await mcp.connect(new StdioClientTransport({
    command: process.execPath, args: ['--import', import.meta.resolve('tsx'), path.join(FLEET_ROOT, 'packages/mcp/src/main.ts')], cwd: FLEET_ROOT,
    env: { ...(process.env as Record<string, string>), FLEET_HUB_URL: fleet.url, FLEET_API_TOKEN: fleet.apiToken },
  }));
});
test.afterAll(async () => { await mcp?.close(); await fleet?.stop(); await world?.close(); });

async function call(name: string, args: Record<string, unknown> = {}): Promise<{ text: string; isError: boolean }> {
  const r = (await mcp.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
  return { text: r.content.map((c) => c.text).join('\n'), isError: Boolean(r.isError) };
}
interface Hers { connections: Array<{ id: string; title: string; kind: string; domain: string | null; purpose: string; reach: Record<string, string> }>; noDomain: number }
const hers = async (args: Record<string, unknown> = {}): Promise<Hers> => JSON.parse((await call('fleet_connections', args)).text) as Hers;
/** The one she would pick: whose purpose has these words. */
const by = async (words: RegExp) => { const all = (await hers()).connections.filter((c) => words.test(c.purpose)); expect(all).toHaveLength(1); return all[0]; };
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(name), animations: 'disabled' });
const accounts = async (page: Page) => { await login(page, fleet); await page.goto(`${fleet.url}/#/plugins`); await expect(page.getByTestId('accounts-elsewhere')).toBeVisible(); };
/** The owner logs in: a session of theirs with that browser, which ends when they are done. */
async function loggedInOnce(cwd: string, profile: string): Promise<void> {
  const s = await fleet.readyWorker('alpha', `login-${profile}`, { cwd, browser: { profile } });
  await fleet.ok('DELETE', `/api/sessions/${s.id}`);
  await fleet.waitFor((st) => !st.sessions.some((x) => x.id === s.id && x.state !== 'exited'), 15_000, 'the login session ended');
}
/** Nothing of a row is cut on the phone. */
async function whole(page: Page, title: string): Promise<void> {
  for (const part of ['.name', 'p']) {
    const drawn = await drawnIn(page.getByTestId(`connection-${title}`).locator(part));
    expect([drawn.past <= 1, drawn.hidden <= 1], `${title} ${part}: ${JSON.stringify(drawn)}`).toEqual([true, true]);
  }
}

test('E-5 AC-1: the owner adds an account in a browser with its domain and what it is for, logs in once, and opens that browser to Lysica; one of a plugin takes the same two, its token in the vault alone', async ({ page }) => {
  await accounts(page);
  await page.getByTestId('connect-browser').click();
  await expect(page.getByTestId('pf-submit')).toBeDisabled();
  await page.getByTestId('pf-title').fill('The power company');
  await page.getByTestId('pf-kind').selectOption('utility');
  await page.getByTestId('pf-domain').selectOption({ label: 'Home' });
  await page.getByTestId('pf-purpose').fill('the electricity bill of the house');
  await page.getByTestId('pf-profile').fill('bills');
  await shot(page, 'connections-01-form.png');
  await page.getByTestId('pf-submit').click();
  // Its own page, which says what comes first: a login of the owner's own, in that browser.
  const panel = page.getByTestId('connection-panel'), row = panel.getByTestId('connection-The power company');
  await expect(row).toHaveAttribute('data-state', 'unused');
  await shot(page, 'connections-02-added.png');
  await row.getByTestId('connection-session').click();
  await expect(page.getByTestId('ns-browser-profile-name')).toHaveValue('bills');
  await page.keyboard.press('Escape');
  await loggedInOnce(folder('house'), 'bills');
  await expect(row, 'the page follows by itself').toHaveAttribute('data-state', 'closed');
  await panel.getByTestId('connection-agents').click();
  await expect(page.getByTestId('confirm-dialog')).toContainText('signed in to everything in it, such as The power company.');
  await page.getByTestId('confirm-yes').click();
  await expect(row).toHaveAttribute('data-state', 'ready');
  await expect(panel.getByTestId('connection-agents')).toBeChecked();

  // Another account for that browser, which is open to her now: asked first, and nothing is added without the yes.
  await page.goto(`${fleet.url}/#/plugins/new/_browser`);
  await page.getByTestId('pf-title').fill('The water company');
  await page.getByTestId('pf-kind').selectOption('utility');
  await page.getByTestId('pf-purpose').fill('the water bill of the house');
  await page.getByTestId('pf-profile').fill('Bills');
  await expect(page.getByTestId('pf-domain'), 'a browser is in one domain').toBeDisabled();
  await page.getByTestId('pf-submit').click();
  await expect(page.getByTestId('confirm-dialog')).toContainText('such as The power company. From your first login to The water company there, she can use that too.');
  await shot(page, 'connections-02-into-an-open-browser.png');
  await page.getByTestId('confirm-no').click();
  await expect(page.getByTestId('browser-form')).toBeVisible();
  expect((await fleet.ok<ConnectionList>('GET', '/api/connections')).connections.map((c) => c.title)).toEqual(['The power company']);

  // A plugin's account, by its own form.
  await page.goto(`${fleet.url}/#/plugins/new/slack`);
  await page.getByTestId('pf-title').fill('Studio');
  await page.getByTestId('pf-domain').selectOption({ label: 'The bakery' });
  await page.getByTestId('pf-purpose').fill('what the suppliers of the shop write');
  await page.getByTestId('pf-token').fill(TOKEN);
  await page.getByTestId('pf-submit').click();
  await expect(page.getByTestId('card-panel-slack')).toBeVisible({ timeout: 15_000 });
  await fleet.ok('POST', '/api/connections', { ...BANK, nodeId });

  const list = await fleet.ok<ConnectionList>('GET', '/api/connections');
  expect(list.connections.map((c) => [c.title, c.kind, c.domain, c.reach.by]).sort()).toEqual([
    ['Studio', 'chat', 'bakery', 'plugin'], ['The corner bank', 'bank', 'bakery', 'browser'], ['The power company', 'utility', 'home', 'browser'],
  ]);
  const log = await fleet.ok<{ events: FleetEvent[] }>('GET', '/api/audit?limit=500');
  for (const said of [list, log.events, await fleet.state()]) expect(JSON.stringify(said)).not.toContain(TOKEN);
  expect(log.events.filter((e) => e.kind === 'audit.connection.add')).toHaveLength(2);
  for (const words of ['corner bank', 'electricity']) expect(JSON.stringify(log.events), 'the log has ids, never what the owner wrote').not.toContain(words);
});

test('E-5 AC-2: asked for something an account could answer, Lysica finds it by what it is for, and gets there as the list says', async () => {
  const bank = await by(/in the bank/), power = await by(/electricity/);
  expect([bank.title, bank.kind, bank.domain, bank.reach.state]).toEqual([BANK.title, 'bank', 'bakery', 'unused']);
  expect([power.title, power.domain, power.reach.state]).toEqual(['The power company', 'home', 'ready']);
  // One domain's worker is looked for among that domain's accounts alone.
  expect((await hers({ domain: 'home' })).connections.map((c) => c.id)).toEqual([power.id]);
  // Not opened to her: refused, as its state said. Opened, her worker gets that browser, in the account's own domain.
  const spawn = () => call('fleet_spawn', { node: bank.reach.node, cwd: folder('shop'), name: 'bank-reader', browser: { profile: bank.reach.profile } });
  const refused = await spawn();
  expect(refused.isError, refused.text).toBe(true);
  expect(refused.text).toMatch(/no browser profile till on that computer that the owner opened/);
  await loggedInOnce(folder('shop'), BANK.profile);
  expect((await by(/in the bank/)).reach.state).toBe('closed');
  await fleet.ok('POST', `/api/vault/profiles/${nodeId}/${BANK.profile}`, { agents: true });
  expect((await by(/in the bank/)).reach.state).toBe('ready');
  const made = await spawn();
  expect(made.isError, made.text).toBe(false);
  expect(JSON.parse(made.text).domain).toEqual({ id: 'bakery', name: 'The bakery' });
  await expect.poll(async () => (await by(/in the bank/)).reach.state).toBe('busy');
  await fleet.ok('DELETE', `/api/sessions/${(await fleet.session('bank-reader')).id}`);
  await expect.poll(async () => (await by(/in the bank/)).reach.state, { timeout: 15_000 }).toBe('ready');
  // An account of a plugin: its tool takes the id the list gives.
  const chat = await by(/suppliers/);
  expect(chat.reach.tools).toContain('slack_digest');
  await expect.poll(async () => (await by(/suppliers/)).reach.health, { timeout: 30_000 }).toBe('ok');
  await expect.poll(async () => (await mcp.listTools()).tools.map((t) => t.name), { timeout: 45_000 }).toContain('slack_digest');
  const digest = await call('slack_digest', { connection: chat.id });
  expect(digest.isError, digest.text).toBe(false);
  // Reading is all of it that is hers.
  for (const [m, p, b] of [['POST', '/api/connections', { ...BANK, nodeId }], ['POST', `/api/connections/${bank.id}`, { purpose: 'x' }], ['DELETE', `/api/connections/${bank.id}`]] as Array<[string, string, unknown?]>) {
    expect((await fleet.api(m, p, b, 'supervisor')).status, `${m} ${p}`).toBe(403);
  }
});

test('E-5 AC-3: the page lists the accounts by domain, and one act and a yes ends one: on the page, for Lysica, its browser and its token', async ({ page }) => {
  await accounts(page);
  await expect(page.getByTestId('accounts-of-bakery').locator('.name')).toHaveText(['Studio', BANK.title]);
  await expect(page.getByTestId('accounts-of-home').locator('.name')).toHaveText(['The power company']);
  for (const title of ['Studio', BANK.title, 'The power company']) await whole(page, title);
  await shot(page, 'connections-03-by-domain.png');
  const remove = async (title: string, holder?: string) => {
    await page.getByTestId(`connection-${title}`).getByTestId('connection-settings').click();
    await page.getByTestId('connection-remove').click();
    const still = `${holder} still has it open: stop that session to end its use now.`, toast = page.getByTestId('toast').filter({ hasText: `${title} removed` });
    if (holder) await expect(page.getByTestId('confirm-dialog')).toContainText(still);
    await shot(page, `connections-04-remove-${title.replaceAll(' ', '-')}.png`);
    await page.getByTestId('confirm-yes').click();
    await expect(toast).toBeVisible();
    if (holder) { await expect(toast).toContainText(still); await shot(page, 'connections-05-still-open.png'); }
    await expect(page.getByTestId('accounts-elsewhere')).toBeVisible();
    await expect(page.getByTestId(`connection-${title}`)).toHaveCount(0);
  };
  // Her worker is in the bank's browser as the owner removes the account: it is named, and only stopping it ends its use.
  const made = await call('fleet_spawn', { node: nodeId, cwd: folder('shop'), name: 'pays-bills', browser: { profile: BANK.profile } });
  expect(made.isError, made.text).toBe(false);
  await expect(page.getByTestId(`connection-${BANK.title}`)).toHaveAttribute('data-state', 'busy');
  await remove(BANK.title, 'pays-bills');
  const inside = await fleet.session('pays-bills');
  expect(inside.state, 'the removal stops nobody').not.toBe('exited');
  await fleet.ok('DELETE', `/api/sessions/${inside.id}`);
  await fleet.waitFor((s) => !s.sessions.some((x) => x.id === inside.id && x.state !== 'exited'), 15_000, 'pays-bills ended');
  expect((await hers()).connections.map((c) => c.title).sort()).toEqual(['Studio', 'The power company']);
  const again = await call('fleet_spawn', { node: nodeId, cwd: folder('shop'), browser: { profile: BANK.profile } });
  expect([again.isError, /not opened/.test(again.text)], again.text).toEqual([true, true]);
  await remove('Studio');
  await expect(page.getByTestId('accounts-of-bakery'), 'a domain with nothing left is not shown').toHaveCount(0);
  const vault = await fleet.ok<{ secrets: VaultEntry[] }>('GET', '/api/vault');
  expect(vault.secrets.filter((s) => s.name.startsWith('plugin.'))).toEqual([]);
  expect((await hers()).connections.map((c) => c.title)).toEqual(['The power company']);

  // The Vault page has the same switch: it asks the same before it opens a browser that keeps one of the owner's accounts.
  await page.goto(`${fleet.url}/#/vault`);
  const row = page.getByTestId('vault-profile-bills');
  await row.getByTestId('vault-profile-agents').click();
  await expect(row).toHaveAttribute('data-agents', 'false');
  await row.getByTestId('vault-profile-agents').click();
  await expect(page.getByTestId('confirm-dialog')).toContainText('signed in to everything in it, such as The power company.');
  await shot(page, 'connections-06-vault-asks.png');
  await expect(row).toHaveAttribute('data-agents', 'false');
  await page.getByTestId('confirm-yes').click();
  await expect(row).toHaveAttribute('data-agents', 'true');
});

// The vault and session browsers (ADR-010), in fake mode: the owner keeps secrets on the Vault page (names and notes on
// screen, a value only on a deliberate Reveal), the supervisor reads only what agents may use (and only it reads through
// the agent routes), a session started with secrets and a browser shows them, gets a `playwright` MCP server on its
// profile, and holds that profile alone, and the supervisor starts one with a profile only once the owner opens it.
// The hub's vault key is a file in its temp data dir (the harness sets FLEET_VAULT_KEY=file): no OS keychain here.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import type { SessionInfo, VaultEntry } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { login, openPanel } from '../src/ui.ts';

const FIRST = 'e2e-vault-value-first';
const SECOND = 'e2e-vault-value-second';
const SHARED = 'e2e-vault-value-shared';

let fleet: Fleet;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  await fleet.loggedInAccount('alpha', 'main');
});
test.afterAll(async () => { await fleet?.stop(); });
test.describe.configure({ mode: 'serial' });

const shot = (page: import('@playwright/test').Page, name: string) => page.screenshot({ path: test.info().outputPath(name), fullPage: true, animations: 'disabled' });

/** Nothing the hub tells a browser or writes to its log may carry a value (ADR-010 «Wrong if»). */
async function expectNoValuesLeak(extra: string[] = []): Promise<void> {
  const audit = JSON.stringify(await fleet.ok('GET', '/api/audit?limit=500'));
  const state = JSON.stringify(await fleet.state());
  const logs = [path.join(fleet.dir, 'hub.log'), fleet.nodes.get('alpha')!.log].map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  for (const secret of [FIRST, SECOND, SHARED, ...extra]) {
    expect(audit, 'audit').not.toContain(secret);
    expect(state, 'fleet state').not.toContain(secret);
    expect(logs, 'hub and node logs').not.toContain(secret);
  }
}

test('the owner adds, lists, reveals, replaces and deletes a secret on the Vault page; a value shows only on a deliberate Reveal', async ({ page }) => {
  await login(page, fleet);
  await page.getByTestId('nav-vault').click();
  await expect(page.getByTestId('vault-empty')).toContainText('No secrets yet');
  await expect(page.getByTestId('vault-key')).toHaveAttribute('data-key', 'file');
  await expect(page.getByTestId('vault-key')).toContainText("key file in the hub's data folder");
  await shot(page, 'vault-01-empty.png');

  // The name is checked before submit.
  await page.getByTestId('vault-add-first').click();
  const dialog = page.getByTestId('vault-secret-dialog');
  await dialog.getByTestId('vault-name-input').fill('1bad');
  await dialog.getByTestId('vault-value-input').fill(FIRST);
  await expect(dialog.getByTestId('vault-name-problem')).toContainText('starts with a letter');
  await expect(dialog.getByTestId('vault-save')).toBeDisabled();
  await dialog.getByTestId('vault-name-input').fill('GITHUB_TOKEN');
  await dialog.getByTestId('vault-note-input').fill('CI token');
  await expect(dialog.getByTestId('vault-agents-input')).toBeChecked();
  // The value is masked text that no password manager is offered and no phone keyboard changes.
  const valueInput = dialog.getByTestId('vault-value-input');
  for (const [attr, v] of [['type', 'text'], ['autocomplete', 'off'], ['autocapitalize', 'off'], ['autocorrect', 'off'], ['spellcheck', 'false']]) await expect(valueInput).toHaveAttribute(attr, v);
  await expect(valueInput).toHaveClass(/masked/);
  await shot(page, 'vault-02-add.png');
  await dialog.getByTestId('vault-save').click();
  await expect(dialog).toHaveCount(0);

  // Listed by name and note, never by value.
  const row = page.getByTestId('vault-row-GITHUB_TOKEN');
  await expect(row.getByTestId('vault-note')).toHaveText('CI token');
  await expect(row).toHaveAttribute('data-agents', 'true');
  await expect(row.getByTestId('vault-agents')).toHaveText('Agents may use');
  expect(await page.content()).not.toContain(FIRST);
  const listed = await fleet.ok<{ key: string; secrets: VaultEntry[] }>('GET', '/api/vault');
  expect(listed.key).toBe('file');
  // What Fleet keeps there for a plugin is the owner's to see, and one line on the page.
  expect(listed.secrets.map((s) => s.name)).toEqual(['GITHUB_TOKEN', 'plugin-key.board']);
  await expect(page.getByTestId('vault-row-plugin-key.board')).toHaveCount(0);
  expect(JSON.stringify(listed)).not.toContain(FIRST);
  await shot(page, 'vault-03-listed.png');

  // Reveal: the dialog asks first (no password, ADR-013) and shows nothing until Reveal; then the value until Hide.
  await row.getByTestId('vault-reveal').click();
  const reveal = page.getByTestId('vault-reveal-dialog');
  await expect(reveal.getByTestId('vault-reveal-value')).toHaveCount(0);
  await expect(reveal.locator('input[type=password]')).toHaveCount(0);
  expect(await page.content()).not.toContain(FIRST);
  await reveal.getByTestId('vault-reveal-submit').click();
  await expect(reveal.getByTestId('vault-reveal-value')).toHaveValue(FIRST);
  await shot(page, 'vault-04-revealed.png');
  await reveal.getByTestId('vault-hide').click();
  await expect(reveal).toHaveCount(0);
  expect(await page.content()).not.toContain(FIRST);

  // Back closes the dialog and leaves the page under it; once more closes the page, and the shortcuts work again.
  await row.getByTestId('vault-reveal').click();
  await expect(reveal).toBeVisible();
  await page.goBack();
  await expect(reveal).toHaveCount(0);
  await expect(page.getByTestId('vault')).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId('vault')).toHaveCount(0);
  await page.keyboard.press('v');
  await expect(page.getByTestId('vault')).toBeVisible();

  // Replace: a new value, and agents may no longer use it.
  await row.getByTestId('vault-replace').click();
  await expect(dialog.getByTestId('vault-name-input')).toHaveCount(0);
  await expect(dialog.getByTestId('vault-note-input')).toHaveValue('CI token');
  await dialog.getByTestId('vault-value-input').fill(SECOND);
  await dialog.getByTestId('vault-agents-input').uncheck();
  // Off says plainly that a session given the secret exposes it to whatever reads that session.
  await expect(dialog.getByTestId('vault-agents-hint')).toContainText('other sessions on the same computer');
  await expect(dialog.getByTestId('vault-agents-hint')).toContainText('its screen and transcript, Lysica');
  await dialog.getByTestId('vault-save').click();
  await expect(row).toHaveAttribute('data-agents', 'false');
  await expect(row.getByTestId('vault-agents')).toHaveText('Only you');
  await row.getByTestId('vault-reveal').click();
  await reveal.getByTestId('vault-reveal-submit').click();
  await expect(reveal.getByTestId('vault-reveal-value')).toHaveValue(SECOND);
  await page.keyboard.press('Escape');
  await expect(reveal).toHaveCount(0);

  // Delete, with a confirm.
  await fleet.ok('PUT', '/api/vault/OLD_ONE', { value: 'e2e-vault-old', note: 'to delete' });
  // A closed dialog takes its entry of the history away a moment after it is off the page, and that step back would abort the reload.
  await page.waitForFunction(() => !(history.state as { dialog?: boolean } | null)?.dialog);
  await page.reload();
  const old = page.getByTestId('vault-row-OLD_ONE');
  await old.getByTestId('vault-delete').click();
  await expect(page.getByTestId('confirm-dialog')).toContainText('Delete OLD_ONE?');
  await page.getByTestId('confirm-yes').click();
  await expect(old).toHaveCount(0);
  await expect(page.getByTestId('vault-row-GITHUB_TOKEN')).toBeVisible();
  expect((await fleet.api('DELETE', '/api/vault/OLD_ONE')).status).toBe(404);

  // Every act is audited by name, never by value.
  const kinds = (await fleet.ok<{ events: { kind: string }[] }>('GET', '/api/audit?limit=500')).events.map((e) => e.kind);
  for (const k of ['audit.vault.put', 'audit.vault.reveal', 'audit.vault.delete']) expect(kinds).toContain(k);
  await expectNoValuesLeak(['e2e-vault-old']);
});

test('the hub refuses a bad name, an empty value and a Claude credential', async () => {
  expect((await fleet.api('PUT', '/api/vault/1bad', { value: 'x' })).status).toBe(400);
  expect((await fleet.api('PUT', '/api/vault/EMPTY', { value: '' })).status).toBe(400);
  expect((await fleet.api('PUT', '/api/vault/CLAUDE', { value: 'sk-ant-oat01-e2e' })).status).toBe(400);
  expect((await fleet.api('POST', '/api/vault/NOPE/reveal', {})).status).toBe(404);
});

test('the supervisor gets 403 on the owner-only routes and reads only what agents may use', async () => {
  await fleet.ok('PUT', '/api/vault/SHARED_KEY', { value: SHARED, note: 'for agents', agents: true });
  for (const [method, p, body] of [
    ['GET', '/api/vault', undefined], ['PUT', '/api/vault/SNEAKY', { value: 'x' }], ['POST', '/api/vault/SHARED_KEY/reveal', {}], ['DELETE', '/api/vault/SHARED_KEY', undefined],
  ] as const) expect((await fleet.api(method, p, body, 'supervisor')).status, `${method} ${p}`).toBe(403);

  const agent = await fleet.api<{ secrets: VaultEntry[] }>('GET', '/api/vault/agent', undefined, 'supervisor');
  expect(agent.status).toBe(200);
  expect(agent.data.secrets.map((s) => s.name)).toEqual(['SHARED_KEY']);
  expect(JSON.stringify(agent.data)).not.toContain(SHARED);
  expect((await fleet.api<{ value: string }>('GET', '/api/vault/agent/SHARED_KEY', undefined, 'supervisor')).data.value).toBe(SHARED);
  expect((await fleet.api('GET', '/api/vault/agent/GITHUB_TOKEN', undefined, 'supervisor')).status).toBe(403);
  expect((await fleet.api('GET', '/api/vault/agent/NOPE', undefined, 'supervisor')).status).toBe(404);
  // The owner's credential does not read through the agent routes: the owner reveals.
  for (const p of ['/api/vault/agent', '/api/vault/agent/SHARED_KEY']) expect((await fleet.api('GET', p)).status, p).toBe(403);

  // The supervisor grants a session only what agents may use.
  const nodeId = await fleet.nodeId('alpha');
  const cwd = path.join(fleet.root('alpha'), 'sup-vault');
  fs.mkdirSync(cwd, { recursive: true });
  expect((await fleet.api('POST', '/api/sessions', { nodeId, cwd, name: 'sup-denied', secrets: ['GITHUB_TOKEN'] }, 'supervisor')).status).toBe(403);
  const ok = await fleet.api<SessionInfo>('POST', '/api/sessions', { nodeId, cwd, name: 'sup-granted', secrets: ['SHARED_KEY'] }, 'supervisor');
  expect(ok.status).toBeLessThan(300);
  expect(ok.data.secrets).toEqual(['SHARED_KEY']);
  expect((await fleet.api('POST', '/api/sessions', { nodeId, cwd, name: 'unknown', secrets: ['NOPE'] })).status).toBe(400);
  await fleet.ok('DELETE', `/api/sessions/${ok.data.id}`);
  await expectNoValuesLeak();
});

test('a session started with secrets and a browser profile shows them, gets Playwright on that profile, and holds it alone', async ({ page }) => {
  const node = fleet.nodes.get('alpha')!;
  const nodeId = await fleet.nodeId('alpha');
  await login(page, fleet);

  // The owner picks a secret and a profile in New session.
  await page.getByTestId('new-session').click();
  const ns = page.getByTestId('new-session-dialog');
  await ns.getByTestId('ns-name').fill('browser-bot');
  await ns.getByTestId('ns-secret-GITHUB_TOKEN').click();
  await expect(ns.getByTestId('ns-secret-GITHUB_TOKEN')).toHaveAttribute('aria-checked', 'true');
  await ns.getByTestId('ns-browser-profile').click();
  await ns.getByTestId('ns-browser-profile-name').fill('bad name');
  await expect(ns.getByTestId('ns-submit')).toBeDisabled();
  await expect(ns).toContainText('Profile name: Use only letters');
  await ns.getByTestId('ns-browser-profile-name').fill('whatsapp');
  await expect(ns.getByTestId('ns-submit')).toBeEnabled();
  await shot(page, 'vault-05-new-session.png');
  await ns.getByTestId('ns-submit').click();
  await expect(page.getByTestId('session-name')).toHaveText('browser-bot');
  await expect(page.getByTestId('session-browser')).toHaveAttribute('data-profile', 'whatsapp');
  await expect(page.getByTestId('session-secret')).toHaveText(['GITHUB_TOKEN']);
  await shot(page, 'vault-06-session-header.png');

  // Its pid is known once the node has spawned it (the /proc check below needs it).
  await fleet.waitFor((st) => !!st.sessions.find((x) => x.name === 'browser-bot')?.pid, 60_000, 'browser-bot pid');
  const s = await fleet.session('browser-bot');
  expect(s.browser).toEqual({ profile: 'whatsapp' });
  expect(s.secrets).toEqual(['GITHUB_TOKEN']);

  // The node gave it a `playwright` MCP server on <node data>/browser-profiles/whatsapp.
  const mcpFile = path.join(node.dataDir, 'sessions', s.id, 'mcp.json');
  await expect.poll(() => fs.existsSync(mcpFile), { message: mcpFile }).toBe(true);
  const pw = (JSON.parse(fs.readFileSync(mcpFile, 'utf8')) as { mcpServers: Record<string, { args?: string[] }> }).mcpServers.playwright;
  expect(pw, 'a playwright server').toBeTruthy();
  const args = pw.args ?? [];
  const i = args.findIndex((a) => a === '--user-data-dir' || a.startsWith('--user-data-dir='));
  expect(i, `--user-data-dir in ${JSON.stringify(args)}`).toBeGreaterThanOrEqual(0);
  const dir = args[i].includes('=') ? args[i].slice(args[i].indexOf('=') + 1) : args[i + 1];
  // The browser makes the profile folder when it first runs (fake-claude starts its MCP server only when told to browse): resolve its parent only.
  const resolved = path.resolve(dir);
  expect(path.join(fs.realpathSync(path.dirname(path.dirname(resolved))), path.basename(path.dirname(resolved)), path.basename(resolved)))
    .toBe(path.join(fs.realpathSync(node.dataDir), 'browser-profiles', 'whatsapp'));

  // Its vault token reads only what it was granted; a wrong token reads nothing.
  expect([401, 403]).toContain((await fetch(`${fleet.url}/api/vault/session/GITHUB_TOKEN`, { headers: { authorization: 'Bearer not-a-vault-token' } })).status);
  expect([401, 403]).toContain((await fetch(`${fleet.url}/api/vault/session/GITHUB_TOKEN`)).status);
  // fake-claude cannot print its environment, but on Linux the session's process environment is readable by its user
  // (CI runs Linux). Elsewhere this part is skipped, and says so in the report.
  const environ = `/proc/${s.pid}/environ`;
  if (process.platform !== 'linux') test.info().annotations.push({ type: 'skipped', description: 'the session vault token read needs /proc (Linux)' });
  else {
    expect(fs.existsSync(environ), environ).toBe(true);
    const env = new Map(fs.readFileSync(environ, 'utf8').split('\0').filter(Boolean).map((kv) => [kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)] as [string, string]));
    const url = env.get('FLEET_VAULT_URL');
    const token = env.get('FLEET_VAULT_TOKEN');
    expect(url && token, 'FLEET_VAULT_URL and FLEET_VAULT_TOKEN in the session').toBeTruthy();
    const auth = { authorization: `Bearer ${token}` };
    const granted = await fetch(`${url}/GITHUB_TOKEN`, { headers: auth });
    expect(granted.status).toBe(200);
    expect(((await granted.json()) as { value: string }).value).toBe(SECOND);
    // ?raw: the bare value, for a shell variable (the paragraph's read command), never echoed.
    const raw = await fetch(`${url}/GITHUB_TOKEN?raw`, { headers: auth });
    expect([raw.status, raw.headers.get('content-type'), raw.headers.get('cache-control')]).toEqual([200, 'text/plain; charset=utf-8', 'no-store']);
    expect(await raw.text()).toBe(SECOND);
    expect((await fetch(`${url}/SHARED_KEY`, { headers: auth })).status, 'not granted').toBe(403);
    expect((await fetch(`${fleet.url}/api/fleet`, { headers: auth })).status, 'a vault token opens nothing else').toBe(401);
    await expectNoValuesLeak([token!]);
  }

  // The Vault page lists the profile, in use by this session.
  await expect.poll(async () => (await fleet.ok<{ profiles: { nodeId: string; name: string; inUse: string | null }[] }>('GET', '/api/vault/profiles')).profiles)
    .toContainEqual({ nodeId, name: 'whatsapp', inUse: s.id, agents: false });
  await openPanel(page, 'vault');
  const prow = page.getByTestId('vault-profile-whatsapp');
  await expect(prow).toHaveAttribute('data-in-use', s.id);
  await expect(prow.getByTestId('vault-profile-session')).toHaveText('browser-bot');
  await expect(prow).toHaveAttribute('data-agents', 'false');
  await expect(prow.getByTestId('vault-profile-agents')).not.toBeChecked();
  // Closed to Lysica while a session holds it: the row says that session keeps it until it is stopped.
  await expect(prow.getByTestId('vault-profile-still-open')).toHaveText('Closed to Lysica: this session keeps it open until it is stopped.');
  await shot(page, 'vault-07-profiles.png');

  // A second live session on the same profile: Start is disabled with the reason, and the hub refuses it with 409.
  await page.getByTestId('back-to-fleet').click();
  await page.getByTestId('new-session').click();
  await ns.getByTestId('ns-browser-profile').click();
  await ns.getByTestId('ns-browser-profile-name').fill('whatsapp');
  await expect(ns.getByTestId('ns-submit')).toBeDisabled();
  await expect(ns).toContainText('The profile whatsapp is open in browser-bot');
  await page.keyboard.press('Escape');
  const cwd = path.join(fleet.root('alpha'), 'second');
  fs.mkdirSync(cwd, { recursive: true });
  expect((await fleet.api('POST', '/api/sessions', { nodeId, cwd, name: 'second', browser: { profile: 'whatsapp' } })).status).toBe(409);

  // An isolated browser keeps nothing.
  const iso = await fleet.ok<SessionInfo>('POST', '/api/sessions', { nodeId, cwd, name: 'isolated', browser: { profile: null } });
  expect(iso.browser).toEqual({ profile: null });
  const isoFile = path.join(node.dataDir, 'sessions', iso.id, 'mcp.json');
  await expect.poll(() => fs.existsSync(isoFile)).toBe(true);
  expect(JSON.parse(fs.readFileSync(isoFile, 'utf8')).mcpServers.playwright.args).toContain('--isolated');

  // Once the first session stops, the profile is free again.
  await fleet.ok('DELETE', `/api/sessions/${s.id}`);
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === s.id && x.state === 'exited'), 60_000, 'browser-bot exited');
  await expect.poll(async () => (await fleet.ok<{ profiles: { name: string; inUse: string | null }[] }>('GET', '/api/vault/profiles')).profiles.find((p) => p.name === 'whatsapp')?.inUse ?? null).toBeNull();
  const again = await fleet.api<SessionInfo>('POST', '/api/sessions', { nodeId, cwd, name: 'second', browser: { profile: 'whatsapp' } });
  expect(again.status).toBeLessThan(300);
  for (const id of [iso.id, again.data.id]) await fleet.ok('DELETE', `/api/sessions/${id}`);
  const kinds = (await fleet.ok<{ events: { kind: string }[] }>('GET', '/api/audit?limit=500')).events.map((e) => e.kind);
  expect(kinds).toContain('audit.vault.grant');
  await expectNoValuesLeak();
});

test('the supervisor starts a session with a browser profile only once the owner opens it to agents, with one click', async ({ page }) => {
  const nodeId = await fleet.nodeId('alpha');
  const cwd = path.join(fleet.root('alpha'), 'sup-browser');
  fs.mkdirSync(cwd, { recursive: true });
  // Nothing of the previous test still holds the profile.
  await fleet.waitFor((st) => st.sessions.every((x) => x.browser?.profile !== 'whatsapp' || x.state === 'exited'), 60_000, 'whatsapp free');
  const asSupervisor = (browser: unknown, name: string) => fleet.api<SessionInfo & { error?: string }>('POST', '/api/sessions', { nodeId, cwd, name, browser }, 'supervisor');

  const closed = await asSupervisor({ profile: 'whatsapp' }, 'sup-closed');
  expect(closed.status).toBe(403);
  expect(closed.data.error).toContain('has not opened the browser profile whatsapp to agents');
  expect((await asSupervisor({ profile: 'never-used' }, 'sup-unknown')).status, 'a profile the hub has no record of').toBe(403);
  expect((await fleet.api('POST', `/api/vault/profiles/${nodeId}/whatsapp`, { agents: true }, 'supervisor')).status, 'only the owner opens one').toBe(403);
  const iso = await asSupervisor({ profile: null }, 'sup-isolated');
  expect(iso.status, 'an isolated browser needs no opening').toBeLessThan(300);
  await fleet.ok('DELETE', `/api/sessions/${iso.data.id}`);

  // The owner opens it on the Vault page: one click.
  await login(page, fleet);
  await openPanel(page, 'vault');
  const prow = page.getByTestId('vault-profile-whatsapp');
  await expect(prow).toHaveAttribute('data-agents', 'false');
  await prow.getByTestId('vault-profile-agents').click();
  await expect(prow).toHaveAttribute('data-agents', 'true');
  await expect(prow.getByTestId('vault-profile-agents')).toBeChecked();
  await shot(page, 'vault-08-profile-open.png');
  const listed = await fleet.ok<{ profiles: { nodeId: string; name: string; agents: boolean }[] }>('GET', '/api/vault/profiles');
  expect(listed.profiles.find((p) => p.nodeId === nodeId && p.name === 'whatsapp')?.agents).toBe(true);

  const opened = await asSupervisor({ profile: 'whatsapp' }, 'sup-opened');
  expect(opened.status).toBeLessThan(300);
  expect(opened.data.browser).toEqual({ profile: 'whatsapp' });
  await fleet.ok('DELETE', `/api/sessions/${opened.data.id}`);
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === opened.data.id && x.state === 'exited'), 60_000, 'sup-opened exited');

  // Closed again: refused again.
  await prow.getByTestId('vault-profile-agents').click();
  await expect(prow).toHaveAttribute('data-agents', 'false');
  expect((await asSupervisor({ profile: 'whatsapp' }, 'sup-closed-again')).status).toBe(403);
  const kinds = (await fleet.ok<{ events: { kind: string }[] }>('GET', '/api/audit?limit=500')).events.map((e) => e.kind);
  expect(kinds).toContain('audit.vault.profile');
});

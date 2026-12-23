// A standing rule from its first question to its end (H-10), with Lysica's own tools: she asks whether to end an idle worker, the owner
// answers on the card and makes a rule of it, the next one is ended without a card, and once the owner took the rule back on her page,
// on a phone, she has to ask again. A worker that was ended is started again. The hub's clock is thirteen hours ahead of the
// computer's, so a worker that just started has done nothing for thirteen hours.
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { FleetEvent, NodeResources, SessionInfo } from '@fleet/protocol';
import { Fleet, FLEET_ROOT, humanWindowPassed } from '../src/harness.ts';
import { login } from '../src/ui.ts';

let fleet: Fleet;
let mcp: Client;
const workers = new Map<string, SessionInfo>();

test.beforeAll(async () => {
  const clock = pathToFileURL(path.join(FLEET_ROOT, 'packages/e2e/src/late-clock.mjs')).href;
  fleet = await Fleet.start({ nodes: ['alpha'], hubEnv: { FLEET_LYSICA_KEEP: 'on', NODE_OPTIONS: `--import ${clock}`, E2E_CLOCK_AHEAD_MS: String(13 * 3_600_000) } });
  await fleet.loggedInAccount('alpha', 'main');
  const st = await fleet.waitFor((s) => s.sessions.some((x) => x.role === 'supervisor' && x.gate === 'trust'), 20_000, 'Lysica at her trust gate');
  const her = st.sessions.find((x) => x.role === 'supervisor')!;
  await fleet.ok('POST', `/api/sessions/${her.id}/keys`, { keys: ['down', 'enter'] });
  await fleet.waitFor((s) => s.sessions.some((x) => x.id === her.id && x.state === 'idle'), 20_000, 'Lysica idle');
  for (const name of ['oven', 'till', 'sign']) workers.set(name, await fleet.readyWorker('alpha', name));
  // A rule spares the question and gives no power: whether she may end a worker is the owner's switch.
  await fleet.ok('POST', '/api/lysica/drive', { drive: true });
  // Her own MCP server, as her computer starts it for her: the real one, with her token.
  mcp = new Client({ name: 'e2e-rules', version: '0.0.0' });
  await mcp.connect(new StdioClientTransport({
    command: process.execPath, args: ['--import', import.meta.resolve('tsx'), path.join(FLEET_ROOT, 'packages/mcp/src/main.ts')],
    env: { ...(process.env as Record<string, string>), FLEET_HUB_URL: fleet.url, FLEET_API_TOKEN: fleet.apiToken }, cwd: FLEET_ROOT,
  }));
});
test.afterAll(async () => { await mcp?.close(); await fleet?.stop(); });
test.describe.configure({ mode: 'serial' });

/** What she hears from a tool of hers. */
async function hers<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const r = (await mcp.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
  expect(r.isError ?? false, r.content[0].text).toBe(false);
  return JSON.parse(r.content[0].text) as T;
}
const asks = (worker: string) => hers<Record<string, unknown>>('fleet_card_ask', {
  what: `End the worker ${worker}?`, why: 'It has done nothing since yesterday.', recommend: 'end', undo: 'Start it again from its page.',
  options: [{ id: 'end', label: 'End it', cost: 'nothing' }, { id: 'keep', label: 'Leave it', cost: 'its memory' }],
  act: { kind: 'session.stop', option: 'end', session: worker }, rule: { idleHours: 12, perDay: 5, days: 30 },
});
const stateOf = async (name: string) => (await fleet.state()).sessions.find((s) => s.id === workers.get(name)!.id)?.state;
/** Until its computer said what the worker takes: the first word on it has no CPU yet, and then nobody can say that nothing is at work. */
const quiet = (name: string) => expect.poll(async () => (await fleet.ok<{ nodes: NodeResources[] }>('GET', '/api/resources')).nodes[0]?.sessions.find((s) => s.sessionId === workers.get(name)!.id)?.cpuPct ?? 'not known', { timeout: 60_000 }).toBeLessThan(10);
const WORDS = 'Without asking you, end any worker, one you started too, once it has done nothing for 12 hours. What it left running ends with it. At most 5 in 24 hours, for 30 days.';

test('H-10 AC-1 AC-2 AC-6: a card is answered, its rule granted by its words, and the next act of that kind is done and logged, not asked', async ({ page }) => {
  await login(page, fleet);
  expect(await asks('oven')).toMatchObject({ state: 'open', rule: 'offered' });
  const tray = page.getByTestId('needs-you');
  await expect(tray.getByTestId('decision-rule')).toHaveCount(0);
  await tray.getByTestId('decision-card').getByTestId('card-option-end').click();
  const offer = tray.getByTestId('decision-rule');
  await expect(offer).toContainText(WORDS);
  await expect(tray.getByTestId('needs-you-toggle')).toContainText('Nothing needs you');
  await page.screenshot({ path: test.info().outputPath('rule-offered.png'), animations: 'disabled' });
  await offer.getByTestId('rule-grant').click();
  await expect(offer).toHaveCount(0);
  expect(await stateOf('oven'), 'a yes to a card is hers to act on: the hub does nothing by it').toBe('idle');

  await quiet('till');
  await humanWindowPassed();
  const done = await asks('till');
  expect(done).toMatchObject({ state: 'done', session: workers.get('till')!.id, used: 1, perDay: 5 });
  await expect.poll(() => stateOf('till')).toBe('exited');
  await expect(page.getByTestId('decision-card')).toHaveCount(0);
  expect((await fleet.ok<{ cards: unknown[] }>('GET', '/api/cards')).cards, 'one card, of the first').toHaveLength(1);
  const { events } = await fleet.ok<{ events: FleetEvent[] }>('GET', '/api/audit?limit=100');
  const of = (kind: string) => events.filter((e) => e.kind === kind).map((e) => [e.actor, e.data.credential, e.data.rule, e.sessionId]);
  expect(of('audit.rule.grant')).toEqual([['human', 'page-cookie', done.underRule, null]]);
  expect(of('audit.rule.act')).toEqual([['supervisor', 'api-token', done.underRule, workers.get('till')!.id]]);
});

test('H-10 AC-3: on a phone the owner takes the rule back on her page, and at once she has to ask again', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await login(page, fleet);
  await page.getByTestId('lys-dock-open').click();
  await expect(page.getByTestId('panel')).toBeVisible();
  const rules = page.getByTestId('lys-rules');
  await rules.locator('summary').click();
  await expect(rules.getByTestId('lys-rule')).toContainText(WORDS);
  // 30 days by the hub's clock, which is ahead of this page's.
  await expect(rules.getByTestId('lys-rule-state')).toHaveText('1 of 5 done in the last 24 hours · ends in 31d');
  await page.screenshot({ path: test.info().outputPath('rule-on-a-phone.png'), animations: 'disabled' });
  // With «drives every worker» off the rule gives her nothing, and says so.
  await fleet.ok('POST', '/api/lysica/drive', { drive: false });
  await expect(rules.getByTestId('lys-rule-state')).toContainText('may end no worker there now, so it does nothing: you are asked.');
  await page.screenshot({ path: test.info().outputPath('rule-not-allowed.png'), animations: 'disabled' });
  await fleet.ok('POST', '/api/lysica/drive', { drive: true });
  await expect(rules.getByTestId('lys-rule-state')).toHaveText('1 of 5 done in the last 24 hours · ends in 31d');
  await rules.getByTestId('rule-take-back').click();
  await expect(rules).toHaveCount(0);

  await quiet('sign');
  await humanWindowPassed();
  expect(await asks('sign')).toMatchObject({ state: 'open', rule: 'offered' });
  expect(await stateOf('sign')).toBe('idle');
  expect(await hers('fleet_rules', {})).toEqual({ rules: [], offered: 0 });
});

test('H-10: a worker that a rule ended is started again from its page, in the same conversation', async ({ page }) => {
  await login(page, fleet);
  await page.goto(`${fleet.url}/#/session/${workers.get('till')!.id}`);
  await page.getByTestId('start-again').click();
  await expect.poll(() => stateOf('till'), { timeout: 20_000 }).toBe('idle');
  await expect(page.getByTestId('start-again')).toHaveCount(0);
});

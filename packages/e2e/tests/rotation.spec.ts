// The owner's primary use case (RFC §4.6 / D-2): several of their own accounts on a computer; when one
// depletes, work moves to another with headroom — automatically or with one click.
import { test, expect } from '@playwright/test';
import { Fleet } from '../src/harness.ts';
import { login, openPanel, openSession, expectScreen } from '../src/ui.ts';
import type { AccountInfo } from '@fleet/protocol';

let fleet: Fleet;
let personal: AccountInfo;
let work: AccountInfo;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'] });
  personal = await fleet.loggedInAccount('alpha', 'personal');
  work = await fleet.loggedInAccount('alpha', 'work');
});
test.afterAll(async () => { await fleet?.stop(); });
test.describe.configure({ mode: 'serial' });

test('usage probe (/usage panel, no tokens) fills the meters; new sessions go to the account with most headroom', async ({ page }) => {
  fleet.setFakeUsage(personal, { weekPct: 70, sessionPct: 20 });
  fleet.setFakeUsage(work, { weekPct: 15, sessionPct: 5 });
  await login(page, fleet);
  await openPanel(page, 'accounts');
  for (const name of ['personal', 'work']) {
    await page.getByTestId(`account-menu-${name}`).click();
    await page.getByTestId(`account-probe-${name}`).click();
  }
  await expect(page.getByTestId('account-row-personal')).toContainText('70%');
  await expect(page.getByTestId('account-row-work')).toContainText('15%');
  await page.screenshot({ path: test.info().outputPath('accounts-usage.png'), fullPage: true });
  const s = await fleet.readyWorker('alpha', 'auto-picked');
  expect(s.accountId).toBe(work.id);
});

test('auto-rotate: account hits its limit mid-task -> session hands off to the other account and continues the same conversation', async ({ page }) => {
  // Start on "personal" explicitly, with auto-rotate on.
  const s = await fleet.readyWorker('alpha', 'long-task', { accountId: personal.id, autoRotate: true });
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'step one' });
  await expect.poll(async () => (await fleet.session('long-task')).lastMessage).toBe('Echo: step one');
  await login(page, fleet);
  await openSession(page, fleet, s.id);
  // personal runs dry.
  fleet.setFakeUsage(personal, { weekPct: 100, sessionPct: 100 });
  await page.getByTestId('composer').fill('step two');
  await page.getByTestId('composer-send').click();
  await expect.poll(async () => (await fleet.account('personal')).status).toBe('depleted');
  // Rotation: same session id, now on "work", resumed with --resume and nudged with "continue".
  await expect.poll(async () => { const x = await fleet.session('long-task'); return `${x.accountId}|${x.lastMessage}`; }, { timeout: 30_000 }).toBe(`${work.id}|Echo: continue`);
  const after = await fleet.session('long-task');
  expect(after.id).toBe(s.id);
  expect(after.previousAccounts).toContain(personal.id);
  // The resumed TUI shows the earlier conversation (transcript was carried over to the new account).
  await expectScreen(page, /Echo: step one/);
  await expect(page.getByTestId('session-account')).toContainText('work');
  await page.screenshot({ path: test.info().outputPath('after-rotation.png') });
  const kinds = (await fleet.state()).events.map((e) => e.kind);
  for (const k of ['account.depleted', 'session.handoff', 'rotation.complete', 'session.trust.auto']) expect(kinds).toContain(k);
});

test('depleted accounts are skipped when placing new sessions; with none left the hub says so', async () => {
  const s = await fleet.readyWorker('alpha', 'placed-after-depletion');
  expect(s.accountId).toBe(work.id);
  fleet.setFakeUsage(work, { weekPct: 100, sessionPct: 100 });
  await fleet.ok('POST', `/api/accounts/${work.id}/probe`);
  expect((await fleet.account('work')).status).toBe('depleted');
  const none = await fleet.api<{ error: string }>('POST', '/api/sessions', { nodeId: await fleet.nodeId('alpha'), cwd: fleet.root('alpha') });
  expect(none.status).toBe(409);
  expect(none.data.error).toMatch(/no ready account/);
});

test('reset: a probe showing headroom brings an account back; manual hand-off from the UI', async ({ page }) => {
  fleet.setFakeUsage(personal, { weekPct: 3, sessionPct: 1 });
  await fleet.ok('POST', `/api/accounts/${personal.id}/probe`);
  expect((await fleet.account('personal')).status).toBe('ready');
  const s = await fleet.session('placed-after-depletion');
  await login(page, fleet);
  await openSession(page, fleet, s.id);
  await page.getByTestId('handoff-account').selectOption(personal.id);
  await page.getByTestId('handoff-submit').click();
  await expect(page.getByTestId('session-account')).toContainText('personal');
  await expect(page.getByTestId('panel').getByTestId('state-badge')).toHaveText(/idle/, { timeout: 20_000 });
  await page.getByTestId('composer').fill('still the same session');
  await page.getByTestId('composer-send').click();
  await expect(page.getByTestId('session-last-message')).toContainText('Echo: still the same session');
});

test('one handoff of a session at a time: a second asked meanwhile (by a new release of the hub, say) is refused', async () => {
  const s = await fleet.session('placed-after-depletion');
  expect(s.accountId).toBe(personal.id);
  const [a, b] = await Promise.all([
    fleet.api<{ error?: string; accountId?: string }>('POST', `/api/sessions/${s.id}/handoff`, { accountId: work.id }),
    fleet.api<{ error?: string; accountId?: string }>('POST', `/api/sessions/${s.id}/handoff`, { accountId: work.id }),
  ]);
  const [won, lost] = a.status === 200 ? [a, b] : [b, a];
  expect(won.status).toBe(200);
  expect(won.data.accountId).toBe(work.id);
  expect(lost.status).toBe(409);
  expect(lost.data.error).toMatch(/a handoff of this session is already under way/);
  await expect.poll(async () => (await fleet.session('placed-after-depletion')).state, { timeout: 20_000 }).toBe('idle');
  expect((await fleet.session('placed-after-depletion')).previousAccounts, 'handed off once: work, personal, now work').toEqual([work.id, personal.id]);
});

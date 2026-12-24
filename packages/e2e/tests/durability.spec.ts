// Durability v1 (RFC §4.1): node restart resumes conversations; hub restart is transparent to nodes.
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { Fleet } from '../src/harness.ts';
import { login, openPanel, openSession, expectScreen } from '../src/ui.ts';

// It routes requests, which a page the service worker has taken can slip past (README, «Boundary»).
test.use({ serviceWorkers: 'block' });

let fleet: Fleet;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha', 'beta'] });
  await fleet.loggedInAccount('beta', 'beta-acct');
});
test.afterAll(async () => { await fleet?.stop(); });
test.describe.configure({ mode: 'serial' });

test('node restart: the session comes back with its conversation (claude --resume)', async ({ page }) => {
  const s = await fleet.readyWorker('beta', 'survivor');
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'remember me' });
  await expect.poll(async () => (await fleet.session('survivor')).lastMessage).toBe('Echo: remember me');
  const pidBefore = (await fleet.session('survivor')).pid;
  await login(page, fleet);
  await openPanel(page, 'computers');
  await expect(page.getByTestId('node-card-beta').getByTestId('node-online')).toHaveText(/online/i);
  await fleet.endNode('beta');
  const badge = page.getByTestId('node-card-beta').getByTestId('node-online');
  await fleet.soon(async () => /offline/i.test(await badge.innerText()), 'the page shows beta offline', 100, page);
  await fleet.startNode('beta');
  await fleet.waitFor((st) => st.nodes.some((n) => n.name === 'beta' && n.online), 60_000, 'beta back');
  await expect.poll(async () => { const x = await fleet.session('survivor'); return x?.state; }).toBe('idle');
  const after = await fleet.session('survivor');
  expect(after.id).toBe(s.id);
  expect(after.pid).not.toBe(pidBefore);
  await openSession(page, fleet, s.id);
  await expectScreen(page, /Echo: remember me/);
  await page.getByTestId('composer').fill('after restart');
  await page.getByTestId('composer-send').click();
  await expect(page.getByTestId('session-last-message')).toContainText('Echo: after restart');
});

test('hub restart: nodes reconnect on their own and the fleet rebuilds from their inventories', async ({ page }) => {
  await fleet.stopHub();
  await fleet.startHub();
  const st = await fleet.waitFor((x) => x.nodes.filter((n) => n.online).length === 2 && x.sessions.some((s) => s.name === 'survivor'), 60_000, 'nodes reconnect to the new hub');
  expect(st.accounts.map((a) => a.name)).toContain('beta-acct');
  await login(page, fleet);
  const s = await fleet.session('survivor');
  await openSession(page, fleet, s.id);
  await expectScreen(page, /Echo: after restart/);
});

test('hub restart while a computer is away: its sessions stay listed, offline, and a prompt being written survives a reload', async ({ page }) => {
  const s = await fleet.session('survivor');
  await fleet.stopNode('beta');
  await fleet.stopHub();
  await fleet.startHub();
  const st = await fleet.waitFor((x) => x.sessions.some((y) => y.id === s.id), 60_000, 'the away computer\'s session, recalled');
  expect(st.nodes.find((n) => n.name === 'beta')?.online).toBe(false);
  expect(st.accounts.map((a) => a.name)).toContain('beta-acct');
  await login(page, fleet);
  await openPanel(page, 'computers');
  await expect(page.getByTestId('node-card-beta').getByTestId('node-online')).toHaveText(/offline/i);
  await fleet.startNode('beta');
  await expect.poll(async () => (await fleet.session('survivor'))?.state).toBe('idle');
  await openSession(page, fleet, s.id);
  await page.getByTestId('composer').fill('half a thought');
  await page.reload();
  await expect(page.getByTestId('composer')).toHaveValue('half a thought');
  // Sent, and the page left before the hub answers: it does not come back as a draft.
  await page.route('**/prompt', async (r) => { const res = await r.fetch(); await new Promise((ok) => setTimeout(ok, 1500)); await r.fulfill({ response: res }).catch(() => undefined); });
  await page.getByTestId('composer-send').click();
  await expect.poll(async () => (await fleet.session('survivor')).lastMessage).toBe('Echo: half a thought');
  await page.reload();
  await expect(page.getByTestId('composer')).toHaveValue('');
});

// The whole path. That an event alone, with no session change, reaches the disk is link.test.ts's.
test('hub down and node killed outright (every Windows stop): a turn that ended meanwhile is on the timeline', async () => {
  const s = await fleet.session('survivor');
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text: 'sleep 3000' });
  await fleet.stopHub();
  const outbox = path.join(fleet.nodes.get('beta')!.dataDir, 'outbox.json');
  await expect.poll(() => fs.existsSync(outbox) && fs.readFileSync(outbox, 'utf8').includes('hook.Stop')).toBe(true);
  await fleet.stopNode('beta', 'SIGKILL');
  await fleet.startHub();
  const stops = async () => (await fleet.ok<{ events: Array<{ kind: string }> }>('GET', `/api/sessions/${s.id}/events?limit=300`)).events.filter((e) => e.kind === 'hook.Stop').length;
  const before = await stops();
  await fleet.startNode('beta');
  await expect.poll(stops).toBe(before + 1);
  await expect.poll(async () => (await fleet.session('survivor')).state).toBe('idle');
  expect(fs.existsSync(outbox)).toBe(false);
});

test('crash: node killed with SIGKILL -> its claude children do not linger; restart resumes', async () => {
  const s = await fleet.session('survivor');
  const pid = s.pid!;
  expect(() => process.kill(pid, 0)).not.toThrow();
  await fleet.endNode('beta', 'SIGKILL');
  await fleet.gone('beta');
  // The PTY master closed with the daemon, so the child gets SIGHUP and exits.
  await expect.poll(() => { try { process.kill(pid, 0); return 'alive'; } catch { return 'gone'; } }).toBe('gone');
  await fleet.startNode('beta');
  await fleet.waitFor((st) => st.nodes.some((n) => n.name === 'beta' && n.online), 60_000, 'beta back');
  await expect.poll(async () => { const x = await fleet.session('survivor'); return x?.state === 'idle' && x.pid !== pid && x.pid != null; }).toBe(true);
  const ev = await fleet.ok<{ events: Array<{ kind: string; data: Record<string, unknown> }> }>('GET', `/api/sessions/${s.id}/events?limit=300`);
  expect(ev.events.filter((e) => e.kind === 'session.resumed').length).toBeGreaterThanOrEqual(2);
});

test('a restart in the middle of a turn, or of a question, is taken up again by the session itself, once and said so; cut twice within the hour, it asks the owner', async ({ page }) => {
  const turn = await fleet.readyWorker('beta', 'mid-turn'), asks = await fleet.readyWorker('beta', 'mid-question');
  const log = async (id: string) => (await fleet.ok<{ events: Array<{ kind: string; data: Record<string, unknown> }> }>('GET', `/api/sessions/${id}/events?limit=300`)).events;
  /** The notes that it was cut, as Claude Code took them. */
  const told = async (id: string) => (await log(id)).filter((e) => e.kind === 'hook.UserPromptSubmit' && /^\[Fleet\] This is Fleet itself, not the owner: your computer restarted/.test(String(e.data.prompt))).map((e) => String(e.data.prompt));
  const crash = async (busy: () => Promise<unknown>) => {
    await busy();
    await new Promise((r) => setTimeout(r, 1000)); // the node writes down what each session does a moment after it changed
    await fleet.stopNode('beta', 'SIGKILL');
    await fleet.startNode('beta');
  };
  const works = async (id: string, name: string) => { await fleet.ok('POST', `/api/sessions/${id}/prompt`, { text: 'sleep 600000' }); await expect.poll(async () => (await fleet.session(name)).state).toBe('busy'); };
  await login(page, fleet);
  await crash(async () => {
    await works(turn.id, 'mid-turn');
    await fleet.ok('POST', `/api/sessions/${asks.id}/prompt`, { text: 'create file cut.txt' });
    await expect.poll(async () => (await fleet.session('mid-question')).state).toBe('awaiting-permission');
  });
  await expect.poll(async () => [(await told(turn.id)).length, (await told(asks.id)).length]).toEqual([1, 1]);
  expect([(await told(turn.id))[0], (await told(asks.id))[0]].map((n) => /in the middle of your turn|while a question of yours waited/.exec(n)?.[0])).toEqual(['in the middle of your turn', 'while a question of yours waited']);
  await expect(page.getByTestId('toast').filter({ hasText: /go(es)? on by (itself|themselves)/ })).toHaveText(/2 sessions on beta go on by themselves/); // one for both
  for (const name of ['mid-turn', 'mid-question']) await expect.poll(async () => { const x = await fleet.session(name); return `${x.state}|${x.lastMessage}`; }).toMatch(/^idle\|Echo: \[Fleet\] This is Fleet itself/);
  // The one between turns as the computer went down is told nothing.
  const survivor = await fleet.session('survivor');
  expect([await told(survivor.id), (await log(survivor.id)).filter((e) => e.kind.startsWith('cut.'))]).toEqual([[], []]);

  await crash(() => works(turn.id, 'mid-turn'));
  const card = page.getByTestId('needs-you').getByTestId('decision-card').filter({ hasText: '«mid-turn» was cut twice within an hour by a restart of its computer. Should it go on?' });
  await expect(card).toBeVisible();
  await expect.poll(async () => (await fleet.session('mid-turn')).state).toBe('idle');
  expect([(await told(turn.id)).length, (await fleet.session('mid-turn')).lastPrompt]).toEqual([1, 'sleep 600000']);
  await card.getByTestId('card-option-go-on').click();
  await expect.poll(async () => (await fleet.session('mid-turn')).lastPrompt).toContain('Look at what is done, then go on');
  await openSession(page, fleet, turn.id);
  const events = page.getByTestId('session-events');
  for (const said of ['Its computer restarted in the middle of its turn', 'Goes on by itself with the work the restart cut', 'Asks you whether to go on with the work a restart cut']) await expect(events).toContainText(said);
});

test('a session whose conversation the owner had copied to another account goes on in the copy when it is started again, and as its computer restarts, with nothing asked; after a /clear, in what that began', async ({ page }) => {
  const [first, second] = [await fleet.account('beta-acct'), await fleet.loggedInAccount('beta', 'other-acct')];
  // Whom each is logged in as: with that, fake-claude asks whose a conversation is, as Claude Code does.
  for (const [a, email] of [[first, 'first@example.com'], [second, 'second@example.com']] as const) fs.writeFileSync(path.join(a.configDir, '.fake-credentials.json'), JSON.stringify({ email }));
  const s = await fleet.readyWorker('beta', 'copied', { accountId: first.id });
  const says = async (text: string) => { await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text }); await expect.poll(async () => { const x = await fleet.session('copied'); return `${x.state}|${x.lastMessage}`; }).toBe(`idle|Echo: ${text}`); };
  const file = async () => path.basename((await fleet.session('copied')).transcriptPath ?? '');
  await says('on the first account');
  await fleet.ok('POST', `/api/sessions/${s.id}/handoff`, { accountId: second.id });
  await login(page, fleet);
  await openSession(page, fleet, s.id);
  await expectScreen(page, /This session belongs to another account[^]*❯ Exit Claude Code/);
  await expect.poll(async () => (await fleet.session('copied')).gate, 'Fleet answers it not: it waits for the owner').toBe('other');
  await fleet.ok('POST', `/api/sessions/${s.id}/keys`, { keys: ['down', 'down', 'enter'] });
  await expect.poll(file).not.toBe(`${s.id}.jsonl`);
  await expect.poll(async () => (await fleet.session('copied')).state).toBe('idle');
  await says('in the copy');
  const copy = await file();
  /** It stands in the copy with all that was said, and at no question. */
  const goesOn = async () => {
    await expect.poll(async () => { const x = await fleet.session('copied'); return `${x.state}|${x.gate ?? ''}|${path.basename(x.transcriptPath ?? '')}`; }).toBe(`idle||${copy}`);
    await fleet.shows(s.id, 'Echo: in the copy');
    const { text } = await fleet.ok<{ text: string }>('GET', `/api/sessions/${s.id}/screen`);
    expect(text).toContain('Echo: on the first account');
    expect(text).not.toContain('belongs to another account');
  };

  await fleet.ok('DELETE', `/api/sessions/${s.id}`);
  await expect.poll(async () => (await fleet.session('copied')).state).toBe('exited');
  await expect(page.getByTestId('start-again')).not.toHaveAttribute('aria-disabled', 'true');
  await page.getByTestId('start-again').click();
  await goesOn();
  await expectScreen(page, /Echo: in the copy/);
  await fleet.stopNode('beta');
  await fleet.startNode('beta');
  await fleet.waitFor((st) => st.nodes.some((n) => n.name === 'beta' && n.online), 60_000, 'beta back');
  await goesOn();

  await fleet.typeLine(s.id, '/clear');
  await expect.poll(file).not.toBe(copy);
  const cleared = await file();
  await fleet.ok('DELETE', `/api/sessions/${s.id}`);
  await expect.poll(async () => (await fleet.session('copied')).state).toBe('exited');
  await fleet.ok('POST', `/api/sessions/${s.id}/start-again`, {});
  await expect.poll(async () => `${(await fleet.session('copied')).state}|${await file()}`, 'nothing was said since: it begins anew, and brings back nothing').toBe(`idle|${cleared}`);
  expect((await fleet.ok<{ text: string }>('GET', `/api/sessions/${s.id}/screen`)).text).not.toContain('Echo:');
});

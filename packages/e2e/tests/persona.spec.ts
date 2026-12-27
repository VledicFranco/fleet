// Who the commander is (V-10), end to end against fake-claude and a fake Gemini: with nobody chosen the page asks first,
// over the canvas; the owner chooses Aurora, makes their own over a built-in persona and switches back, from the page,
// and she takes each between turns as the same session with the same conversation, in that persona's name, voice and
// pictures; the supervisor's credential cannot; a hub restart and a broken file leave her who she is; the file may live
// outside the hub's data folder.
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import type { FleetEvent, PersonasInfo, SessionInfo } from '@fleet/protocol';
import { Fleet, humanWindowPassed } from '../src/harness.ts';
import { FakeGemini, FAKE_GEMINI_KEY } from '../src/fake-gemini.ts';
import { login, openPanel, openSession } from '../src/ui.ts';

let fleet: Fleet;
let gem: FakeGemini;
let file: string;

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  gem = await FakeGemini.start();
  fleet = await Fleet.start({ nodes: ['alpha'], chosen: null, hubEnv: { GEMINI_API_KEY: FAKE_GEMINI_KEY, FLEET_GEMINI_BASE_URL: `${gem.url}/v1beta`, FLEET_LYSICA_KEEP: 'on' } });
  file = path.join(fleet.dir, 'hub', 'persona.json');
  await fleet.loggedInAccount('alpha', 'main');
});
test.afterAll(async () => { await fleet?.stop(); await gem?.close(); });

const her = () => fleet.ok<{ name: string; voice: string; look: string; chosen: string | null; session: SessionInfo | null }>('GET', '/api/lysica');
const personas = () => fleet.ok<PersonasInfo>('GET', '/api/lysica/personas');
const idle = () => expect.poll(async () => (await her()).session?.state).toBe('idle');
/** The charter her node launched her with, as it keeps it. */
function charter(id: string): string {
  const saved = JSON.parse(fs.readFileSync(path.join(fleet.nodes.get('alpha')!.dataDir, 'state.json'), 'utf8')) as { sessions: Array<{ info: SessionInfo; extras?: { appendSystemPrompt?: string } }> };
  return saved.sessions.find((s) => s.info.id === id)?.extras?.appendSystemPrompt ?? '';
}
const says = async (text: string) => {
  const { id } = (await her()).session!;
  await fleet.ok('POST', `/api/sessions/${id}/prompt`, { text });
  await expect.poll(async () => (await her()).session?.lastMessage).toBe(`Echo: ${text}`);
  await idle();
};
/** The voice of her next spoken reply. */
async function voice(): Promise<string> {
  const wav = await fetch(`${fleet.url}/api/lysica/speech`, { method: 'POST', headers: { authorization: `Bearer ${fleet.ownerToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'hello' }) });
  expect(wav.status).toBe(200);
  return String((JSON.stringify(gem.to('tts').at(-1)!.body).match(/"voiceName":"(\w+)"/) ?? [])[1]);
}
/** Her name and the folder of the pictures her conversation shows of her, behind the tab of her name. */
async function panel(page: Page): Promise<{ name: string; art: string }> {
  await openPanel(page, 'lysica');
  await page.getByTestId('lys-tab-her').click();
  const face = page.locator('[data-testid="lys-avatar"] .ava-layer.on img.ava-base');
  await expect(face).toBeVisible();
  return { name: (await page.getByTestId('lys-name').textContent()) ?? '', art: (await face.getAttribute('src')) ?? '' };
}
/** A screenshot for review: animations settled and the pictures decoded, so it shows what the owner sees. */
async function shot(page: Page, name: string): Promise<void> {
  await page.waitForFunction(() => [...document.querySelectorAll('img')].every((i) => (i as HTMLImageElement).complete));
  await page.screenshot({ path: test.info().outputPath(name), animations: 'disabled' });
}

test('with nobody chosen she is the built-in Lysica, the hub says nobody chose, and nothing is written', async () => {
  await expect.poll(async () => (await her()).session?.gate).toBe('trust');
  const s = (await her()).session!;
  await fleet.ok('POST', `/api/sessions/${s.id}/trust`);
  await idle();
  const p = await personas();
  expect([p.chosen, p.inForce, p.problem]).toEqual([null, 'lysica', null]);
  expect(p.personas.map((x) => [x.id, x.name, x.look, x.voice])).toEqual([['lysica', 'Lysica', 'lysica', 'Leda'], ['aurora', 'Aurora', 'aurora', 'Vindemiatrix']]);
  expect(charter(s.id)).toMatch(/^<identity>\nYou are Lysica,/);
  expect(fs.existsSync(file)).toBe(false);
  await says('remember the harbour');
});

test('on the smallest phone both commanders are in sight over the conversation, each said in a few words', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await login(page, fleet);
  const lysica = page.getByTestId('persona-pick-lysica'), aurora = page.getByTestId('persona-pick-aurora');
  await expect(lysica).toHaveText(/^\s*LysicaA night-elf warrior\. Sharp, warm, a little wicked\.$/);
  await expect(aurora).toHaveText(/^\s*AuroraA stargazer\. Calm, exact, kind\.$/);
  await shot(page, 'choose-commander-phone.png');
  const dock = (await page.getByTestId('chat-pane').boundingBox())!;
  for (const one of [lysica, aurora]) { const b = (await one.boundingBox())!; expect(b.y + b.height).toBeLessThanOrEqual(dock.y); }
  await ctx.close();
});

test('V-10 AC-2: nobody chose, so the page asks who commands before anything else; Aurora is chosen in one tap, and she takes her name, voice and pictures as the same session', async ({ page }) => {
  const before = (await her()).session!;
  await login(page, fleet);
  const ask = page.getByTestId('choose-commander');
  await expect(ask).toBeVisible();
  await expect(page.getByTestId('persona-pick-lysica')).toContainText('Lysica');
  await expect(page.getByTestId('persona-pick-aurora').locator('img')).toHaveAttribute('src', /^\/aurora\/profile\.webp$/);
  await shot(page, 'choose-commander.png');
  // A file broken by hand while nobody chose: the question says so, and still asks (gone again before the choice).
  fs.writeFileSync(file, '{"chosen": ');
  await expect(ask.getByTestId('persona-problem')).toContainText('is not used');
  fs.rmSync(file);

  expect((await fleet.api('POST', '/api/lysica/personas/choose', { id: 'aurora' }, 'supervisor')).status).toBe(403);
  await page.getByTestId('persona-pick-aurora').click();
  await expect(ask).toBeHidden();
  expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ chosen: 'aurora', personas: [] });
  await expect(page.getByTestId('lys-face-name')).toHaveText('Aurora');

  // A persona other than the built-in Lysica opens with the note that her other layers outrank it: Aurora's too.
  await expect.poll(() => charter(before.id)).toMatch(/^The owner configured your name, identity or style\. [^\n]+\n\n<identity>\nYou are Aurora,/);
  await idle();
  expect(charter(before.id)).toContain('never handle credentials or tokens');
  expect(await her()).toMatchObject({ name: 'Aurora', voice: 'Vindemiatrix', look: 'aurora', chosen: 'aurora', session: { id: before.id, name: 'Lysica' } });
  const { events } = await fleet.ok<{ events: FleetEvent[] }>('GET', `/api/sessions/${before.id}/events?limit=200`);
  expect(events.filter((e) => e.kind === 'session.started').at(-1)?.data.resume).toBe(true);
  expect(events.some((e) => e.kind === 'hook.UserPromptSubmit' && JSON.stringify(e.data).includes('remember the harbour'))).toBe(true);
  expect((await fleet.state()).sessions.filter((s) => s.role === 'supervisor').length).toBe(1);
  expect(await voice()).toBe('Vindemiatrix');
  expect(await panel(page)).toEqual({ name: 'Aurora', art: expect.stringMatching(/^\/aurora\/avatar\//) });
  await shot(page, 'aurora-panel.png');
  const audit = await fleet.ok<{ events: FleetEvent[] }>('GET', '/api/audit?limit=80');
  expect(audit.events.find((e) => e.kind === 'audit.lysica.persona')).toMatchObject({ actor: 'human', data: { chosen: 'aurora', wasChosen: null } });
});

test('V-10 AC-1, AC-4: the owner makes their own commander over Aurora from her page, switches back to Lysica, and removes theirs: each one\'s name, voice and pictures, everywhere', async ({ page }) => {
  await login(page, fleet);
  await expect(page.getByTestId('choose-commander')).toBeHidden();
  await openPanel(page, 'lysica');
  await page.getByTestId('lys-tab-her').click();
  await page.getByTestId('lys-persona').click();
  await expect(page.getByTestId('persona-aurora')).toHaveAttribute('data-on', 'true');
  await expect(page.getByTestId('personas-dialog').locator('.btn-primary')).toHaveText(['Choose']); // a choice is the only thing to press here; the cross closes it
  await page.getByTestId('persona-new').click();
  await page.getByTestId('persona-base-aurora').click();
  await page.getByTestId('persona-name').fill('Nova');
  await page.getByTestId('persona-identity').fill('A calm lighthouse keeper who has seen every storm.');
  await page.getByTestId('persona-voice').fill('Kore');
  await shot(page, 'persona-form.png');
  await page.getByTestId('persona-save').click();
  await expect(page.getByTestId('persona-form')).toBeHidden();
  await expect(page.getByTestId('persona-nova')).toHaveAttribute('data-on', 'true');
  await page.getByTestId('modal-close').click();

  const mine = await personas();
  expect([mine.chosen, mine.personas.at(-1)]).toEqual(['nova', expect.objectContaining({ id: 'nova', base: 'aurora', look: 'aurora', name: 'Nova', voice: 'Kore', own: { name: 'Nova', identity: 'A calm lighthouse keeper who has seen every storm.', voice: 'Kore' } })]);
  await expect(page.getByTestId('lys-name')).toHaveText('Nova');
  await expect(page.getByTestId('nav-lysica')).toHaveAttribute('aria-label', 'Nova');
  // The tab that holds her is called by her name; her line stands under the conversation.
  await expect(page.getByTestId('lys-tab-her')).toHaveText('Nova');
  await page.getByTestId('lys-tab-chat').click();
  await expect(page.locator('textarea[aria-label="Tell Nova what you need"]')).toBeVisible();
  const s = (await her()).session!;
  await expect.poll(() => charter(s.id)).toContain('You are Nova,');
  await idle();
  expect(charter(s.id)).toContain('A calm lighthouse keeper');
  expect(await voice()).toBe('Kore');
  expect((await panel(page)).art).toMatch(/^\/aurora\//);

  // Changed from her form, then put back as she was from its toast: the record holds what each change replaced.
  const nova = async () => (await personas()).personas.find((p) => p.id === 'nova')?.identity;
  await page.getByTestId('lys-persona').click();
  await page.getByTestId('persona-edit-nova').click();
  await page.getByTestId('persona-identity').fill('A keeper of a different light.');
  await page.getByTestId('persona-save').click();
  await expect(page.getByTestId('persona-form')).toBeHidden();
  expect(await nova()).toBe('A keeper of a different light.');
  await page.getByTestId('toast-undo').click();
  await expect.poll(nova).toBe('A calm lighthouse keeper who has seen every storm.');
  const saves = (await fleet.ok<{ events: FleetEvent[] }>('GET', '/api/audit?limit=80')).events.filter((e) => e.kind === 'audit.lysica.persona' && e.data.act === 'save');
  expect(saves[0].data).toMatchObject({ id: 'nova', replaced: { identity: 'A keeper of a different light.' } });
  expect(saves[1].data).toMatchObject({ id: 'nova', replaced: { identity: 'A calm lighthouse keeper who has seen every storm.' } });
  await page.getByTestId('modal-close').click();

  await page.getByTestId('lys-persona').click();
  await page.getByTestId('persona-choose-lysica').click();
  await expect(page.getByTestId('persona-lysica')).toHaveAttribute('data-on', 'true');
  await shot(page, 'personas-dialog.png');
  await page.getByTestId('persona-remove-nova').click();
  await expect(page.getByTestId('persona-nova')).toHaveCount(0);
  await page.getByTestId('modal-close').click();
  expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ chosen: 'lysica', personas: [] });
  expect(await panel(page)).toEqual({ name: 'Lysica', art: expect.stringMatching(/^\/lysica\/avatar\//) });
  await expect.poll(() => charter(s.id)).toMatch(/^<identity>\nYou are Lysica,/);
  await idle();
  expect(await voice()).toBe('Leda');
});

test('a hub restart keeps her choice; a file broken by hand stops nothing and changes nothing, after a restart either', async () => {
  await fleet.ok('POST', '/api/lysica/personas', { persona: { base: 'aurora', name: 'Nova', voice: 'Kore' }, choose: true });
  const before = (await her()).session!;
  await expect.poll(() => charter(before.id)).toContain('You are Nova,');
  await idle();
  const refreshes = async () => (await fleet.ok<{ events: FleetEvent[] }>('GET', '/api/audit?limit=200')).events.filter((e) => e.kind === 'audit.lysica.refresh').length;
  const n = await refreshes();
  const restart = async () => {
    await fleet.stopHub();
    await fleet.startHub();
    await fleet.waitFor((st) => st.nodes.some((x) => x.name === 'alpha' && x.online), 60_000, 'alpha back online');
    await expect.poll(async () => (await her()).session?.id).toBe(before.id);
    expect(await her()).toMatchObject({ name: 'Nova', voice: 'Kore', look: 'aurora', chosen: 'nova' });
  };
  await restart();

  fs.writeFileSync(file, '{"chosen": "nov');
  expect((await personas()).problem).toContain('is not used');
  await restart();
  await idle();
  await says('still there');
  // Longer than the typing window and the keeper's 5 s step: an unwanted refresh would have come by now.
  await new Promise((r) => setTimeout(r, 8000));
  expect(await refreshes()).toBe(n);
  expect(await her()).toMatchObject({ name: 'Nova', session: { id: before.id, state: 'idle' } });
  expect((await fleet.state()).sessions.filter((s) => s.role === 'supervisor').length).toBe(1);
});

test('the owner keeps her persona file where they want (FLEET_LYSICA_PERSONA): that one is read and changed, no other', async () => {
  const own = path.join(fleet.dir, 'owner', 'her.json');
  const left = fs.readFileSync(file, 'utf8');
  fs.mkdirSync(path.dirname(own));
  fs.writeFileSync(own, JSON.stringify({ name: 'Mira' }));
  await fleet.stopHub();
  fleet.hubEnv.FLEET_LYSICA_PERSONA = own;
  await fleet.startHub();
  expect(await personas()).toMatchObject({ chosen: 'custom', inForce: 'custom', problem: null });
  await fleet.ok('POST', '/api/lysica/personas/choose', { id: 'aurora' });
  expect(JSON.parse(fs.readFileSync(own, 'utf8'))).toEqual({ chosen: 'aurora', personas: [{ id: 'custom', base: 'lysica', name: 'Mira' }] });
  expect(fs.readFileSync(file, 'utf8')).toBe(left);
});

test('V-10 AC-1: while the drive her persona file is on is not connected she stays who the owner chose, and the page says why; back, it is as it was', async ({ page }) => {
  const drive = path.join(fleet.dir, 'owner'), away = path.join(fleet.dir, 'unplugged');
  const last = Math.max(...(await fleet.state()).events.map((e) => e.id));
  const told = async () => (await fleet.state()).events.filter((e) => e.id > last && e.kind === 'lysica.persona.failed').length;
  fs.renameSync(drive, away);
  try {
    expect(await personas()).toMatchObject({ chosen: 'aurora', inForce: 'aurora', problem: expect.stringContaining('its folder is not there') });
    expect((await her()).name).toBe('Aurora');
    expect((await fleet.api('POST', '/api/lysica/personas/choose', { id: 'lysica' })).status).toBe(500);
    expect(fs.existsSync(drive)).toBe(false);
    expect(await told(), 'once, however often it is read').toBe(1);
    await login(page, fleet);
    expect((await panel(page)).name).toBe('Aurora');
    await page.getByTestId('lys-persona').click();
    await expect(page.getByTestId('persona-problem')).toContainText('its folder is not there');
  } finally { fs.renameSync(away, drive); }
  expect(await personas()).toMatchObject({ chosen: 'aurora', inForce: 'aurora', problem: null });
});

test('a yes shows what it allows as it is: with Aurora commanding, a session\'s question keeps the word "Lysica" on its card and in the tray', async ({ page }) => {
  await fleet.ok('POST', '/api/lysica/personas/choose', { id: 'aurora' });
  // The test before restarted the hub: its computer is back first.
  await fleet.waitFor((st) => st.nodes.some((n) => n.name === 'alpha' && n.online), 60_000, 'alpha back');
  const w = await fleet.readyWorker('alpha', 'notes', { accountId: (await fleet.account('main')).id });
  // The owner watches as the question comes: the page knows who commands before the card shows it (a card drawn earlier
  // would not have her name to put in, and would prove nothing).
  await login(page, fleet);
  await expect(page.getByTestId('nav-lysica')).toHaveAttribute('aria-label', /Aurora/);
  // Her prompt to a worker she does not drive waits as a suggestion; the card's flag says whose, in Fleet's own words.
  await fleet.ok('POST', `/api/sessions/${w.id}/grant`, { grant: 'observe' });
  // readyWorker answered the folder's trust as the owner: past that typing window, the supervisor is heard.
  await humanWindowPassed();
  const said = await fleet.api<{ error?: string }>('POST', `/api/sessions/${w.id}/prompt`, { text: 'Note the file in the log' }, 'supervisor');
  expect([said.status, said.data.error]).toEqual([202, undefined]);
  // A file whose name holds her old name: what the owner says yes to is that file, not one named after Aurora.
  await fleet.ok('POST', `/api/sessions/${w.id}/prompt`, { text: 'create file Lysica-notes.txt' });
  await fleet.waitFor((s) => s.sessions.some((x) => x.id === w.id && x.state === 'awaiting-permission'), 60_000, 'the question');
  const tray = page.getByTestId('needs-you');
  await expect(tray).toContainText('Lysica-notes.txt');
  await expect(page.getByTestId('session-card-notes').getByTestId('last-message')).toContainText('Lysica-notes.txt');
  for (const where of [tray, page.getByTestId('session-card-notes')]) await expect(where).not.toContainText('Aurora-notes');
  const flag = page.getByTestId('session-card-notes').getByTestId('suggestion-count');
  await expect(flag).toHaveAttribute('title', 'Aurora\'s suggestions waiting');
  // Fleet's own words on that card follow a switch, though nothing of the card itself changed.
  await fleet.ok('POST', '/api/lysica/personas/choose', { id: 'lysica' });
  await expect(page.getByTestId('nav-lysica')).toHaveAttribute('aria-label', /Lysica/);
  await expect(flag).toHaveAttribute('title', 'Lysica\'s suggestions waiting');
});

test('with Aurora commanding, her own session\'s page says her name; the session keeps the name the keeper finds', async ({ page }) => {
  await idle();
  const id = (await her()).session!.id;
  await fleet.ok('POST', '/api/lysica/personas/choose', { id: 'aurora' });
  // She takes Aurora between turns, as the same session: once her charter says so and she is idle, nothing moves her.
  await expect.poll(() => charter(id)).toMatch(/You are Aurora,/);
  await idle();
  expect((await her()).session).toMatchObject({ id, name: 'Lysica' });
  await login(page, fleet);
  await openSession(page, fleet, id);
  await expect(page.getByTestId('session-name')).toHaveText('Aurora');
  await expect(page.locator('.term-title')).toHaveText(/ — Aurora$/);
});

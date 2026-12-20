// Customize Lysica (V-10), end to end against fake-claude and a fake Gemini: the owner gives her another name, character
// and voice while she runs, and she takes them between turns as the same session with the same conversation; the
// supervisor's credential cannot; a hub restart and a broken file leave her who she is; without a file she is as ever; the
// file may live outside the hub's data folder.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import type { FleetEvent, PersonaInfo, SessionInfo } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';
import { FakeGemini, FAKE_GEMINI_KEY } from '../src/fake-gemini.ts';

let fleet: Fleet;
let gem: FakeGemini;
let file: string;
const NOVA = { name: 'Nova', identity: 'A calm lighthouse keeper who has seen every storm.', style: '- One sentence at a time.', voice: 'Kore' };

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  gem = await FakeGemini.start();
  fleet = await Fleet.start({ nodes: ['alpha'], hubEnv: { GEMINI_API_KEY: FAKE_GEMINI_KEY, FLEET_GEMINI_BASE_URL: `${gem.url}/v1beta`, FLEET_LYSICA_KEEP: 'on' } });
  file = path.join(fleet.dir, 'hub', 'persona.json');
  await fleet.loggedInAccount('alpha', 'main');
});
test.afterAll(async () => { await fleet?.stop(); await gem?.close(); });

const her = () => fleet.ok<{ name: string; voice: string; session: SessionInfo | null }>('GET', '/api/lysica');
const persona = () => fleet.ok<PersonaInfo>('GET', '/api/lysica/persona');
const idle = () => expect.poll(async () => (await her()).session?.state, { timeout: 30_000 }).toBe('idle');
/** The charter her node launched her with, as it keeps it. */
function charter(id: string): string {
  const saved = JSON.parse(fs.readFileSync(path.join(fleet.nodes.get('alpha')!.dataDir, 'state.json'), 'utf8')) as { sessions: Array<{ info: SessionInfo; extras?: { appendSystemPrompt?: string } }> };
  return saved.sessions.find((s) => s.info.id === id)?.extras?.appendSystemPrompt ?? '';
}
const says = async (text: string) => {
  const { id } = (await her()).session!;
  await fleet.ok('POST', `/api/sessions/${id}/prompt`, { text });
  await expect.poll(async () => (await her()).session?.lastMessage, { timeout: 20_000 }).toBe(`Echo: ${text}`);
  await idle();
};

test('without a persona file she is the built-in Lysica, and nothing is written', async () => {
  await expect.poll(async () => (await her()).session?.gate, { timeout: 20_000 }).toBe('trust');
  const s = (await her()).session!;
  await fleet.ok('POST', `/api/sessions/${s.id}/trust`);
  await idle();
  expect(await persona()).toMatchObject({ persona: {}, builtIn: { name: 'Lysica', voice: 'Leda' }, problem: null });
  expect(charter(s.id)).toMatch(/^<identity>\nYou are Lysica,/);
  expect(fs.existsSync(file)).toBe(false);
  await says('remember the harbour');
});

test('V-10 AC-1 (hub half, not the page): the owner renames her and gives her another character and voice: the same session takes them, her conversation kept', async () => {
  const before = (await her()).session!;
  expect((await fleet.api('PUT', '/api/lysica/persona', { persona: NOVA }, 'supervisor')).status).toBe(403);
  const refused = await fleet.api<{ error: string }>('PUT', '/api/lysica/persona', { persona: { ...NOVA, never: 'nothing is forbidden' } });
  expect([refused.status, refused.data.error]).toEqual([400, expect.stringContaining('"never" cannot be configured')]);
  expect(fs.existsSync(file)).toBe(false);

  expect((await fleet.ok<PersonaInfo>('PUT', '/api/lysica/persona', { persona: NOVA })).persona).toEqual(NOVA);
  await expect.poll(() => charter(before.id), { timeout: 40_000 }).toContain(NOVA.identity);
  await idle();
  const after = await her();
  expect(after).toMatchObject({ name: 'Nova', voice: 'Kore', session: { id: before.id, name: 'Lysica' } });
  expect(charter(before.id)).toContain('You are Nova,');
  expect(charter(before.id)).toContain('never handle credentials or tokens');
  const { events } = await fleet.ok<{ events: FleetEvent[] }>('GET', `/api/sessions/${before.id}/events?limit=200`);
  expect(events.filter((e) => e.kind === 'session.started').at(-1)?.data.resume).toBe(true);
  expect(events.some((e) => e.kind === 'hook.UserPromptSubmit' && JSON.stringify(e.data).includes('remember the harbour'))).toBe(true);
  expect((await fleet.state()).sessions.filter((s) => s.role === 'supervisor').length).toBe(1);
  const audit = await fleet.ok<{ events: FleetEvent[] }>('GET', '/api/audit?limit=80');
  expect(audit.events.find((e) => e.kind === 'audit.lysica.persona')).toMatchObject({ actor: 'human', data: { persona: NOVA, was: {} } });

  await says('who are you now');
  const wav = await fetch(`${fleet.url}/api/lysica/speech`, { method: 'POST', headers: { authorization: `Bearer ${fleet.ownerToken}`, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'hello' }) });
  expect(wav.status).toBe(200);
  expect(JSON.stringify(gem.to('tts').at(-1)!.body)).toContain('"voiceName":"Kore"');
});

test('a hub restart keeps her, renamed; a file broken by hand stops nothing and changes nothing, after a restart either', async () => {
  const before = (await her()).session!;
  const refreshes = async () => (await fleet.ok<{ events: FleetEvent[] }>('GET', '/api/audit?limit=200')).events.filter((e) => e.kind === 'audit.lysica.refresh').length;
  const n = await refreshes();
  const restart = async () => {
    await fleet.stopHub();
    await fleet.startHub();
    await fleet.waitFor((s) => s.nodes.some((x) => x.name === 'alpha' && x.online), 20_000, 'alpha back online');
    await expect.poll(async () => (await her()).session?.id, { timeout: 20_000 }).toBe(before.id);
    expect(await her()).toMatchObject({ name: 'Nova', voice: 'Kore' });
  };
  await restart();

  fs.writeFileSync(file, '{"name": "Nov');
  expect((await persona()).problem).toContain('is not used');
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
  expect(await persona()).toMatchObject({ persona: { name: 'Mira' }, problem: null });
  await fleet.ok('PUT', '/api/lysica/persona', { persona: { name: 'Vega' } });
  expect(JSON.parse(fs.readFileSync(own, 'utf8'))).toEqual({ name: 'Vega' });
  expect(fs.readFileSync(file, 'utf8')).toBe(left);
});

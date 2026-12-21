// Lysica's working memory (A-17) end to end: her conversation is reset (the owner's /clear, a compaction, a new process)
// and what she knows at its first prompt is what Fleet's records say. fake-claude answers the prompt `context` with what
// its SessionStart hooks told it, as Claude Code's model would know it.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FleetEvent, SessionInfo } from '@fleet/protocol';
import { Fleet } from '../src/harness.ts';

const log = path.join(fs.realpathSync(os.tmpdir()), `fleet-e2e-digest-${process.pid}.log`);
let fleet: Fleet;
let lysica: SessionInfo;
let worker: SessionInfo;
const HEAD = 'Fleet\'s digest, built ';

const events = async (s: SessionInfo, kind: string) => (await fleet.ok<{ events: FleetEvent[] }>('GET', `/api/sessions/${s.id}/events?limit=500`)).events.filter((e) => e.kind === kind);
/** How much of an answer its Stop event carries (node session/signals.ts); the session has all of it. */
const STOP_CUT = 4000;
/**
 * The owner says something to a session; its answer, whole: read from the session once the session has the answer the
 * turn's Stop event carried. The node sends an event at once and a session's change in its next batch (daemon.ts), so
 * the hub has the Stop a moment before the answer. Read as soon as the Stop showed, the session gave the answer before
 * this one every time that batch was held back a second. A failure under load in local CI on 1352ffca («Expected: 1,
 * Received: 0» after a /clear) matches it, though that run alone cannot tell it from a digest dropped on its way: the
 * /clear test now says how many digests the hub handed out, so the next failure tells the two apart.
 */
async function says(s: SessionInfo, text: string): Promise<string> {
  let stops: FleetEvent[] = [];
  const before = (await events(s, 'hook.Stop')).length;
  await fleet.ok('POST', `/api/sessions/${s.id}/prompt`, { text });
  await expect.poll(async () => (stops = await events(s, 'hook.Stop')).length, { timeout: 20_000 }).toBe(before + 1);
  const said = String(stops.at(-1)!.data.lastMessage ?? '');
  let answer = '';
  await expect.poll(async () => (answer = (await fleet.state()).sessions.find((x) => x.id === s.id)?.lastMessage ?? '').slice(0, STOP_CUT), { timeout: 20_000, message: 'the session has the answer its Stop carried' }).toBe(said);
  return answer;
}
/** The owner types a command in a session's terminal; resolves once Claude Code has started the conversation it leaves. */
async function types(s: SessionInfo, command: string, source: string): Promise<void> {
  const starts = async () => (await events(s, 'hook.SessionStart')).filter((e) => e.data.source === source).length;
  const before = await starts();
  await fleet.ok('POST', `/api/sessions/${s.id}/keys`, { data: command });
  await fleet.ok('POST', `/api/sessions/${s.id}/keys`, { keys: ['enter'] });
  await expect.poll(starts, { timeout: 20_000 }).toBe(before + 1);
}
const digests = (told: string) => told.split(HEAD).length - 1;
/** How many digests the hub handed out for her conversations started so (`memory.read` with `digest`, hub digest/digest.ts). */
const handed = async (source: string) => (await events(lysica, 'memory.read')).filter((e) => e.data?.digest === source).length;
/** Her process ends and the hub's keeper brings her back, as the same session. */
async function backAgain(end: () => Promise<unknown>): Promise<void> {
  const before = (await events(lysica, 'hook.SessionStart')).length;
  await end();
  await expect.poll(async () => (await events(lysica, 'hook.SessionStart')).length, { timeout: 40_000 }).toBe(before + 1);
  await fleet.waitFor((s) => s.sessions.some((x) => x.id === lysica.id && x.state === 'idle'), 20_000, 'Lysica idle');
}

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['alpha'], hubEnv: { FLEET_LYSICA_KEEP: 'on' }, nodeEnv: { FAKE_CLAUDE_LOG: log } });
  await fleet.loggedInAccount('alpha', 'main');
  const st = await fleet.waitFor((s) => s.sessions.some((x) => x.role === 'supervisor' && x.gate === 'trust'), 20_000, 'Lysica at her trust gate');
  lysica = st.sessions.find((x) => x.role === 'supervisor')!;
  await fleet.ok('POST', `/api/sessions/${lysica.id}/keys`, { keys: ['down', 'enter'] });
  await fleet.waitFor((s) => s.sessions.some((x) => x.id === lysica.id && x.state === 'idle'), 20_000, 'Lysica idle');
  worker = await fleet.readyWorker('alpha', 'builder');
});
test.afterAll(async () => { await fleet?.stop(); fs.rmSync(log, { force: true }); });

test('A-17 AC-1: a resume with her context whole tells her nothing twice; one after something happened tells her that', async () => {
  expect(digests(await says(lysica, 'context')), 'told once, as she started').toBe(1);
  await backAgain(() => fleet.ok('DELETE', `/api/sessions/${lysica.id}`));
  expect(digests(await says(lysica, 'context')), 'she still has it, and nothing is new').toBe(1);

  await fleet.ok('POST', '/api/workstreams', { objective: 'Two weeks away in March', done: 'we are back home' });
  await backAgain(() => fleet.ok('DELETE', `/api/sessions/${lysica.id}`));
  const told = await says(lysica, 'context');
  expect(digests(told)).toBe(2);
  expect(told.split(HEAD).at(-1)).toContain('«Two weeks away in March»');
});

test('A-17 AC-1, AC-2: after a /clear she knows what waits, the open work and what the owner last said, within its size; a worker is told nothing', async () => {
  // Longer than her computer records of a prompt: it is the owner's by all its words, which it hands the hub (A-17, «Who sent a prompt»).
  const list = 'A line of the list for the trip.\n'.repeat(80);
  await says(lysica, list);
  await says(lysica, 'Book the window seats, please');
  expect((await fleet.api('POST', `/api/sessions/${worker.id}/prompt`, { text: 'Run the tests again' }, 'supervisor')).status).toBe(202);
  const cwd = path.join(fleet.root('alpha'), 'proj');
  expect((await fleet.api('POST', '/api/tasks', { objective: 'Compare the flights', output: 'a table', nodeId: await fleet.nodeId('alpha'), cwd, done: { kind: 'owner' } }, 'supervisor')).status).toBe(200);

  await types(lysica, '/clear', 'clear');
  const told = await says(lysica, 'context');
  expect(digests(told), `the old conversation is gone (the hub handed out ${await handed('clear')} digest for a /clear: 0, it gave none; 1, it was lost on its way)`).toBe(1);
  expect(told.length).toBeLessThanOrEqual(8000);
  expect(told).toMatch(/suggestion \d+, a prompt for session \S+, [^\n]*: «Run the tests again»/);
  expect(told).toMatch(/workstream 1: «Two weeks away in March»/);
  expect(told).toMatch(/task \d+, [^\n]*: «Compare the flights»/);
  expect(told).toMatch(/## What the owner last said to you, newest first[^\n]*\n- [^\n]*: «Book the window seats, please»/);
  const found = await fleet.api<{ hits: Array<{ text: string }> }>('GET', '/api/memory/search?only=owner&limit=2', undefined, 'supervisor');
  expect(found.data.hits.map((h) => h.text), '«the last thing I told you», by her tool').toEqual(['context', 'Book the window seats, please']);
  const all = await fleet.api<{ hits: Array<{ text: string }> }>('GET', '/api/memory/search?only=owner&limit=20', undefined, 'supervisor');
  expect(all.data.hits.some((h) => h.text.includes('A line of the list for the trip.')), 'the long one is the owner\'s too').toBe(true);

  await types(worker, '/clear', 'clear');
  expect(await says(worker, 'context')).toBe('(no context)');
});

test('A-17 AC-1: after a compaction she is told again, for only a summary is left of what she knew', async () => {
  await says(lysica, 'And a quiet room');
  await types(lysica, '/compact', 'compact');
  const told = await says(lysica, 'context');
  expect(digests(told)).toBe(1);
  expect(told).toContain('«And a quiet room»');
});

test('with the hub away she starts all the same, and can ask for it once it is back', async () => {
  const before = (await events(lysica, 'hook.SessionStart')).length;
  await fleet.stopNode('alpha');
  await fleet.stopHub();
  const hooksDone = () => fs.readFileSync(log, 'utf8').split('hook SessionStart').length;
  const ran = hooksDone();
  await fleet.startNode('alpha');
  await expect.poll(hooksDone, { timeout: 40_000, message: 'both conversations started, with no hub anywhere' }).toBeGreaterThanOrEqual(ran + 2);
  await fleet.startHub();
  await expect.poll(async () => (await events(lysica, 'hook.SessionStart')).length, { timeout: 40_000 }).toBeGreaterThan(before);
  await fleet.waitFor((s) => s.sessions.some((x) => x.id === lysica.id && x.state === 'idle'), 30_000, 'Lysica idle');
  expect(await says(lysica, 'hello')).toBe('Echo: hello');
  expect((await fleet.api<{ text: string }>('GET', '/api/lysica/digest', undefined, 'supervisor')).data.text).toContain('«And a quiet room»');
});

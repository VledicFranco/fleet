// A new worker gets its first task, against a box drawn as Claude Code 2.1.358 draws it (a dim hint under the terminal's own cursor): however late the owner answers what it asks
// first; and where it cannot go in, it is kept on the worker's page, to be sent from there. Its time is short here (FLEET_FIRST_PROMPT_MS; 5 minutes unless set).
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import type { SessionInfo } from '@fleet/protocol';
import { Fleet, humanWindowPassed } from '../src/harness.ts';
import { expectScreen, login, openSession, picture } from '../src/ui.ts';

const LIMIT_MS = 8000;
const HINT = /^❯ Try "how does <filepath> work\?"$/m;
let fleet: Fleet;
test.beforeAll(async () => {
  fleet = await Fleet.start({ nodes: ['desk'], nodeEnv: { FLEET_FIRST_PROMPT_MS: String(LIMIT_MS) } });
  await fleet.loggedInAccount('desk', 'main');
});
test.afterAll(async () => { await fleet?.stop(); });

/** Lysica starts a worker in a folder nobody has said yes to yet: it stands at Claude Code's question about that folder. */
async function spawned(name: string, prompt?: string): Promise<SessionInfo> {
  const cwd = path.join(fleet.root('desk'), name);
  fs.mkdirSync(cwd, { recursive: true });
  const { data: w } = await fleet.api<SessionInfo>('POST', '/api/sessions', { nodeId: await fleet.nodeId('desk'), cwd, name, prompt }, 'supervisor');
  await fleet.waitFor((st) => st.sessions.some((x) => x.id === w.id && x.gate === 'trust'), 60_000, 'its trust question');
  return w;
}
const trust = async (page: Page, w: SessionInfo) => { await login(page, fleet); await openSession(page, fleet, w.id); await page.getByTestId('trust-folder').click(); };
const now = async (w: SessionInfo) => (await fleet.state()).sessions.find((x) => x.id === w.id)!;
const told = async (w: SessionInfo) => (await fleet.state()).events.filter((e) => e.sessionId === w.id && e.kind.startsWith('session.initial-prompt')).map((e) => e.kind);

test('a worker that Lysica starts with a task, in a folder it asks about, has its task though the owner says yes later than the time the task may wait', async ({ page }) => {
  const w = await spawned('late', 'summarize the repo');
  await new Promise((r) => setTimeout(r, LIMIT_MS + 2000));
  expect([await told(w), (await now(w)).firstPrompt], 'the time at the question is not the task\'s').toEqual([[], { text: 'summarize the repo', why: null }]);
  await trust(page, w);
  await expect(page.getByTestId('session-last-message')).toContainText('Echo: summarize the repo');
  await expect(page.getByTestId('first-prompt')).toHaveCount(0);
  expect([await told(w), (await now(w)).firstPrompt ?? null]).toEqual([['session.initial-prompt'], null]);
});

test('a prompt of Lysica\'s reaches a worker whose prompt box holds only Claude Code\'s hint', async ({ page }) => {
  const w = await spawned('hinted');
  await trust(page, w);
  await expectScreen(page, HINT);
  await fleet.ok('POST', `/api/sessions/${w.id}/grant`, { grant: 'drive' });
  await humanWindowPassed();
  const r = await fleet.api<{ accepted?: boolean; error?: string }>('POST', `/api/sessions/${w.id}/prompt`, { text: 'run the tests' }, 'supervisor');
  expect([r.data.error, r.data.accepted]).toEqual([undefined, true]);
  await expect(page.getByTestId('session-last-message')).toContainText('Echo: run the tests');
});

test('a task that cannot go in, as the owner writes in that worker\'s box, is not lost: its page says why and has the words, and the owner sends them from there', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const w = await spawned('taken', 'write the notes');
  await fleet.ok('POST', `/api/sessions/${w.id}/keys`, { keys: ['down', 'enter', 'not yet'] });
  await login(page, fleet);
  await openSession(page, fleet, w.id);
  await expectScreen(page, /^❯ not yet$/m);
  const banner = page.getByTestId('first-prompt');
  await expect(banner).toContainText('It has not had its first task. It has words in its prompt box that are not part of this', { timeout: 60_000 });
  await expect(banner).toContainText('write the notes');
  await picture(page, 'first-task-unsent.png');
  await fleet.ok('POST', `/api/sessions/${w.id}/keys`, { keys: ['enter'] });
  await expect(page.getByTestId('session-last-message')).toContainText('Echo: not yet');
  await banner.getByTestId('first-prompt-use').click();
  await expect(page.getByTestId('composer')).toHaveValue('write the notes');
  await page.getByTestId('composer-send').click();
  await expect(page.getByTestId('session-last-message')).toContainText('Echo: write the notes');
  await expect(banner).toHaveCount(0);
});

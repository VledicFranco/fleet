// A program in a session asks the terminal that shows it (where the cursor is, what it is, a colour): the page does not send xterm's answer, so no such question
// is taken for the owner's typing (H-20). What xterm answers, question by question, and what of its own still goes in: web/src/session/terminal.test.ts.
import { test, expect } from '@playwright/test';
import { decodeTermFrame } from '@fleet/protocol';
import fs from 'node:fs';
import path from 'node:path';
import { Fleet } from '../src/harness.ts';
import { expectScreen, login, openSession } from '../src/ui.ts';

/** The cursor in a row where its place is no key's bytes; then where it is, what the terminal is, a mode, and a colour, the one of these that a Windows console hands on to the page and does not answer itself. */
const QUESTIONS = '\x1b[12;40H\x1b[6n\x1b[c\x1b[?2026$p\x1b]4;1;?\x07';
let fleet: Fleet;
test.beforeAll(async () => {
  fleet = await Fleet.start({
    nodes: ['alpha'],
    // Keys of the owner's keep her out for a minute: an answer that counted as one would refuse her for certain, not only where she is quick.
    hubEnv: { FLEET_HUMAN_ACTIVE_MS: '60000' },
    nodeEnv: { FAKE_CLAUDE_ANSWERS: JSON.stringify({ 'ask the terminal': [`print ${QUESTIONS}`, 'say The terminal was asked.'] }) },
  });
  await fleet.loggedInAccount('alpha', 'main');
});
test.afterAll(async () => { await fleet?.stop(); });

test('H-20 AC-1, AC-2: a worker prints questions to its terminal while the page shows it: the page answers none, and Lysica can still prompt it; a key of the owner\'s keeps her out', async ({ page }) => {
  const cwd = path.join(fleet.root('alpha'), 'asker'), sent: string[] = [], shown: string[] = [];
  fs.mkdirSync(cwd);
  const { id } = await fleet.ok<{ id: string }>('POST', '/api/sessions', { nodeId: await fleet.nodeId('alpha'), cwd, name: 'asker' });
  const is = (what: string, pred: (s: { gate?: string | null; state: string }) => boolean) => fleet.waitFor((st) => st.sessions.some((s) => s.id === id && pred(s)), 60_000, what);
  await is('its gate', (s) => s.gate === 'trust');
  // The button's yes: keys in its terminal would be the owner writing there.
  await fleet.ok('POST', `/api/sessions/${id}/trust`);
  await is('it is idle', (s) => s.state === 'idle');
  await fleet.ok('POST', `/api/sessions/${id}/grant`, { grant: 'drive' });
  page.on('websocket', (ws) => {
    ws.on('framesent', ({ payload }) => { const m = typeof payload === 'string' ? JSON.parse(payload) as { t: string; data: string } : null; if (m?.t === 'input') sent.push(m.data); });
    ws.on('framereceived', ({ payload }) => { if (typeof payload !== 'string') shown.push(decodeTermFrame(payload)?.data ?? ''); });
  });
  /** What went in from the page but for focus reports, which a Windows console turns on by itself: the page then sends one with nobody near it, and it counts as nothing. */
  const went = () => sent.filter((data) => !/^\x1b\[[IO]$/.test(data));
  const she = (text: string) => fleet.api('POST', `/api/sessions/${id}/prompt`, { text }, 'supervisor');
  await login(page, fleet);
  await openSession(page, fleet, id);
  await expectScreen(page, /\? for shortcuts/); // the page has the terminal as it stands: what is printed from here on reaches the page's own xterm

  expect((await she('ask the terminal')).status).toBe(200);
  await expectScreen(page, /The terminal was asked\./);
  expect(shown.join(''), 'the page\'s xterm was asked').toContain(']4;1;?');
  await is('its turn is over', (s) => s.state === 'idle');
  // Soft, so that a run that fails here still says whether she was kept out.
  expect.soft(went(), 'the page answered none of it').toEqual([]);
  expect(await she('Also update the changelog.')).toMatchObject({ status: 200, data: { accepted: true } });
  await expectScreen(page, /Echo: Also update the changelog\./);

  await page.locator('.term-pane .xterm').click();
  await page.keyboard.press('ArrowRight');
  await expect.poll(went, 'a key of the owner\'s goes in, and nothing went before it').toEqual(['\x1b[C']);
  expect(await she('Also update the docs.')).toEqual({ status: 409, data: { error: 'human is typing in this session' } });
});

// A workstream comes back to Lysica by itself (V-13): she sets one to wait for a day that has come, and within two minutes Fleet's
// note is in her terminal, once, also over a restart of the hub and with the same day set again; her tool names the workstream. A to-do of the
// owner's (A-13) comes the same way on its day: she asks on one card, the owner taps «done», and it is closed; the card of another, which
// they only told her is done, leaves their page with the to-do.
// It waits out the real times (up to 30 s until the hub looks, 30 s for what else comes, 15 s of her rest), about two minutes in all, so it is a
// file of its own, which local CI can put beside others.
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { EVENTS_NOTE, type FleetEvent } from '@fleet/protocol';
import { Fleet, FLEET_ROOT } from '../src/harness.ts';
import { browserScreen, login, openSession } from '../src/ui.ts';

const DAY = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10); // over in every zone, and not yet the 80 days ago after which none is brought

test('V-13 AC-1 AC-5, A-13 AC-3: a workstream that waits for a day that has come has Fleet tell Lysica in her terminal, once, also over a restart of the hub, and her tool names it; so do two to-dos of the owner\'s: one they end with one tap on her card, and the card of the one they told her is done goes by itself', async ({ page }) => {
  test.setTimeout(330_000);
  const f = await Fleet.start({ nodes: ['alpha'], hubEnv: { FLEET_LYSICA_KEEP: 'on' } });
  const mcp = new Client({ name: 'e2e-workstreams-back', version: '0.0.0' });
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<string> => {
    const r = (await mcp.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
    if (r.isError) throw new Error(r.content[0].text);
    return r.content[0].text;
  };
  const open = async (objective: string) => (JSON.parse(await call('fleet_workstream_open', { objective, done: 'both are in the drawer' })) as { id: number }).id;
  const wait = (id: number) => call('fleet_workstream_next', { id, next: 'Call the office', waits: { kind: 'date', what: DAY } });
  try {
    await mcp.connect(new StdioClientTransport({
      command: process.execPath, args: ['--import', import.meta.resolve('tsx'), path.join(FLEET_ROOT, 'packages/mcp/src/main.ts')],
      env: { ...(process.env as Record<string, string>), FLEET_HUB_URL: f.url, FLEET_API_TOKEN: f.apiToken }, cwd: FLEET_ROOT,
    }));
    await f.loggedInAccount('alpha', 'main');
    const gate = await f.waitFor((s) => s.sessions.some((x) => x.role === 'supervisor' && x.gate === 'trust'), 60_000, 'Lysica at her trust gate');
    const her = gate.sessions.find((x) => x.role === 'supervisor')!.id;
    await f.ok('POST', `/api/sessions/${her}/keys`, { keys: ['down', 'enter'] });
    await f.waitFor((s) => s.sessions.some((x) => x.id === her && x.state === 'idle'), 60_000, 'Lysica idle');
    /** The line of each note she took that says how many wait, the oldest first, as her computer reported it. */
    const notes = async () => (await f.ok<{ events: FleetEvent[] }>('GET', `/api/sessions/${her}/events?limit=500`)).events
      .filter((e) => e.kind === 'hook.UserPromptSubmit' && String(e.data.prompt).startsWith(EVENTS_NOTE.begins))
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).map((e) => String(e.data.prompt).split('\n')[1]);

    const passports = await open('Renew the passports');
    await wait(passports);
    const first = '1 outside event waits, up to event 1: 1 from workstream.due.';
    await expect.poll(notes, { timeout: 120_000, message: 'the note' }).toEqual([first]);
    await openSession(page, f, her);
    await expect.poll(async () => (await browserScreen(page)).replace(/\s+/g, ''), { message: 'in her terminal' }).toContain(first.replace(/\s+/g, ''));
    const events = await call('fleet_events');
    expect(events).toContain(`"summary":"Workstream ${passports} waited for ${DAY}, and that day has come"`);
    expect(events, 'nothing written on it is in the event').not.toMatch(/passports|office|drawer/);

    // The same day again, and two to-dos of the owner's: the next hub looks at all as it starts. Had the first come back a second time, its note would count four.
    await wait(passports);
    // The day it is twelve hours behind UTC: it has begun wherever the owner is, and is over nowhere.
    const today = new Date(Date.now() - 12 * 3_600_000).toISOString().slice(0, 10);
    const remind = async (objective: string) => (JSON.parse(await call('fleet_workstream_open', { objective, done: 'it is in the car', todo: 'owner', waits: { kind: 'date', what: today } })) as { id: number }).id;
    const insurance = await remind('Get the insurance card');
    const papers = await remind('Renew the car papers'); // the latest touched comes first: its event is the second, the insurance's the third
    await f.stopHub();
    await f.startHub();
    await f.waitFor((s) => s.sessions.some((x) => x.id === her && x.state === 'idle') && s.nodes.every((n) => n.online), 60_000, 'her computer back');
    await expect.poll(notes, { timeout: 120_000, message: 'the second note' }).toEqual([first, '3 outside events wait, up to event 3: 3 from workstream.due.']);

    // As her tool tells her (fleet_workstream): one card, the event settled to it, and the to-do closed once the owner answered.
    const both = await call('fleet_events');
    for (const [event, todo] of [[2, papers], [3, insurance]]) expect(both).toContain(`{"id":${event},"kind":"workstream.due","summary":"Workstream ${todo} waited for ${today}, and that day has come"}`);
    const until = new Date(Date.now() + 28 * 86_400_000).toISOString();
    const ask = async (what: string, todo: number) => JSON.parse(await call('fleet_card_ask', {
      what, workstreams: [todo], why: 'You asked to be reminded of it today.', recommend: 'tomorrow', undo: 'Tell me, and it is open again.', until,
      options: [['done', 'It is done'], ['tomorrow', 'Remind me tomorrow'], ['drop', 'Drop it']].map(([id, label]) => ({ id, label, cost: 'nothing' })),
    })) as { id: string; until: string };
    await login(page, f);
    const shown = (what: string) => page.getByTestId('chat-pane').getByTestId('decision-card').filter({ hasText: what });

    // One the owner tells her is done: she closes it, and nobody has to tap its card away.
    const { id: told } = await ask('Is the insurance card there?', insurance);
    await call('fleet_event_triage', { id: 3, outcome: 'carded', ref: `card:${told}` });
    await expect(shown('Is the insurance card there?')).toHaveCount(1);
    await call('fleet_workstream_close', { id: insurance, lesson: 'The owner said that it is there.' });
    await expect(shown('Is the insurance card there?')).toHaveCount(0);
    expect(await call('fleet_card', { id: told })).toContain('"state": "withdrawn"');

    const { id: card, until: ends } = await ask('Are the car papers renewed?', papers);
    expect(ends, 'it stands four weeks, for an owner who is away').toBe(until);
    await call('fleet_event_triage', { id: 2, outcome: 'carded', ref: `card:${card}` });
    expect(await call('fleet_events'), 'it waits no more').not.toContain(`Workstream ${papers} `);
    const asked = shown('Are the car papers renewed?');
    await expect(asked).toHaveCount(1);
    await asked.getByTestId('card-option-done').click();
    await expect.poll(() => call('fleet_card', { id: card }), { message: 'the owner\'s answer' }).toMatch(/"option": "done",\s*"by": "the owner"/);
    await call('fleet_workstream_close', { id: papers, lesson: 'The owner renewed them today.' });
    expect((JSON.parse(await call('fleet_workstreams')) as { workstreams: Array<{ id: number }> }).workstreams.map((w) => w.id)).toEqual([passports]);
  } finally {
    await mcp.close();
    await f.stop();
  }
});

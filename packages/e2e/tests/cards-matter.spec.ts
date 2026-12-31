// One question at a time about one matter (V-17): Lysica asks by a card about two workstreams through her own tools, a second card about one of them is refused
// with that card's name, and the owner sees one question about it, answers it with one tap, and only then gets the next. A file of its own: cards.spec.ts is full.
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Fleet, FLEET_ROOT } from '../src/harness.ts';
import { login } from '../src/ui.ts';

test('V-17 AC-2: while a card about a workstream waits, a second about it is refused and the owner sees one; about another matter she may ask, and once they answered the first, about this one again', async ({ page }) => {
  test.setTimeout(180_000);
  const f = await Fleet.start({ nodes: ['alpha'], hubEnv: { FLEET_LYSICA_KEEP: 'on' } });
  const mcp = new Client({ name: 'e2e-cards-matter', version: '0.0.0' });
  const call = async (name: string, args: Record<string, unknown>) => {
    const { content: [{ text }], isError } = (await mcp.callTool({ name, arguments: args })) as { content: Array<{ text: string }>; isError?: boolean };
    return { text, isError: isError === true, said: isError ? null : JSON.parse(text) as { id: string & number; state: string } };
  };
  const ask = (what: string, workstreams: number[]) => call('fleet_card_ask', {
    what, workstreams, why: 'The hall holds the day until tonight.', recommend: 'yes', undo: 'It can be called off until Friday.',
    options: [{ id: 'yes', label: 'Go ahead', cost: 'an evening' }, { id: 'no', label: 'Leave it', cost: 'nothing' }],
  });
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

    const open = async (objective: string): Promise<number> => (await call('fleet_workstream_open', { objective, done: 'it was held' })).said!.id;
    const [party, music, roof] = [await open('The party'), await open('Its music'), await open('The roof')];
    const first = await ask('Book the hall?', [party, music]);
    expect(first.said).toMatchObject({ state: 'open' });

    const second = await ask('Pay the band?', [music, roof]);
    expect([second.isError, second.text]).toEqual([true, `409: one card at a time waits for the owner about a workstream: card ${first.said!.id} is about ${music}. Leave those out, or ask again once that card is answered or over`]);
    expect((await ask('Mend the roof?', [roof])).said, 'another matter').toMatchObject({ state: 'open' });

    await login(page, f);
    // Her conversation shows one card at a time, the longest waiting first (ADR-039): these two are all the owner is asked.
    const shown = page.getByTestId('chat-pane').getByTestId('decision-card');
    for (const what of ['Book the hall?', 'Mend the roof?']) {
      await expect(shown).toContainText(what);
      await shown.filter({ hasText: what }).getByTestId('card-option-yes').click();
    }
    await expect(shown).toHaveCount(0);
    expect((await ask('Pay the band?', [music, roof])).said).toMatchObject({ state: 'open' });
    await expect(shown).toContainText('Pay the band?');
  } finally {
    await mcp.close();
    await f.stop();
  }
});

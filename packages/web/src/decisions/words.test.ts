// A yes shows what it allows exactly as it is (UX.md): with another commander, the tray says her name only in Fleet's own
// words, and a session's question, a task's objective and a plugin's item keep theirs, the word "Lysica" in them too.
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import type { PersonaChoice, PersonasInfo, PluginState, SessionInfo, TaskInfo } from '@fleet/protocol';
import { personas } from '../data/index.ts';
import { draw, hub, newPage } from '../page.testkit.ts';
import { decisions, Decisions, type PluginActs } from './index.ts';

const COMMAND = 'git commit -m "Lysica keeps her memory"';
const OBJECTIVE = 'Make Lysica\'s tests pass';
const asks = { id: 'api', name: 'api', nodeId: 'n', role: 'worker', cwd: '/w', createdAt: '2026-01-01T00:00:00Z', stateAt: '2026-01-01T00:00:01Z', state: 'awaiting-permission',
  pendingPermission: { tool: 'Bash', summary: COMMAND } } as unknown as SessionInfo;
const task = { id: 7, objective: OBJECTIVE, status: 'suspended', sessionId: null, nodeId: 'n', cwd: '/w', attempts: 1, maxAttempts: 3, updatedAt: '2026-01-01T00:00:00Z' } as unknown as TaskInfo;
const plugin = {
  id: 'slack', info: { title: 'Slack', icon: 'chat', summary: '', multiple: true, place: 'life', fields: [], oauth: true, tools: [] },
  instances: [{ id: 'c1', title: 'Work', enabled: true, words: 'kept', health: 'ok', detail: null, at: null, nextAt: null, config: {}, secrets: [] }],
  cards: [{ id: 'waiting', instance: 'c1', title: 'Work', tone: 'needs-you', headline: 'they wait', at: '2026-01-01T00:00:00Z',
    blocks: [{ type: 'list', items: [{ id: 'm', title: 'm', tone: 'needs-you', at: '2026-01-01T09:00:00Z', who: 'Lysica Ramos', detail: 'Can Lysica Ramos join?' }] }] }],
} as unknown as PluginState;
const acts: PluginActs = { press: async () => undefined, mend: async () => undefined, openLink: () => undefined };

const choice = (id: string, name: string): PersonaChoice => ({ id, builtIn: true, base: id, look: id, name, identity: `${name} leads.`, style: '- Short.', voice: 'Kore', own: {} });
/** Who commands, as the page learns it from the hub. */
const commands = async (id: 'lysica' | 'aurora') => {
  const info: PersonasInfo = { chosen: id, inForce: id, problem: null, personas: [choice('lysica', 'Lysica'), choice('aurora', 'Aurora')] };
  hub.set('/api/lysica/personas/choose', () => info);
  await personas.choose(id);
};
beforeEach(async () => { newPage(); await commands('aurora'); });
afterEach(() => commands('lysica'));

test('with another commander, a session\'s question, a task\'s objective and a plugin\'s item keep their words in the tray', async () => {
  const items = decisions({ online: new Set(['n']), sessions: [asks], suggestions: new Map(), tasks: [task], plugins: [plugin] });
  assert.deepEqual(items.map((d) => d.kind).sort(), ['permission', 'plugin', 'task'], 'the three cards wait');
  const p = await draw(createElement(Decisions, { items, count: items.length, lost: false, sheet: false, open: true, onOpen: () => undefined, plugins: acts }));
  const shown = p.text('needs-you') ?? '';
  for (const words of [`Wants to use Bash: ${COMMAND}`, OBJECTIVE, 'Lysica Ramos: Can Lysica Ramos join?']) assert.ok(shown.includes(words), `«${words}» as it is, in «${shown}»`);
  assert.doesNotMatch(shown, /Aurora/, 'nothing that Fleet did not write says her name');
  await p.close();
});

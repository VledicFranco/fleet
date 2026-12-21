// Only Fleet's own sentences say the commander's name (`named`): what they quote, a profile's or a session's name, a reason
// Fleet does not know, keeps its words, the word "Lysica" in them too (UX.md: a yes shows what it allows as it is).
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PersonaChoice, PersonasInfo, SessionInfo } from '@fleet/protocol';
import { personas } from '../data/index.ts';
import { hub, newPage } from '../page.testkit.ts';
import { attention } from './attention.ts';
import { taskReasonText } from './tasks.ts';
import { profileSwitchText } from './vault.ts';

const choice = (id: string, name: string): PersonaChoice => ({ id, builtIn: true, base: id, look: id, name, identity: `${name} leads.`, style: '- Short.', voice: 'Kore', own: {} });
const commands = async (id: 'lysica' | 'aurora') => {
  const info: PersonasInfo = { chosen: id, inForce: id, problem: null, personas: [choice('lysica', 'Lysica'), choice('aurora', 'Aurora')] };
  hub.set('/api/lysica/personas/choose', () => info);
  await personas.choose(id);
};
beforeEach(async () => { newPage(); await commands('aurora'); });
afterEach(() => commands('lysica'));

const session = (more: object) => ({ id: 's', name: 's', nodeId: 'n', role: 'worker', state: 'idle', cwd: '/w', ...more }) as unknown as SessionInfo;

test('a card\'s reason: Fleet\'s own says her name, what a session asks keeps its words', () => {
  assert.equal(attention(session({}), 2, true)?.text, '2 suggestions from Aurora waiting');
  const asked = { tool: 'Bash', summary: 'git commit -m "Lysica keeps her memory"' };
  assert.equal(attention(session({ state: 'awaiting-permission', pendingPermission: asked }), 0, true)?.text, 'Wants to use Bash: git commit -m "Lysica keeps her memory"');
});

test('a task\'s reason: Fleet\'s own says her name, one it does not know is shown as it came', () => {
  assert.equal(taskReasonText('supervisor_budget'), 'Aurora\'s budget has no worker free');
  assert.equal(taskReasonText('Lysica\'s notes are locked'), 'Lysica\'s notes are locked');
});

test('a browser profile\'s switch: Fleet\'s own words say her name, the profile\'s and the session\'s keep theirs', () => {
  assert.deepEqual(profileSwitchText({ name: 'Lysica-work', inUse: null }, true, () => ''), { title: 'Aurora may use Lysica-work', body: 'She can start a session signed in with this profile.' });
  const off = profileSwitchText({ name: 'Lysica-work', inUse: 'x' }, false, () => 'Lysica notes');
  assert.equal(off.title, 'Lysica-work is yours alone');
  assert.equal(off.body, 'Aurora can no longer start a session with it, nor restart or move a session she started with it. Lysica notes still has it open: stop that session to end its use now.');
});

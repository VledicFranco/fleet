// What a session asks to be allowed, in the words of its card in the tray, of its own panel and of Lysica's: a website by its name, a plan as its text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SessionInfo } from '@fleet/protocol';
import { askedText, attention } from './attention.ts';

const network = (summary: string, always?: string | null) => ({ tool: 'the network', summary, at: '1', ...(always === undefined ? {} : { always }) });
const [one, two] = ['files.example.com', 'other.example.com'].map((host) => network(host, `Yes, and don't ask again for ${host}`));
const unread = network('a website whose name Fleet cannot read whole on its screen', null), once = network('files.example.com'), plan = { tool: 'ExitPlanMode', summary: '# The plan\n\n1. Write one file.', at: '1' }, command = { tool: 'Bash', summary: 'npm test', at: '1' };

test('the tray\'s card says which website a worker wants to reach, so that two are told apart, and a plan as a plan', () => {
  const card = (pendingPermission: SessionInfo['pendingPermission']) => attention({ id: 's', name: 'api', cwd: '/w', role: 'worker', state: 'awaiting-permission', pendingPermission } as SessionInfo, 0, true)?.text;
  assert.deepEqual([one, two, unread, plan, command].map(card), [
    'Wants to reach files.example.com', 'Wants to reach other.example.com', 'Wants to reach a website whose name Fleet cannot read whole on its screen',
    'Wants to go ahead with its plan:\n# The plan\n\n1. Write one file.', 'Wants to use Bash: npm test',
  ]);
});

test('beside the button that stops the asking it says what that one would allow of a website, or that it cannot be read; nothing where the question has no such answer', () => {
  assert.deepEqual([one, once, unread, plan, command].map(askedText), [
    'Wants to reach files.example.com\nThe yes that stops asking: «Yes, and don\'t ask again for files.example.com»',
    'Wants to reach files.example.com',
    'Wants to reach a website whose name Fleet cannot read whole on its screen\nFleet cannot read what the yes that stops asking would allow: see its terminal',
    'Wants to go ahead with its plan:\n# The plan\n\n1. Write one file.', 'npm test',
  ]);
});

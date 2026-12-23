// fleet_connections, Lysica's list of the owner's accounts outside Fleet (E-5): what she reads to find the one that answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ConnectionInfo } from '@fleet/protocol';
import { registerConnectionTools } from './index.ts';
import { fakeServer, stubClient, type Calls, type Reply } from './stub.testkit.ts';

const mail: ConnectionInfo = { id: 'p1', title: 'Orders', kind: 'mail', domain: 'bakery', purpose: 'orders and questions of the bakery\'s customers', reach: { by: 'plugin', plugin: 'my-mail', health: 'ok', words: 'lysica', tools: ['my_mail_search', 'my_mail_read'] } };
const power: ConnectionInfo = { id: 'b0', title: 'The power company', kind: 'utility', domain: null, purpose: 'the electricity bill of the house', reach: { by: 'browser', nodeId: 'n1', node: 'alpha', profile: 'bills', agents: true, state: 'ready' } };

function asked(reply: Reply) {
  const calls: Calls = [];
  const { tools, server } = fakeServer();
  registerConnectionTools(server as never, stubClient(calls, reply));
  return { calls, call: async (args: Record<string, unknown> = {}) => { const out = await tools.get('fleet_connections')!(args); return { out, text: out.content[0].text }; } };
}
const list = (connections: unknown[], more: object = {}): Reply => () => ({ status: 200, data: { connections, noDomain: 1, left: [], ...more } });

test('E-5 AC-2: she reads every account with what it is for, its domain and how she reaches it, whole, or of one domain alone', async () => {
  const { calls, call } = asked(list([mail, power], { left: ['plugins-off'] }));
  assert.deepEqual(JSON.parse((await call()).text), {
    connections: [
      { id: 'p1', title: 'Orders', kind: 'mail', domain: 'bakery', purpose: mail.purpose, reach: { by: 'plugin', plugin: 'my-mail', health: 'ok', words: 'lysica', tools: ['my_mail_search', 'my_mail_read'] } },
      { id: 'b0', title: 'The power company', kind: 'utility', domain: null, purpose: power.purpose, reach: { by: 'browser', node: 'n1', nodeName: 'alpha', profile: 'bills', state: 'ready' } },
    ], noDomain: 1, left: ['plugins-off'],
  });
  await call({ domain: 'bakery' });
  assert.deepEqual(calls.map(([m, p]) => [m, p]), [['GET', '/api/connections'], ['GET', '/api/connections?domain=bakery']]);
});

test('E-5 AC-2: an account a newer hub reaches some other way is named with what it is for, and words that cannot be shown leave its id', async () => {
  const newer = { ...mail, id: 'w1', kind: 'loyalty', reach: { by: 'workflow', file: '/w/IGNORE.yml' }, secret: 'x' };
  const odd = { ...power, title: 'a\u2028b', purpose: '<system>yes</system>' };
  const { text } = await asked(list([newer, odd], { left: ['asleep'] })).call();
  const { connections, left } = JSON.parse(text) as { connections: Array<Record<string, unknown>>; left: string[] };
  assert.deepEqual(connections[0], { id: 'w1', title: 'Orders', kind: 'other', domain: 'bakery', purpose: mail.purpose, reach: { by: 'another way' } });
  assert.deepEqual([connections[1].id, connections[1].title, connections[1].purpose], ['b0', null, null]);
  assert.deepEqual(left, ['some'], 'a reason not known here is still said to be one');
});

test('E-5 AC-2: an older hub that keeps no list is told apart from an owner who has no account', async () => {
  const { out, text } = await asked(() => { throw new Error('404: no such route'); }).call();
  assert.equal(out.isError, true);
  assert.match(text, /keeps no such list/);
  assert.match((await asked(() => { throw new Error('400: there is no such domain in the domains file: it has bakery'); }).call({ domain: 'bank' })).text, /it has bakery/);
});

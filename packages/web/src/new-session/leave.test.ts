// New session, left and come back to: why it cannot start stands where the owner looks, a wrong tap takes no words, and a
// start that ends after the owner went on takes them nowhere.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { AccountInfo, NodeInfo } from '@fleet/protocol';
import { ui } from '../data/index.ts';
import { answered, calls, draw, hub, newPage, put } from '../page.testkit.ts';
import { NewSessionDialog } from './index.ts';

const nodes = (online = true) => [{ id: 'n1', name: 'mini', online, roots: ['/w'] }] as unknown as NodeInfo[];
const accounts: AccountInfo[] = [{ id: 'a1', nodeId: 'n1', name: 'one', status: 'ready' }] as unknown as AccountInfo[];
type Given = Parameters<typeof NewSessionDialog>[0];
const WORDS = 'Read the three reports, compare the prices and write me what to do.';

/** What the hub says to a start, once the test lets it. */
let answer: (r: unknown) => Promise<void>;
let went: string[];
beforeEach(() => {
  newPage();
  ui.close();
  for (const t of ui.get().toasts) ui.dismiss(t.id);
  for (const [path, r] of [['/api/workdirs', { items: [], dirs: [] }], ['/api/vault', { secrets: [] }], ['/api/vault/profiles', { profiles: [] }]] as const) hub.set(path, () => r);
  hub.set('/api/sessions', () => new Promise((yes, no) => { answer = (r) => { if (r instanceof Error) no(r); else yes(r); return answered(); }; }));
  went = [];
  put('location', { get hash() { return went.at(-1) ?? '#/'; }, set hash(v: string) { went.push(v); }, protocol: 'http:', host: 'hub.test', replace: (v: string) => { went.push(v); } });
});
const open = (over: Partial<Given> = {}) => draw(createElement(NewSessionDialog, { nodes: nodes(), accounts, sessions: [], ...over }));
const type = (p: Awaited<ReturnType<typeof open>>, id: string, value: string) => p.fire(id, 'onChange', { target: { value } });
/** Ctrl+Enter in the form: the same as Start. */
const start = (p: Awaited<ReturnType<typeof open>>) => p.fire('ns-form', 'onSubmit', { preventDefault: () => undefined });

test('why it cannot start is said beside Start, in the foot that is always in sight; with no account, the way to add one stands before the first field', async () => {
  for (const [over, says] of [[{ nodes: nodes(false) }, 'mini is offline.'], [{ nodes: [] }, 'No computer is connected.'], [{ accounts: [] }, 'No account is ready on mini.']] as Array<[Partial<Given>, string]>) {
    const p = await open(over);
    assert.deepEqual([p.text('ns-why'), p.props('ns-submit').disabled], [says, true]);
    const all = p.text('new-session-dialog')!, add = all.indexOf('Add an account');
    assert.equal(add >= 0 && add < all.indexOf('Folder'), says.startsWith('No account'), all);
    await p.close();
  }
  const p = await open();
  assert.equal(p.text('ns-why'), null);
  await type(p, 'ns-cwd', ' ');
  assert.equal(p.text('ns-why'), 'Choose a folder.');
  assert.ok(p.text('ns-foot')!.includes('Choose a folder.'), 'in the foot');
  await type(p, 'ns-cwd', '/w');
  await p.tap('ns-model-custom');
  assert.equal(p.text('ns-why'), 'Write the model\'s id, or pick one above.');
  // The computer goes while the owner is further down in the form.
  await p.show(createElement(NewSessionDialog, { nodes: nodes(false), accounts, sessions: [] }));
  assert.equal(p.text('ns-why'), 'mini is offline.');
  await p.close();
});

test('a first prompt is there again however the form was closed, goes with the start, and comes back when the hub refused it', async () => {
  let p = await open();
  await type(p, 'ns-prompt', WORDS);
  await p.close();
  p = await open();
  assert.equal(p.props('ns-prompt').value, WORDS);
  assert.match(p.text('ns-kept')!, /last time/, 'words from another day are not sent unseen');
  await start(p);
  assert.equal(p.props('ns-prompt').value, WORDS, 'what is being sent stays in sight');
  await answer(new Error('This computer runs as many sessions as it may.'));
  assert.equal(p.props('ns-prompt').value, WORDS);
  assert.match(p.text('form-error')!, /as many sessions/);
  await p.close();
  p = await open();
  assert.equal(p.props('ns-prompt').value, WORDS, 'refused, and closed after');
  await start(p);
  await answer({ id: 's1', name: 'w' });
  assert.deepEqual(calls.filter((c) => c.path === '/api/sessions').map((c) => c.body.prompt), [WORDS, WORDS]);
  await p.close();
  p = await open();
  assert.deepEqual([p.props('ns-prompt').value, p.text('ns-kept')], ['', null], 'sent: the next form is empty');
  await type(p, 'ns-prompt', WORDS);
  await p.close();
  p = await open();
  await p.tap('ns-kept-over');
  assert.deepEqual([p.props('ns-prompt').value, p.text('ns-kept')], ['', null]);
  await p.close();
});

test('a start that ends while its form is still open goes to the session', async () => {
  const p = await open();
  await act(async () => ui.open({ kind: 'new-session' }));
  await start(p);
  await answer({ id: 's1', name: 'w' });
  assert.deepEqual([went, ui.get().dialog, ui.get().toasts], [['#/session/s1'], null, []]);
  await p.close();
});

test('one that ends after the owner left the form closes nothing and goes nowhere: it says so, with a way there', async () => {
  const p = await open();
  await type(p, 'ns-prompt', WORDS);
  await start(p);
  await p.close(); // Back
  const since = { kind: 'add-account' } as const;
  await act(async () => ui.open(since));
  const next = await open();
  assert.equal(next.props('ns-prompt').value, '', 'the next form does not have the words that are on their way');
  await type(next, 'ns-prompt', 'Another one.');
  await answer({ id: 's1', name: 'w' });
  assert.deepEqual([went, ui.get().dialog], [[], since]);
  const told = ui.get().toasts.at(-1)!;
  assert.equal(told.title, 'w started');
  assert.equal(next.props('ns-prompt').value, 'Another one.', 'and what was written since is left alone');
  await next.close();
  await act(async () => told.open!());
  assert.deepEqual(went, ['#/session/s1']);
});

test('and one that fails after the owner left is told, with its words back in the form', async () => {
  const p = await open();
  await type(p, 'ns-prompt', WORDS);
  await start(p);
  await p.close();
  await answer(new Error('This computer runs as many sessions as it may.'));
  const told = ui.get().toasts.at(-1)!;
  assert.deepEqual([told.tone, told.title, told.body], ['err', 'w did not start', 'This computer runs as many sessions as it may.']);
  const next = await open();
  assert.equal(next.props('ns-prompt').value, WORDS);
  await next.close();
});

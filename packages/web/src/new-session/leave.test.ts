// New session, left and come back to: why it cannot start stands where the owner looks, a wrong tap takes no words, and a
// start that ends after the owner went on takes them nowhere.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { act, createElement } from 'react';
import type { AccountInfo, NodeInfo } from '@fleet/protocol';
import { ui, wsManager } from '../data/index.ts';
import { answered, calls, draw, hub, hubSocket, newPage, put, wait } from '../page.testkit.ts';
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
const reads = (p: Awaited<ReturnType<typeof open>>) => p.props('ns-prompt').value;
const told = () => ui.get().toasts.map((t) => [t.tone, t.title, t.body]);
/** What a browser's fetch throws when nothing came back. */
const NOTHING = () => new TypeError('Failed to fetch');
/** What this browser would still have after the page is loaded again. */
const stored = () => ['new-session', 'new-session.unsent'].map((box) => localStorage.getItem(`fleet.draft.${box}`)).filter(Boolean).join();
/** Ctrl+Enter in the form: the same as Start. */
const start = (p: Awaited<ReturnType<typeof open>>) => p.fire('ns-form', 'onSubmit', { preventDefault: () => undefined });

test('why it cannot start is said beside Start, in the foot that is always in sight; with no account, the way to add one stands before the folder', async () => {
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

test('«Start over» takes no words either: Undo puts them back, before what was written since, also once the form is closed', async () => {
  let p = await open();
  await type(p, 'ns-prompt', WORDS);
  await p.close();
  p = await open();
  await p.tap('ns-kept-over');
  assert.deepEqual([reads(p), stored()], ['', '']);
  const undo = () => act(async () => { await ui.get().toasts.at(-1)!.undo!(); });
  await undo();
  assert.equal(reads(p), WORDS);
  assert.match(p.text('ns-kept')!, /last time/);
  await p.tap('ns-kept-over');
  await type(p, 'ns-prompt', 'And this.');
  await undo();
  assert.equal(reads(p), `${WORDS}\nAnd this.`);
  await p.close();
  p = await open();
  await p.tap('ns-kept-over');
  await p.close();
  await undo();
  p = await open();
  assert.equal(reads(p), `${WORDS}\nAnd this.`);
  await p.close();
});

test('and Undo never joins them to another session\'s: with those in the box, or on their way, they wait for the next form', async () => {
  const undo = () => act(async () => { await ui.get().toasts.find((t) => t.undo)!.undo!(); });
  const refused = new Error('This computer runs as many sessions as it may.');
  const both: Array<typeof answer> = [];
  let p = await open();
  for (const words of ['JOB A', 'JOB B']) {
    await type(p, 'ns-prompt', words);
    await start(p);
    both.push(answer);
    await p.close();
    p = await open();
  }
  await p.close();
  for (const ends of both) await ends(refused);
  p = await open();
  assert.equal(reads(p), 'JOB B');
  await p.tap('ns-kept-over');
  await p.close();
  p = await open();
  assert.equal(reads(p), 'JOB A');
  await undo();
  assert.equal(reads(p), 'JOB A');
  assert.deepEqual(told().at(-1), ['ok', 'Kept for your next New session', undefined]);
  await start(p);
  await answer({ id: 's1', name: 'w' });
  await p.close();
  for (const t of ui.get().toasts) ui.dismiss(t.id);
  // Written over, on its way, and refused: the form has the words of what was refused.
  p = await open();
  assert.equal(reads(p), 'JOB B');
  await p.tap('ns-kept-over');
  await type(p, 'ns-prompt', 'JOB C');
  await start(p);
  await undo();
  assert.equal(reads(p), 'JOB C');
  await answer(refused);
  assert.deepEqual([reads(p), p.text('ns-kept')], ['JOB C', null]);
  assert.match(p.text('form-error')!, /as many sessions/);
  await start(p);
  await answer({ id: 's2', name: 'w' });
  await p.close();
  p = await open();
  assert.equal(reads(p), 'JOB B');
  await p.close();
});

test('that the words are from last time is said until the owner writes, and nothing moves as it goes', async () => {
  let p = await open();
  await type(p, 'ns-prompt', WORDS);
  assert.equal(p.text('ns-kept'), null, 'nothing to say about what is being written now');
  await p.close();
  for (const value of [`${WORDS} Now.`, '']) {
    p = await open();
    const lines = () => (document.body as unknown as { textContent: string }).textContent.split('Start over').length - 1;
    assert.equal(lines(), 1);
    await type(p, 'ns-prompt', value);
    assert.deepEqual([p.text('ns-kept'), p.text('ns-kept-over'), lines()], [null, null, 1], 'gone, and its place is kept');
    await p.close();
  }
  p = await open();
  assert.deepEqual([reads(p), p.text('ns-kept')], ['', null]);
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
  const said = ui.get().toasts.at(-1)!;
  assert.equal(said.title, 'w started');
  assert.equal(next.props('ns-prompt').value, 'Another one.', 'and what was written since is left alone');
  await next.close();
  await act(async () => said.open!());
  assert.deepEqual(went, ['#/session/s1']);
});

test('the words of a start that failed never go into the form where another session is being written: they wait for one that opens empty', async () => {
  const failing: Array<typeof answer> = [];
  for (const words of [WORDS, 'Delete the old price tables.']) {
    const p = await open();
    await type(p, 'ns-prompt', words);
    await start(p);
    failing.push(answer);
    await p.close();
  }
  const next = await open();
  await type(next, 'ns-prompt', 'Fix the typo on the first page.');
  for (const fails of failing) {
    await fails(new Error('This computer runs as many sessions as it may.'));
    assert.equal(reads(next), 'Fix the typo on the first page.');
  }
  await start(next);
  await answer({ id: 's2', name: 'w' });
  await next.close();
  assert.deepEqual(calls.filter((c) => c.path === '/api/sessions').map((c) => c.body.prompt), [WORDS, 'Delete the old price tables.', 'Fix the typo on the first page.']);
  assert.deepEqual(told()[0], ['err', 'w did not start', 'This computer runs as many sessions as it may. What you wrote is kept for your next New session.']);
  // The newest first, each in a form of its own.
  for (const words of ['Delete the old price tables.', WORDS]) {
    const p = await open();
    assert.equal(reads(p), words);
    assert.match(p.text('ns-kept')!, /last time/);
    await start(p);
    await answer({ id: 's3', name: 'w' });
    await p.close();
  }
  const last = await open();
  assert.deepEqual([reads(last), last.text('ns-kept'), stored()], ['', null, '']);
  await last.close();
});

test('a page loaded again while a session starts cuts its own request: the words went, and do not come back as unsent', async () => {
  const p = await open();
  await type(p, 'ns-prompt', WORDS);
  await start(p);
  await answer(NOTHING());
  await wait(2500); // longer than any page that is on its way out lives
  assert.deepEqual([stored(), reads(p), p.props('ns-submit').disabled, told()], ['', WORDS, true, []], 'shown as on their way, and kept nowhere');
  await p.close();
  await wait(1000); // this one is not loaded again: the start ends, and is not on its way in the next test
});

test('with no answer the session is looked for: there, it started, wherever the owner is by then', async () => {
  const socket = hubSocket(), at = (id: string, over: object = {}) => ({ id, nodeId: 'n1', name: 'w', cwd: '/w', state: 'busy', ...over });
  await wait(10);
  wsManager.start();
  try {
    await socket.opens({ sessions: [at('old')] });
    for (const left of [false, true]) {
      const p = await open();
      await type(p, 'ns-prompt', WORDS);
      await start(p);
      if (left) await p.close();
      await socket.gone();
      await answer(NOTHING());
      await wait(1500);
      await socket.opens({ sessions: [at('old'), at('other', { name: 'x' }), at('there', { nodeId: 'n2' })] });
      await wait(1000);
      assert.deepEqual([went.length, ui.get().toasts.length], [0, 0], 'not one it had before, nor another\'s');
      await socket.says({ t: 'session', session: at(`new${left}`) });
      await wait(500);
      assert.deepEqual([went, told(), stored()], left ? [[], [['ok', 'w started', undefined]], ''] : [['#/session/newfalse'], [], '']);
      went = [];
      if (!left) await p.close();
    }
    // Without the hub as it asked, the page cannot tell which of them are new.
    await socket.gone();
    ui.dismiss(ui.get().toasts.at(-1)!.id);
    const p = await open();
    await type(p, 'ns-prompt', WORDS);
    await start(p);
    await answer(NOTHING());
    await wait(1500);
    await socket.opens({ sessions: [at('since')] });
    await wait(2000);
    assert.deepEqual([went, reads(p), p.props('ns-submit').disabled], [[], WORDS, false]);
    assert.match(p.text('form-error')!, /No answer came back about w/);
    await p.close();
  } finally { wsManager.stop(); }
});

test('two starts of this page are never taken for each other: the second is proposed a name of its own, and of one name for both nothing is claimed', async () => {
  const socket = hubSocket(), at = (id: string, name: string) => ({ id, nodeId: 'n1', name, cwd: '/w', state: 'busy' });
  const asked = () => calls.filter((c) => c.path === '/api/sessions').map((c) => c.body.name);
  const begin = async (words: string, name = '') => {
    const p = await open({ sessions: wsManager.getState().sessions });
    await type(p, 'ns-name', name);
    await type(p, 'ns-prompt', words);
    await start(p);
    return { p, ends: answer };
  };
  await wait(10);
  wsManager.start();
  try {
    await socket.opens({ sessions: [] });
    // Its answer is the last to be seen, or the first; the name is the page's own, or one written twice.
    for (const [name, first] of [['', false], ['', true], ['shop', false], ['shop', true]] as const) {
      calls.length = 0;
      const a = await begin('Delete the old price tables.', name);
      await a.p.close(); // Back
      const b = await begin('Fix the typo.', name), called = String(asked()[1]);
      assert.deepEqual(asked(), name ? [name, name] : ['w', 'w-2']);
      if (first) await a.ends(NOTHING());
      await socket.says({ t: 'session', session: at(`b-${name}${first}`, called) });
      await wait(1000);
      assert.deepEqual(told(), [], 'the one that is there may be the other\'s');
      await b.ends({ id: `b-${name}${first}`, name: called });
      await b.p.close();
      if (!first) await a.ends(NOTHING());
      await wait(11_000);
      assert.deepEqual(told(), [['err', `No answer about ${asked()[0]}`, 'If it started, it is on the map. What you wrote is kept for your next New session.']]);
      const next = await open();
      assert.equal(reads(next), 'Delete the old price tables.');
      await type(next, 'ns-prompt', '');
      await next.close();
      ui.dismiss(ui.get().toasts[0].id);
      await socket.says({ t: 'fleet', nodes: [], accounts: [], sessions: [], events: [], suggestions: [] });
    }
    // One nobody ever answered may still come: asked for once more it is what was asked for, and to other words it is not theirs.
    for (const [words, comes, says] of [['Read the reports.', false, 'No answer about late'], ['Read the reports.', true, 'late started'], ['Send the prices.', true, 'No answer about late']] as const) {
      const { p, ends } = await begin(words, 'late');
      await p.close();
      await ends(NOTHING());
      if (comes) await socket.says({ t: 'session', session: at(`late for ${words}`, 'late') });
      await wait(11_000);
      assert.deepEqual(told().map((t) => t[1]), [says], words);
      ui.dismiss(ui.get().toasts[0].id);
    }
  } finally { wsManager.stop(); }
});

test('nowhere to be seen, nothing is said that is not known, and the form says it over the words until they go', async () => {
  const says = /No answer came back about w: if it started, it is on the map/;
  let p = await open();
  await type(p, 'ns-prompt', WORDS);
  await start(p);
  assert.equal(p.text('ns-waits'), null);
  await answer(NOTHING());
  await wait(1000);
  assert.equal(p.text('ns-waits'), 'No answer about w yet. Keep this page open.');
  await wait(10_000);
  assert.equal(p.text('ns-waits'), null);
  assert.match(p.text('form-error')!, says);
  assert.deepEqual([reads(p), p.props('ns-submit').disabled], [WORDS, false]);
  await p.close();
  for (let i = 0; i < 2; i++) { p = await open(); assert.match(p.text('ns-kept')!, says, 'each time'); await p.close(); }
  p = await open();
  await p.tap('ns-kept-over');
  await act(async () => { await ui.get().toasts.at(-1)!.undo!(); });
  assert.match(p.text('ns-kept')!, says, 'started over, and that undone');
  for (const t of ui.get().toasts) ui.dismiss(t.id);
  await start(p);
  await p.close(); // Back
  await answer(NOTHING());
  await wait(11_000);
  assert.deepEqual(told(), [['err', 'No answer about w', 'If it started, it is on the map. What you wrote is kept for your next New session.']]);
  p = await open();
  assert.match(p.text('ns-kept')!, says);
  assert.equal(reads(p), WORDS);
  // Mended here and there they are the same; written over at once, without an empty box between, they are not.
  for (const [now, same] of [[`Please ${WORDS.replace('three', 'four')} Today.`, true], ['Another one.', false]] as const) {
    await type(p, 'ns-prompt', now);
    await p.close();
    p = await open();
    assert.equal(reads(p), now);
    assert.equal(says.test(p.text('ns-kept')!), same, now);
  }
  await p.close();
});

test('and one that fails after the owner left is told, with its words back in the form', async () => {
  const p = await open();
  await type(p, 'ns-prompt', WORDS);
  await start(p);
  await p.close();
  await answer(new Error('This computer runs as many sessions as it may.'));
  assert.deepEqual(told(), [['err', 'w did not start', 'This computer runs as many sessions as it may. What you wrote is kept for your next New session.']]);
  const next = await open();
  assert.equal(next.props('ns-prompt').value, WORDS);
  await next.close();
});
